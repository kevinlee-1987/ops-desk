import "server-only";
import { randomUUID } from "node:crypto";
import db, { initializeDatabase } from "@/lib/db";
import type { DailyTrend, DashboardSnapshot, EventBreakdown, SeoBreakdown, Site, TrafficBreakdown } from "@/lib/types";

export type DateRangeDays = 7 | 28 | 90;
const validDays = new Set<number>([7, 28, 90]);
export function normalizeRangeDays(value: number | undefined): DateRangeDays {
  const days = value ?? 28;
  return validDays.has(days) ? days as DateRangeDays : 28;
}

function seedSite() {
  const row = db.prepare("SELECT COUNT(*) AS count FROM sites").get() as { count: number };
  if (row.count) return;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO sites (id,name,domain,currency,timezone,target_country,language,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run("eland-bag", "Eland Bag", "elandbag.com", "USD", "Asia/Shanghai", "United States", "en", 1, now, now);
}

function mapSite(row: Record<string, unknown>): Site {
  return { id: String(row.id), name: String(row.name), domain: String(row.domain), ga4PropertyId: row.ga4_property_id ? String(row.ga4_property_id) : null, gscSiteUrl: row.gsc_site_url ? String(row.gsc_site_url) : null, currency: String(row.currency), timezone: String(row.timezone), targetCountry: String(row.target_country), language: String(row.language), enabled: Boolean(row.enabled) };
}

export function getSites(): Site[] {
  initializeDatabase();
  seedSite();
  return (db.prepare("SELECT * FROM sites ORDER BY created_at ASC").all() as Array<Record<string, unknown>>).map(mapSite);
}

export function addSite(input: Omit<Site, "id">): Site {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare("INSERT INTO sites (id,name,domain,ga4_property_id,gsc_site_url,currency,timezone,target_country,language,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(id, input.name, input.domain, input.ga4PropertyId, input.gscSiteUrl, input.currency, input.timezone, input.targetCountry, input.language, input.enabled ? 1 : 0, now, now);
  return { ...input, id };
}

export function updateSiteConnection(id: string, ga4PropertyId: string | null, gscSiteUrl: string | null): Site | null {
  initializeDatabase();
  const now = new Date().toISOString();
  const result = db.prepare("UPDATE sites SET ga4_property_id=?,gsc_site_url=?,updated_at=? WHERE id=?").run(ga4PropertyId, gscSiteUrl, now, id);
  if (!result.changes) return null;
  return mapSite(db.prepare("SELECT * FROM sites WHERE id=?").get(id) as Record<string, unknown>);
}

function siteScope(sites: Site[]) {
  const ids = sites.map((site) => site.id);
  return { ids, marks: ids.map(() => "?").join(",") || "''" };
}

function startDate(days: DateRangeDays) {
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  return start.toISOString().slice(0, 10);
}

function mapTraffic(rows: TrafficBreakdown[]) {
  return rows.map((row) => ({ label: String(row.label), users: Number(row.users), sessions: Number(row.sessions), pageViews: Number(row.pageViews) }));
}

function mapSeo(rows: SeoBreakdown[]) {
  return rows.map((row) => ({ label: String(row.label), clicks: Number(row.clicks), impressions: Number(row.impressions), ctr: Number(row.ctr), position: Number(row.position) }));
}

export function getDashboardSnapshot(siteId?: string, requestedDays?: number): DashboardSnapshot {
  const rangeDays = normalizeRangeDays(requestedDays);
  const sites = getSites();
  const selectedSites = siteId ? sites.filter((site) => site.id === siteId) : sites;
  const scopedSites = selectedSites.length ? selectedSites : sites;
  const { ids, marks } = siteScope(scopedSites);
  const start7 = startDate(7);
  const start28 = startDate(28);
  const rangeStart = startDate(rangeDays);
  const sum = (table: string, column: string, start: string) => db.prepare("SELECT COALESCE(SUM(" + column + "),0) AS value FROM " + table + " WHERE date>=? AND site_id IN (" + marks + ")").get(start, ...ids) as { value: number };
  const users7 = Number(sum("ga_daily_metrics", "users", start7).value);
  const users28 = Number(sum("ga_daily_metrics", "users", start28).value);
  const clicks7 = Number(sum("gsc_daily_metrics", "clicks", start7).value);
  const clicks28 = Number(sum("gsc_daily_metrics", "clicks", start28).value);
  // 询盘 = GA4 generate_lead 的人数（按人算，不按提交次数算）。
  // 注意：ga_event_metrics 只有每日粒度，这里是把每天的 users 相加，
  // 同一个人在窗口内多天提交会被重复计入 —— 是上界，不是窗口内去重人数。
  const leads7 = Number((db.prepare("SELECT COALESCE(SUM(users),0) AS value FROM ga_event_metrics WHERE event_name=? AND date>=? AND site_id IN (" + marks + ")").get("generate_lead", start7, ...ids) as { value: number }).value);

  const gaTrend = (db.prepare("SELECT date,users FROM ga_daily_metrics WHERE date>=? AND site_id IN (" + marks + ") ORDER BY date").all(rangeStart, ...ids) as Array<{ date: string; users: number }>).map((row) => ({ date: String(row.date), users: Number(row.users) }));
  const gscTrend = (db.prepare("SELECT date,clicks FROM gsc_daily_metrics WHERE date>=? AND site_id IN (" + marks + ") ORDER BY date").all(rangeStart, ...ids) as Array<{ date: string; clicks: number }>).map((row) => ({ date: String(row.date), clicks: Number(row.clicks) }));
  const trendMap = new Map<string, DailyTrend>();
  for (const row of gaTrend) trendMap.set(row.date, { date: row.date, users: row.users, clicks: 0 });
  for (const row of gscTrend) {
    const current = trendMap.get(row.date) ?? { date: row.date, users: 0, clicks: 0 };
    current.clicks = row.clicks;
    trendMap.set(row.date, current);
  }
  const trafficTrend = Array.from(trendMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const trafficSources = mapTraffic(db.prepare("SELECT channel AS label,SUM(users) AS users,SUM(sessions) AS sessions,0 AS pageViews FROM ga_channel_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY channel ORDER BY sessions DESC LIMIT 10").all(rangeStart, ...ids) as TrafficBreakdown[]);
  const landingPages = mapTraffic(db.prepare("SELECT page_path AS label,SUM(users) AS users,SUM(sessions) AS sessions,SUM(page_views) AS pageViews FROM ga_page_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY page_path ORDER BY pageViews DESC LIMIT 10").all(rangeStart, ...ids) as TrafficBreakdown[]);
  const events = (db.prepare("SELECT event_name AS label,SUM(event_count) AS events,SUM(users) AS users FROM ga_event_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY event_name ORDER BY events DESC LIMIT 12").all(rangeStart, ...ids) as EventBreakdown[]).map((row) => ({ label: String(row.label), events: Number(row.events), users: Number(row.users) }));

  const latestWindow = (table: string) => (db.prepare("SELECT MAX(snapshot_date) AS value FROM " + table + " WHERE window_days=? AND site_id IN (" + marks + ")").get(rangeDays, ...ids) as { value: string | null }).value;
  const querySnapshot = latestWindow("gsc_query_window_metrics");
  const pageSnapshot = latestWindow("gsc_page_window_metrics");
  const seoSelect = (label: string) => "SELECT " + label + " AS label,SUM(clicks) AS clicks,SUM(impressions) AS impressions,CASE WHEN SUM(impressions)>0 THEN CAST(SUM(clicks) AS REAL)/SUM(impressions) ELSE 0 END AS ctr,CASE WHEN SUM(impressions)>0 THEN SUM(average_position*impressions)/SUM(impressions) ELSE 0 END AS position ";
  const keywords = querySnapshot
    ? mapSeo(db.prepare(seoSelect("query") + "FROM gsc_query_window_metrics WHERE snapshot_date=? AND window_days=? AND site_id IN (" + marks + ") GROUP BY query ORDER BY clicks DESC,impressions DESC LIMIT 10").all(querySnapshot, rangeDays, ...ids) as SeoBreakdown[])
    : [];
  const seoPages = pageSnapshot
    ? mapSeo(db.prepare(seoSelect("page_url") + "FROM gsc_page_window_metrics WHERE snapshot_date=? AND window_days=? AND site_id IN (" + marks + ") GROUP BY page_url ORDER BY clicks DESC,impressions DESC LIMIT 10").all(pageSnapshot, rangeDays, ...ids) as SeoBreakdown[])
    : [];

  const hasData = users28 > 0 || clicks28 > 0;
  const configured = scopedSites.some((site) => site.ga4PropertyId && site.gscSiteUrl);
  return {
    sites,
    rangeDays,
    totals: { users7d: users7, users28d: users28, clicks7d: clicks7, clicks28d: clicks28, leads7d: leads7, orderAmount7d: 0 },
    trafficTrend,
    trafficSources,
    events,
    landingPages,
    keywords,
    seoPages,
    alerts: configured || hasData ? [] : [{ id: "connection", siteName: scopedSites[0]?.name ?? "Site", severity: "info", message: "GA4 and Search Console are not connected. All metrics are zero, not real performance.", createdAt: new Date().toISOString() }],
    dataState: hasData ? "connected" : "waiting_for_connection",
  };
}
