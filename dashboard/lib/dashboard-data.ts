import "server-only";
import { randomUUID } from "node:crypto";
import db, { initializeDatabase } from "@/lib/db";
import type { Alert, DailyTrend, DashboardSnapshot, EventBreakdown, QueryPagePair, RankMover, SeoBreakdown, Site, TrafficBreakdown } from "@/lib/types";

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

function startDate(days: number) {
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

  // 上一等长周期：当期是 [start7, 今天]，上期就是 [start14, start7)。
  // 页面顶部一直写着「与上一等长周期对比」，这里把它真正算出来。
  const start14 = startDate(14);
  const start56 = startDate(56);
  const sumBetween = (table: string, column: string, from: string, to: string) => Number((db.prepare("SELECT COALESCE(SUM(" + column + "),0) AS value FROM " + table + " WHERE date>=? AND date<? AND site_id IN (" + marks + ")").get(from, to, ...ids) as { value: number }).value);
  const prevUsers7 = sumBetween("ga_daily_metrics", "users", start14, start7);
  const prevUsers28 = sumBetween("ga_daily_metrics", "users", start56, start28);
  const prevClicks7 = sumBetween("gsc_daily_metrics", "clicks", start14, start7);
  const prevClicks28 = sumBetween("gsc_daily_metrics", "clicks", start56, start28);
  const prevLeads7 = Number((db.prepare("SELECT COALESCE(SUM(users),0) AS value FROM ga_event_metrics WHERE event_name=? AND date>=? AND date<? AND site_id IN (" + marks + ")").get("generate_lead", start14, start7, ...ids) as { value: number }).value);
  // 上期为 0 时百分比没有意义，返回 null 让 UI 显示「—」而不是 +∞ 或 +100%。
  const delta = (current: number, previous: number) => previous > 0 ? (current - previous) / previous : null;
  const deltas = { users7d: delta(users7, prevUsers7), users28d: delta(users28, prevUsers28), clicks7d: delta(clicks7, prevClicks7), clicks28d: delta(clicks28, prevClicks28), leads7d: delta(leads7, prevLeads7), orderAmount7d: null };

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

  // 国家：标出是否命中站点配置的目标市场，用来判断流量质量而不只是流量大小。
  const targetCountries = new Set(scopedSites.map((site) => site.targetCountry).filter(Boolean));
  const countries = (db.prepare("SELECT country AS label,SUM(users) AS users,SUM(sessions) AS sessions,SUM(conversions) AS conversions FROM ga_country_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY country ORDER BY users DESC LIMIT 12").all(rangeStart, ...ids) as Array<{ label: string; users: number; sessions: number; conversions: number }>)
    .map((row) => ({ label: String(row.label), users: Number(row.users), sessions: Number(row.sessions), conversions: Number(row.conversions), isTarget: targetCountries.has(String(row.label)) }));

  // 来源明细：渠道大类之下的一层，例如把 "AI Assistant" 拆成 chatgpt.com / perplexity.ai。
  const sources = (db.prepare("SELECT source,medium,SUM(users) AS users,SUM(sessions) AS sessions,SUM(conversions) AS conversions FROM ga_source_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY source,medium ORDER BY users DESC LIMIT 15").all(rangeStart, ...ids) as Array<{ source: string; medium: string; users: number; sessions: number; conversions: number }>)
    .map((row) => ({ source: String(row.source), medium: String(row.medium), users: Number(row.users), sessions: Number(row.sessions), conversions: Number(row.conversions) }));

  const pairSnapshot = latestWindow("gsc_query_page_metrics");
  const pairRows = pairSnapshot
    ? (db.prepare("SELECT query,page_url AS pageUrl,SUM(clicks) AS clicks,SUM(impressions) AS impressions,CASE WHEN SUM(impressions)>0 THEN CAST(SUM(clicks) AS REAL)/SUM(impressions) ELSE 0 END AS ctr,CASE WHEN SUM(impressions)>0 THEN SUM(average_position*impressions)/SUM(impressions) ELSE 0 END AS position FROM gsc_query_page_metrics WHERE snapshot_date=? AND window_days=? AND site_id IN (" + marks + ") GROUP BY query,page_url ORDER BY impressions DESC").all(pairSnapshot, rangeDays, ...ids) as QueryPagePair[])
      .map((row) => ({ query: String(row.query), pageUrl: String(row.pageUrl), clicks: Number(row.clicks), impressions: Number(row.impressions), ctr: Number(row.ctr), position: Number(row.position) }))
    : [];
  const queryPages = pairRows.slice(0, 20);
  // 同类相食：同一个 query 有 2 个以上页面在争排名，通常意味着内容重复、权重分散。
  const perQuery = new Map<string, QueryPagePair[]>();
  for (const row of pairRows) perQuery.set(row.query, [...(perQuery.get(row.query) ?? []), row]);
  const cannibalized = Array.from(perQuery.values()).filter((rows) => rows.length > 1).flat().sort((a, b) => b.impressions - a.impressions).slice(0, 20);

  // 索引覆盖：sitemap 提交量 vs 实际确认收录。inspected < submitted 是正常的，
  // 因为 URL Inspection 是每轮同步查一批、轮换推进的。
  const submitted = Number((db.prepare("SELECT COALESCE(SUM(submitted),0) AS value FROM sitemap_status WHERE site_id IN (" + marks + ")").get(...ids) as { value: number }).value);
  const inspectionRows = db.prepare("SELECT url,coverage_state AS coverageState,verdict FROM url_inspections WHERE site_id IN (" + marks + ")").all(...ids) as Array<{ url: string; coverageState: string; verdict: string }>;
  const notIndexed = inspectionRows.filter((row) => row.verdict !== "PASS").map((row) => ({ url: String(row.url), coverageState: String(row.coverageState) }));
  const indexCoverage = { submitted, inspected: inspectionRows.length, indexed: inspectionRows.length - notIndexed.length, notIndexed: notIndexed.slice(0, 20) };

  // 排名变化：对比最近两个快照。position 变小 = 排名上升，所以 delta<0 是好事。
  const snapshotDates = (db.prepare("SELECT DISTINCT snapshot_date AS date FROM gsc_query_window_metrics WHERE window_days=? AND site_id IN (" + marks + ") ORDER BY snapshot_date DESC LIMIT 2").all(rangeDays, ...ids) as Array<{ date: string }>).map((row) => row.date);
  let risers: RankMover[] = [];
  let fallers: RankMover[] = [];
  if (snapshotDates.length === 2) {
    const movers = (db.prepare("SELECT c.query,SUM(c.impressions) AS impressions,SUM(c.clicks) AS clicks,SUM(c.average_position*c.impressions)/NULLIF(SUM(c.impressions),0) AS position,SUM(p.average_position*p.impressions)/NULLIF(SUM(p.impressions),0) AS previousPosition FROM gsc_query_window_metrics c JOIN gsc_query_window_metrics p ON p.site_id=c.site_id AND p.query=c.query AND p.window_days=c.window_days AND p.snapshot_date=? WHERE c.snapshot_date=? AND c.window_days=? AND c.site_id IN (" + marks + ") GROUP BY c.query HAVING SUM(c.impressions)>=3 AND SUM(p.impressions)>0").all(snapshotDates[1], snapshotDates[0], rangeDays, ...ids) as RankMover[])
      .map((row) => ({ query: String(row.query), position: Number(row.position), previousPosition: Number(row.previousPosition), delta: Number(row.position) - Number(row.previousPosition), impressions: Number(row.impressions), clicks: Number(row.clicks) }))
      .filter((row) => Math.abs(row.delta) >= 1);
    risers = movers.filter((row) => row.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 10);
    fallers = movers.filter((row) => row.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 10);
  }

  const hasData = users28 > 0 || clicks28 > 0;
  const configured = scopedSites.some((site) => site.ga4PropertyId && site.gscSiteUrl);

  // 告警在读取时实时算，不落 alerts 表：数据一变就跟着变，也不用处理去重和过期。
  const scopeName = scopedSites.length === 1 ? scopedSites[0].name : (scopedSites[0]?.name ?? "Site");
  const alerts: Alert[] = [];
  const now = new Date().toISOString();
  const add = (id: string, severity: Alert["severity"], message: string) => alerts.push({ id, siteName: scopeName, severity, message, createdAt: now });

  if (!configured && !hasData) add("connection", "info", "GA4 and Search Console are not connected. All metrics are zero, not real performance.");

  // 最近一次同步失败
  const failed = db.prepare("SELECT si.name AS site,r.source,r.error_message AS error FROM sync_runs r JOIN sites si ON si.id=r.site_id WHERE r.site_id IN (" + marks + ") AND r.status='failed' AND r.started_at=(SELECT MAX(started_at) FROM sync_runs WHERE site_id=r.site_id AND source=r.source) ").all(...ids) as Array<{ site: string; source: string; error: string | null }>;
  for (const row of failed) add("sync-" + row.site + "-" + row.source, "error", row.site + " 的 " + (row.source === "ga4" ? "GA4" : "Search Console") + " 最近一次同步失败：" + (row.error ?? "未知错误").slice(0, 120));

  // 流量周环比大幅下滑
  if (prevUsers7 >= 10 && users7 < prevUsers7 * 0.7) add("traffic-drop", "warning", "近 7 天用户 " + users7 + "，较上一周期 " + prevUsers7 + " 下滑 " + Math.round((1 - users7 / prevUsers7) * 100) + "%。");

  // 询盘断流
  if (prevLeads7 > 0 && leads7 === 0) add("leads-zero", "warning", "近 7 天没有任何询盘，上一周期有 " + prevLeads7 + " 个。");

  // 目标市场占比过低 —— 流量不小但没打到目标客户，比总量下滑更值得先看
  const targetUsers = countries.filter((row) => row.isTarget).reduce((total, row) => total + row.users, 0);
  const allUsers = countries.reduce((total, row) => total + row.users, 0);
  if (targetCountries.size > 0 && allUsers >= 30 && targetUsers / allUsers < 0.5) {
    add("off-target", "warning", "目标市场（" + Array.from(targetCountries).join("、") + "）只占 " + Math.round((targetUsers / allUsers) * 100) + "% 的用户，其余流量来自非目标地区。");
  }

  // 同类相食：同一个词 3 个以上页面在争，权重被分散
  // 抽查里未收录占比过高 —— 未收录的页面永远不会带来自然流量
  if (indexCoverage.inspected >= 10 && indexCoverage.notIndexed.length / indexCoverage.inspected > 0.3) {
    add("index-coverage", "warning", "已抽查的 " + indexCoverage.inspected + " 个页面里有 " + indexCoverage.notIndexed.length + " 个未被收录（" + Math.round(indexCoverage.notIndexed.length / indexCoverage.inspected * 100) + "%）。见 SEO 页。");
  }

  const heavy = Array.from(perQuery.entries()).filter(([, rows]) => rows.length >= 3).sort((a, b) => b[1].length - a[1].length);
  if (heavy.length) add("cannibalization", "warning", "有 " + heavy.length + " 个搜索词被多个页面同时争排名，最严重的是「" + heavy[0][0] + "」（" + heavy[0][1].length + " 个页面）。见 SEO 页。");
  return {
    sites,
    rangeDays,
    totals: { users7d: users7, users28d: users28, clicks7d: clicks7, clicks28d: clicks28, leads7d: leads7, orderAmount7d: 0 },
    deltas,
    trafficTrend,
    trafficSources,
    events,
    landingPages,
    keywords,
    seoPages,
    countries,
    sources,
    queryPages,
    indexCoverage,
    risers,
    fallers,
    cannibalized,
    alerts,
    dataState: hasData ? "connected" : "waiting_for_connection",
  };
}
