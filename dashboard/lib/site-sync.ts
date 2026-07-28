import "server-only";

import { randomUUID } from "node:crypto";
import { google } from "googleapis";
import db, { initializeDatabase } from "@/lib/db";

type SiteRow = { id: string; ga4_property_id: string | null; gsc_site_url: string | null };
export type SiteSyncResult = { status: "success" | "partial_failure" | "needs_configuration" | "not_found"; message: string };

const locks = new Map<string, Promise<SiteSyncResult>>();
const day = (value: string) => value.length === 8 ? value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6, 8) : value;
const errorText = (error: unknown) => error instanceof Error ? error.message.slice(0, 500) : "Google API request failed.";

function begin(siteId: string, source: "ga4" | "gsc") {
  const id = randomUUID();
  db.prepare("INSERT INTO sync_runs (id,site_id,source,status,started_at) VALUES (?,?,?,?,?)").run(id, siteId, source, "running", new Date().toISOString());
  return id;
}

function finish(id: string, status: "success" | "failed", records: number, error: string | null) {
  db.prepare("UPDATE sync_runs SET status=?,finished_at=?,records_synced=?,error_message=? WHERE id=?").run(status, new Date().toISOString(), records, error, id);
}

async function runSiteSync(siteId: string): Promise<SiteSyncResult> {
  initializeDatabase();
  const site = db.prepare("SELECT id,ga4_property_id,gsc_site_url FROM sites WHERE id=?").get(siteId) as SiteRow | undefined;
  if (!site) return { status: "not_found", message: "Site not found." };
  if (!site.ga4_property_id || !site.gsc_site_url || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return { status: "needs_configuration", message: "Please add both property identifiers and local Google credentials." };
  }

  const auth = new google.auth.GoogleAuth({ scopes: ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/webmasters.readonly"] });
  const messages: string[] = [];
  let success = true;
  const dates = { dateRanges: [{ startDate: "90daysAgo", endDate: "today" }], orderBys: [{ dimension: { dimensionName: "date" } }] };

  const gaRun = begin(site.id, "ga4");
  try {
    const ga = google.analyticsdata({ version: "v1beta", auth });
    const [daily, page, channel, events, country, source] = await Promise.all([
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }, { name: "engagementRate" }, { name: "conversions" }] } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "pagePathPlusQueryString" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "activeUsers" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "country" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "sessionSource" }, { name: "sessionMedium" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
    ]);
    const dailyRows = daily.data.rows ?? [];
    const pageRows = page.data.rows ?? [];
    const channelRows = channel.data.rows ?? [];
    const eventRows = events.data.rows ?? [];
    const countryRows = country.data.rows ?? [];
    const sourceRows = source.data.rows ?? [];

    const saveDaily = db.prepare("INSERT INTO ga_daily_metrics (site_id,date,users,sessions,page_views,engagement_rate,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,page_views=excluded.page_views,engagement_rate=excluded.engagement_rate,conversions=excluded.conversions");
    for (const row of dailyRows) {
      const values = row.metricValues ?? [];
      saveDaily.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0), Number(values[3]?.value ?? 0), Number(values[4]?.value ?? 0));
    }
    const savePage = db.prepare("INSERT INTO ga_page_metrics (site_id,date,page_path,users,sessions,page_views,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date,page_path) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,page_views=excluded.page_views,conversions=excluded.conversions");
    for (const row of pageRows) {
      const values = row.metricValues ?? [];
      savePage.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "/", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0), Number(values[3]?.value ?? 0));
    }
    const saveChannel = db.prepare("INSERT INTO ga_channel_metrics (site_id,date,channel,users,sessions,conversions) VALUES (?,?,?,?,?,?) ON CONFLICT(site_id,date,channel) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,conversions=excluded.conversions");
    for (const row of channelRows) {
      const values = row.metricValues ?? [];
      saveChannel.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(not set)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0));
    }
    const saveEvent = db.prepare("INSERT INTO ga_event_metrics (site_id,date,event_name,event_count,users) VALUES (?,?,?,?,?) ON CONFLICT(site_id,date,event_name) DO UPDATE SET event_count=excluded.event_count,users=excluded.users");
    for (const row of eventRows) {
      const values = row.metricValues ?? [];
      saveEvent.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(not set)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0));
    }
    const saveCountry = db.prepare("INSERT INTO ga_country_metrics (site_id,date,country,users,sessions,conversions) VALUES (?,?,?,?,?,?) ON CONFLICT(site_id,date,country) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,conversions=excluded.conversions");
    for (const row of countryRows) {
      const values = row.metricValues ?? [];
      saveCountry.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(not set)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0));
    }
    const saveSource = db.prepare("INSERT INTO ga_source_metrics (site_id,date,source,medium,users,sessions,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date,source,medium) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,conversions=excluded.conversions");
    for (const row of sourceRows) {
      const values = row.metricValues ?? [];
      saveSource.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(direct)", row.dimensionValues?.[2]?.value ?? "(none)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0));
    }
    finish(gaRun, "success", dailyRows.length + pageRows.length + channelRows.length + eventRows.length + countryRows.length + sourceRows.length, null);
    messages.push("GA4: " + dailyRows.length + " daily, " + pageRows.length + " landing-page, " + channelRows.length + " channel, " + eventRows.length + " event, " + countryRows.length + " country, " + sourceRows.length + " source rows");
  } catch (error) {
    success = false;
    const message = errorText(error);
    finish(gaRun, "failed", 0, message);
    messages.push("GA4 failed: " + message);
  }

  const gscRun = begin(site.id, "gsc");
  try {
    const end = new Date();
    end.setDate(end.getDate() - 3);
    const format = (date: Date) => date.toISOString().slice(0, 10);
    const snapshotDate = format(end);
    const gsc = google.searchconsole({ version: "v1", auth });
    const start90 = new Date(end);
    start90.setDate(start90.getDate() - 89);
    const daily = await gsc.searchanalytics.query({ siteUrl: site.gsc_site_url, requestBody: { startDate: format(start90), endDate: snapshotDate, dimensions: ["date"], rowLimit: 25000 } });
    const dailyRows = daily.data.rows ?? [];
    const saveDaily = db.prepare("INSERT INTO gsc_daily_metrics (site_id,date,clicks,impressions,ctr,average_position) VALUES (?,?,?,?,?,?) ON CONFLICT(site_id,date) DO UPDATE SET clicks=excluded.clicks,impressions=excluded.impressions,ctr=excluded.ctr,average_position=excluded.average_position");
    for (const row of dailyRows) saveDaily.run(site.id, row.keys?.[0] ?? "", Number(row.clicks ?? 0), Number(row.impressions ?? 0), Number(row.ctr ?? 0), Number(row.position ?? 0));

    const saveQueryWindow = db.prepare("INSERT INTO gsc_query_window_metrics (site_id,snapshot_date,window_days,query,clicks,impressions,ctr,average_position) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(site_id,snapshot_date,window_days,query) DO UPDATE SET clicks=excluded.clicks,impressions=excluded.impressions,ctr=excluded.ctr,average_position=excluded.average_position");
    const savePageWindow = db.prepare("INSERT INTO gsc_page_window_metrics (site_id,snapshot_date,window_days,page_url,clicks,impressions,ctr,average_position) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(site_id,snapshot_date,window_days,page_url) DO UPDATE SET clicks=excluded.clicks,impressions=excluded.impressions,ctr=excluded.ctr,average_position=excluded.average_position");
    // query 与 page 各自的总量之外，再拉一份 query×page 配对 —— 这是唯一能回答
    // 「哪个页面在为哪个词排名」的数据，也是判断关键词同类相食的基础。
    const saveQueryPage = db.prepare("INSERT INTO gsc_query_page_metrics (site_id,snapshot_date,window_days,query,page_url,clicks,impressions,ctr,average_position) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(site_id,snapshot_date,window_days,query,page_url) DO UPDATE SET clicks=excluded.clicks,impressions=excluded.impressions,ctr=excluded.ctr,average_position=excluded.average_position");
    let queryCount = 0;
    let pageCount = 0;
    let pairCount = 0;
    for (const windowDays of [7, 28, 90]) {
      const start = new Date(end);
      start.setDate(start.getDate() - (windowDays - 1));
      const [queries, pages, pairs] = await Promise.all([
        gsc.searchanalytics.query({ siteUrl: site.gsc_site_url, requestBody: { startDate: format(start), endDate: snapshotDate, dimensions: ["query"], rowLimit: 25000 } }),
        gsc.searchanalytics.query({ siteUrl: site.gsc_site_url, requestBody: { startDate: format(start), endDate: snapshotDate, dimensions: ["page"], rowLimit: 25000 } }),
        gsc.searchanalytics.query({ siteUrl: site.gsc_site_url, requestBody: { startDate: format(start), endDate: snapshotDate, dimensions: ["query", "page"], rowLimit: 25000 } }),
      ]);
      const queryRows = queries.data.rows ?? [];
      const pageRows = pages.data.rows ?? [];
      const pairRows = pairs.data.rows ?? [];
      for (const row of queryRows) saveQueryWindow.run(site.id, snapshotDate, windowDays, row.keys?.[0] ?? "(not set)", Number(row.clicks ?? 0), Number(row.impressions ?? 0), Number(row.ctr ?? 0), Number(row.position ?? 0));
      for (const row of pageRows) savePageWindow.run(site.id, snapshotDate, windowDays, row.keys?.[0] ?? "", Number(row.clicks ?? 0), Number(row.impressions ?? 0), Number(row.ctr ?? 0), Number(row.position ?? 0));
      for (const row of pairRows) saveQueryPage.run(site.id, snapshotDate, windowDays, row.keys?.[0] ?? "(not set)", row.keys?.[1] ?? "", Number(row.clicks ?? 0), Number(row.impressions ?? 0), Number(row.ctr ?? 0), Number(row.position ?? 0));
      queryCount += queryRows.length;
      pageCount += pageRows.length;
      pairCount += pairRows.length;
    }

    finish(gscRun, "success", dailyRows.length + queryCount + pageCount + pairCount, null);
    messages.push("Search Console: " + dailyRows.length + " daily, " + queryCount + " keyword, " + pageCount + " landing-page, " + pairCount + " keyword-page rows across 7/28/90 days");
  } catch (error) {
    success = false;
    const message = errorText(error);
    finish(gscRun, "failed", 0, message);
    messages.push("Search Console failed: " + message);
  }

  return { status: success ? "success" : "partial_failure", message: messages.join(" / ") };
}

export function syncSite(siteId: string) {
  const existing = locks.get(siteId);
  if (existing) return existing;
  const task = runSiteSync(siteId).finally(() => locks.delete(siteId));
  locks.set(siteId, task);
  return task;
}
