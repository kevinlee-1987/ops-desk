import "server-only";

import { randomUUID } from "node:crypto";
import { google } from "googleapis";
import db, { initializeDatabase } from "@/lib/db";
import { authMode } from "@/lib/auth";
import { grantAccessHint, isPermissionError } from "@/lib/google-access";
import { normalizePagePath } from "@/lib/page-path";

import { syncD1Leads } from '@/lib/d1-leads';
import { syncReacho } from '@/lib/reacho';

type SiteRow = { id: string; domain: string; ga4_property_id: string | null; gsc_site_url: string | null };
/** URL Inspection 配额是每属性 2000 次/天，且每次约 1 秒。每轮只查一批最久没查的，
 *  多轮之后自然覆盖全站；这样单次同步耗时可控，也不会撞配额。 */
const INSPECT_BATCH = 40;
const INSPECT_CONCURRENCY = 4;
export type SiteSyncResult = { status: "success" | "partial_failure" | "needs_configuration" | "not_found"; message: string };

const locks = new Map<string, Promise<SiteSyncResult>>();
const day = (value: string) => value.length === 8 ? value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6, 8) : value;
/**
 * 权限错误单独加一句「去哪授权」。
 *
 * 这一类不是故障、重试也没用：唯一的解法是租户去 Google 后台把我们的服务账号
 * 加成 reader。跟真正的失败混在一起只报「同步失败」的话，对方只会反复点重试。
 */
const errorText = (error: unknown) => {
  const base = error instanceof Error ? error.message.slice(0, 500) : "Google API request failed.";
  return isPermissionError(error) ? base + " —— " + grantAccessHint() : base;
};

function begin(siteId: string, source: "ga4" | "gsc" | "inspection") {
  const id = randomUUID();
  db.prepare("INSERT INTO sync_runs (id,site_id,source,status,started_at) VALUES (?,?,?,?,?)").run(id, siteId, source, "running", new Date().toISOString());
  return id;
}

function finish(id: string, status: "success" | "failed", records: number, error: string | null) {
  db.prepare("UPDATE sync_runs SET status=?,finished_at=?,records_synced=?,error_message=? WHERE id=?").run(status, new Date().toISOString(), records, error, id);
}

async function runSiteSync(siteId: string): Promise<SiteSyncResult> {
  initializeDatabase();
  const site = db.prepare("SELECT id,domain,ga4_property_id,gsc_site_url FROM sites WHERE id=?").get(siteId) as SiteRow | undefined;
  if (!site) return { status: "not_found", message: "Site not found." };

  const messages: string[] = [];
  let success = true;

  // 询盘先同步，而且**不受 Google 配置影响** —— 它来自 ReachoAI，跟 Google 毫无关系。
  //
  // 原来这两行在 Google 配置检查之后，于是新租户在完成 Google 授权之前，面板对他
  // 是完全空的：他加了站点、点同步，只得到一句「请先填写 GA4…」，连本来就能拿到的
  // 询盘也一条没有。而 Google 授权要跨到另一个系统操作，恰恰是接入时最容易卡住的
  // 一步 —— 卡在那里的同时看不到任何数据，很容易让人以为面板根本没用。
  //
  // 询盘又是工厂老板最先想看的东西。所以顺序反过来：先给他能给的。
  const d1Result = await syncD1Leads(site.id, site.domain);
  messages.push(d1Result.message);
  if (d1Result.status === 'failed') success = false;
  const reachoResult = await syncReacho(site.id);
  messages.push(reachoResult.message);
  if (reachoResult.status === 'failed') success = false;

  // Google 那部分单独降级：没配好就到此为止，但上面的询盘结果照常带回去，
  // 不要让「流量还没接」把「询盘已经同步了 N 条」这条信息一起吞掉。
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    messages.push("服务端尚未配置 Google 服务账号凭证，流量与 SEO 数据暂不可用，请联系管理员。");
    return { status: "needs_configuration", message: messages.join(" | ") };
  }
  if (!site.ga4_property_id || !site.gsc_site_url) {
    // 这句话要说清「接下来做什么」：租户改不了服务端配置，他能做的只有填属性 ID
    // + 去 Google 后台授权我们的服务账号。原来那句「请配置本地 Google 凭证」对租户
    // 是纯噪音 —— 他没有「本地」。
    messages.push(authMode() === "reacho"
      ? `流量与 SEO 数据尚未接入：请先填写 GA4 媒体资源 ID 与 Search Console 资源地址。${grantAccessHint()}`
      : "Please add both property identifiers and local Google credentials.");
    return { status: "needs_configuration", message: messages.join(" | ") };
  }

  const auth = new google.auth.GoogleAuth({ scopes: ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/webmasters.readonly"] });
  const dates = { dateRanges: [{ startDate: "90daysAgo", endDate: "today" }], orderBys: [{ dimension: { dimensionName: "date" } }] };

  const gaRun = begin(site.id, "ga4");
  try {
    const ga = google.analyticsdata({ version: "v1beta", auth });
    const [daily, page, channel, events, country, source, device, outbound, platform] = await Promise.all([
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }, { name: "engagementRate" }, { name: "conversions" }] } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "pagePathPlusQueryString" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "activeUsers" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "country" }, { name: "continent" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "sessionSource" }, { name: "sessionMedium" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "deviceCategory" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "conversions" }], limit: "100000" } }),
      // 出站链接点击。WhatsApp / Messenger 这类询盘一旦跳出站点就再也追不到，
      // 点击是唯一能留在 GA4 里的信号 —— 它只能回答「哪个渠道在推动客户想联系你」，
      // 不能对应到具体某一条询盘。
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "linkDomain" }, { name: "sessionDefaultChannelGroup" }], metrics: [{ name: "eventCount" }, { name: "activeUsers" }], dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "click" } } }, limit: "100000" } }),
      // 操作系统 × 设备，只为算出每天的「疑似自动化会话数」——不单独落表，
      // 聚合成一个数写进 ga_daily_metrics。为什么是这两个维度见 lib/traffic-quality。
      ga.properties.runReport({ property: "properties/" + site.ga4_property_id, requestBody: { ...dates, dimensions: [{ name: "date" }, { name: "operatingSystem" }, { name: "deviceCategory" }], metrics: [{ name: "sessions" }], limit: "100000" } }),
    ]);
    const dailyRows = daily.data.rows ?? [];
    const pageRows = page.data.rows ?? [];
    const channelRows = channel.data.rows ?? [];
    const eventRows = events.data.rows ?? [];
    const countryRows = country.data.rows ?? [];
    const sourceRows = source.data.rows ?? [];
    const deviceRows = device.data.rows ?? [];
    const outboundRows = outbound.data.rows ?? [];

    // desktop + Linux 的会话按日汇总 —— 无头 Chrome 的默认自报身份。
    // 这两个站的买家在美欧，正常日子这个数是 0 到 2；2026-08-07 是 133/143。
    const automatedByDate = new Map<string, number>();
    for (const row of platform.data.rows ?? []) {
      if ((row.dimensionValues?.[1]?.value ?? "") !== "Linux") continue;
      if ((row.dimensionValues?.[2]?.value ?? "") !== "desktop") continue;
      const date = day(row.dimensionValues?.[0]?.value ?? "");
      automatedByDate.set(date, (automatedByDate.get(date) ?? 0) + Number(row.metricValues?.[0]?.value ?? 0));
    }

    // GA4 会把新会话临时归为 Unassigned，数日后完成归因——这些行从之后的 API 响应里
    // **整行消失**。只 upsert 从不删除的话，消失的行永久滞留，渠道等维度的求和会比
    // 日汇总虚高（2026-08-01 在 eland-bag 上实测连续五天 +5..+16 sessions）。
    // 请求本就是 90 天全量重拉，所以写入前先清掉响应覆盖的窗口，历史幽灵行随第一次
    // 同步自愈。ga_daily_metrics 不清：date 行永远在响应里，upsert 足够。
    //
    // 删除边界取响应里实际返回的最早日期，而不是本地推算的「90 天前」——GA 的
    // 90daysAgo 按属性时区解析，本地按 UTC 多算一天就会删掉 API 不再返回的一天，
    // 在窗口边缘永久打洞；少删只是让一条 90 天前的幽灵行多活几天，等窗口滑过去。
    const gaDimensionTables = ["ga_page_metrics", "ga_channel_metrics", "ga_event_metrics", "ga_country_metrics", "ga_source_metrics", "ga_device_metrics", "ga_outbound_clicks"];
    let windowStart: string | null = null;
    for (const row of dailyRows) {
      const date = day(row.dimensionValues?.[0]?.value ?? "");
      if (date && (!windowStart || date < windowStart)) windowStart = date;
    }

    let mergedPageCount = 0;
    // 删与插必须在同一个事务里：只删不插的中间态一旦落盘，同步失败就等于清空了 90 天维度数据。
    db.exec("BEGIN IMMEDIATE");
    try {
      if (windowStart) for (const table of gaDimensionTables) db.prepare("DELETE FROM " + table + " WHERE site_id=? AND date>=?").run(site.id, windowStart);
      const saveDaily = db.prepare("INSERT INTO ga_daily_metrics (site_id,date,users,sessions,page_views,engagement_rate,conversions,automated_sessions) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(site_id,date) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,page_views=excluded.page_views,engagement_rate=excluded.engagement_rate,conversions=excluded.conversions,automated_sessions=excluded.automated_sessions");
      for (const row of dailyRows) {
        const values = row.metricValues ?? [];
        const date = day(row.dimensionValues?.[0]?.value ?? "");
        saveDaily.run(site.id, date, Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0), Number(values[3]?.value ?? 0), Number(values[4]?.value ?? 0), automatedByDate.get(date) ?? 0);
      }
      // 归一化会让多个 GA 行落到同一个 (date, page_path) 上，所以先在内存里合并再写。
      // 直接逐行 upsert 的话，后一行会覆盖前一行 —— 十个测试变体只剩最后一个的数字。
      // users 相加是近似（同一个人访问了两个变体会被算两次），但看板本来就在
      // SUM(users) GROUP BY page_path，这一步没有引入新的误差。
      const mergedPages = new Map<string, { date: string; path: string; users: number; sessions: number; pageViews: number; conversions: number }>();
      for (const row of pageRows) {
        const values = row.metricValues ?? [];
        const date = day(row.dimensionValues?.[0]?.value ?? "");
        const path = normalizePagePath(row.dimensionValues?.[1]?.value ?? "/");
        const key = date + " " + path;
        const current = mergedPages.get(key) ?? { date, path, users: 0, sessions: 0, pageViews: 0, conversions: 0 };
        current.users += Number(values[0]?.value ?? 0);
        current.sessions += Number(values[1]?.value ?? 0);
        current.pageViews += Number(values[2]?.value ?? 0);
        current.conversions += Number(values[3]?.value ?? 0);
        mergedPages.set(key, current);
      }
      const savePage = db.prepare("INSERT INTO ga_page_metrics (site_id,date,page_path,users,sessions,page_views,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date,page_path) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,page_views=excluded.page_views,conversions=excluded.conversions");
      for (const row of mergedPages.values()) savePage.run(site.id, row.date, row.path, row.users, row.sessions, row.pageViews, row.conversions);
      mergedPageCount = mergedPages.size;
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
      const saveCountry = db.prepare("INSERT INTO ga_country_metrics (site_id,date,country,continent,users,sessions,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date,country) DO UPDATE SET continent=excluded.continent,users=excluded.users,sessions=excluded.sessions,conversions=excluded.conversions");
      for (const row of countryRows) {
        const values = row.metricValues ?? [];
        saveCountry.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(not set)", row.dimensionValues?.[2]?.value ?? null, Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0));
      }
      const saveSource = db.prepare("INSERT INTO ga_source_metrics (site_id,date,source,medium,users,sessions,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date,source,medium) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,conversions=excluded.conversions");
      for (const row of sourceRows) {
        const values = row.metricValues ?? [];
        saveSource.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(direct)", row.dimensionValues?.[2]?.value ?? "(none)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0));
      }
      const saveDevice = db.prepare("INSERT INTO ga_device_metrics (site_id,date,device,users,sessions,conversions) VALUES (?,?,?,?,?,?) ON CONFLICT(site_id,date,device) DO UPDATE SET users=excluded.users,sessions=excluded.sessions,conversions=excluded.conversions");
      for (const row of deviceRows) {
        const values = row.metricValues ?? [];
        saveDevice.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), row.dimensionValues?.[1]?.value ?? "(not set)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0), Number(values[2]?.value ?? 0));
      }
      const saveOutbound = db.prepare("INSERT INTO ga_outbound_clicks (site_id,date,link_domain,channel,events,users) VALUES (?,?,?,?,?,?) ON CONFLICT(site_id,date,link_domain,channel) DO UPDATE SET events=excluded.events,users=excluded.users");
      for (const row of outboundRows) {
        const values = row.metricValues ?? [];
        const domain = row.dimensionValues?.[1]?.value ?? "";
        if (!domain || domain === "(not set)") continue;
        saveOutbound.run(site.id, day(row.dimensionValues?.[0]?.value ?? ""), domain, row.dimensionValues?.[2]?.value ?? "(not set)", Number(values[0]?.value ?? 0), Number(values[1]?.value ?? 0));
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    finish(gaRun, "success", dailyRows.length + pageRows.length + channelRows.length + eventRows.length + countryRows.length + sourceRows.length + deviceRows.length + outboundRows.length, null);
    messages.push("GA4: " + dailyRows.length + " daily, " + pageRows.length + " landing-page (merged into " + mergedPageCount + "), " + channelRows.length + " channel, " + eventRows.length + " event, " + countryRows.length + " country, " + sourceRows.length + " source, " + deviceRows.length + " device, " + outboundRows.length + " outbound-click rows");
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

  const inspectRun = begin(site.id, "inspection");
  try {
    const gsc = google.searchconsole({ version: "v1", auth });
    const now = new Date().toISOString();

    const sitemaps = await gsc.sitemaps.list({ siteUrl: site.gsc_site_url });
    const saveSitemap = db.prepare("INSERT INTO sitemap_status (site_id,path,submitted,last_downloaded,checked_at) VALUES (?,?,?,?,?) ON CONFLICT(site_id,path) DO UPDATE SET submitted=excluded.submitted,last_downloaded=excluded.last_downloaded,checked_at=excluded.checked_at");
    let submittedTotal = 0;
    for (const entry of sitemaps.data.sitemap ?? []) {
      // contents[].indexed 已被 Google 废弃（恒为 0），只取 submitted，真实收录靠逐个 inspect。
      const submitted = (entry.contents ?? []).reduce((total, item) => total + Number(item.submitted ?? 0), 0);
      submittedTotal += submitted;
      saveSitemap.run(site.id, entry.path ?? "", submitted, entry.lastDownloaded ?? null, now);
    }

    // 候选 URL：GSC 里有展现的页面（已被搜索看到）+ GA4 里有访问的页面（可能还没被收录）。
    // 后者正是最需要确认索引状态的那批。
    const gscUrls = (db.prepare("SELECT DISTINCT page_url AS url FROM gsc_page_window_metrics WHERE site_id=?").all(site.id) as Array<{ url: string }>).map((row) => row.url);
    const origin = gscUrls[0] ? new URL(gscUrls[0]).origin : "https://" + site.domain;
    const gaUrls = (db.prepare("SELECT DISTINCT page_path AS path FROM ga_page_metrics WHERE site_id=?").all(site.id) as Array<{ path: string }>)
      .map((row) => row.path.startsWith("http") ? row.path : origin + (row.path.startsWith("/") ? row.path : "/" + row.path));
    const candidates = Array.from(new Set([...gscUrls, ...gaUrls])).filter((url) => url.startsWith("http"));

    const checked = new Map((db.prepare("SELECT url,checked_at FROM url_inspections WHERE site_id=?").all(site.id) as Array<{ url: string; checked_at: string }>).map((row) => [row.url, row.checked_at]));
    const queue = candidates.sort((a, b) => (checked.get(a) ?? "").localeCompare(checked.get(b) ?? "")).slice(0, INSPECT_BATCH);

    const saveInspection = db.prepare("INSERT INTO url_inspections (site_id,url,verdict,coverage_state,robots_txt_state,indexing_state,last_crawl_time,google_canonical,checked_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(site_id,url) DO UPDATE SET verdict=excluded.verdict,coverage_state=excluded.coverage_state,robots_txt_state=excluded.robots_txt_state,indexing_state=excluded.indexing_state,last_crawl_time=excluded.last_crawl_time,google_canonical=excluded.google_canonical,checked_at=excluded.checked_at");
    let inspected = 0;
    let failedUrls = 0;
    for (let offset = 0; offset < queue.length; offset += INSPECT_CONCURRENCY) {
      const batch = queue.slice(offset, offset + INSPECT_CONCURRENCY);
      const results = await Promise.allSettled(batch.map((url) => gsc.urlInspection.index.inspect({ requestBody: { inspectionUrl: url, siteUrl: site.gsc_site_url as string } })));
      results.forEach((result, index) => {
        if (result.status !== "fulfilled") { failedUrls += 1; return; }
        const status = result.value.data.inspectionResult?.indexStatusResult ?? {};
        saveInspection.run(site.id, batch[index], status.verdict ?? "UNKNOWN", status.coverageState ?? "Unknown", status.robotsTxtState ?? "UNKNOWN", status.indexingState ?? "UNKNOWN", status.lastCrawlTime ?? null, status.googleCanonical ?? null, now);
        inspected += 1;
      });
    }

    finish(inspectRun, "success", inspected, failedUrls ? failedUrls + " URL inspections failed" : null);
    messages.push("Index: sitemap " + submittedTotal + " submitted, " + inspected + "/" + candidates.length + " URLs inspected this round");
  } catch (error) {
    // 索引检查失败不影响 GA4/GSC 的同步结论 —— 它是附加信息，不是核心指标。
    const message = errorText(error);
    finish(inspectRun, "failed", 0, message);
    messages.push("Index check failed: " + message);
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
