import "server-only";
import { randomUUID } from "node:crypto";
import db, { initializeDatabase } from "@/lib/db";
import { authMode } from "@/lib/auth";
import { dayStart, isValidTimeZone, windowStart } from "@/lib/dates";
import { matchesTarget, parseTargets } from "@/lib/target-market";
import { getContactLabel, isContactChannel } from "@/lib/channel-label";
import { assessTrafficQuality, describeSuspectDay } from "@/lib/traffic-quality";
import type { Alert, DailyTrend, DashboardSnapshot, EventBreakdown, QueryPagePair, RankMover, SeoBreakdown, Site, SiteCard, SiteSyncStatus, TrafficBreakdown } from "@/lib/types";

export type DateRangeDays = 7 | 28 | 90;
const validDays = new Set<number>([7, 28, 90]);
export function normalizeRangeDays(value: number | undefined): DateRangeDays {
  const days = value ?? 28;
  return validDays.has(days) ? days as DateRangeDays : 28;
}

/**
 * 空库时预置第一个站点 —— 单人版的「开箱即用」。
 *
 * 多租户下必须跳过：这里的域名是本机主人自己的站，种进每个新租户的空库等于
 * 让别人一登录就看到一个不属于他、也删不明白的站点。租户的第一个站由他自己加。
 */
function seedSite() {
  if (authMode() === "reacho") return;
  const row = db.prepare("SELECT COUNT(*) AS count FROM sites").get() as { count: number };
  if (row.count) return;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO sites (id,name,domain,currency,timezone,target_country,language,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run("eland-bag", "Eland Bag", "elandbag.com", "USD", "Asia/Shanghai", "United States", "en", 1, now, now);
}

function mapSite(row: Record<string, unknown>): Site {
  return { id: String(row.id), name: String(row.name), domain: String(row.domain), ga4PropertyId: row.ga4_property_id ? String(row.ga4_property_id) : null, gscSiteUrl: row.gsc_site_url ? String(row.gsc_site_url) : null, currency: String(row.currency), timezone: String(row.timezone), targetCountry: String(row.target_country), language: String(row.language), enabled: Boolean(row.enabled), responseSlaHours: Number(row.response_sla_hours ?? 24) };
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

/** 只有出现在 patch 里的字段才会被写入 —— 局部更新不该把没提到的字段清空。 */
const SITE_FIELDS: Record<string, string> = {
  name: "name", domain: "domain", ga4PropertyId: "ga4_property_id", gscSiteUrl: "gsc_site_url",
  currency: "currency", timezone: "timezone", targetCountry: "target_country", language: "language",
  enabled: "enabled", responseSlaHours: "response_sla_hours",
};

export function updateSite(id: string, patch: Record<string, unknown>): Site | null {
  initializeDatabase();
  const sets: string[] = [];
  const values: Array<string | number | null> = [];
  for (const [key, column] of Object.entries(SITE_FIELDS)) {
    if (!(key in patch)) continue;
    const raw = patch[key];
    if (key === "enabled") { sets.push(column + "=?"); values.push(raw ? 1 : 0); continue; }
    if (key === "responseSlaHours") {
      const hours = Number(raw);
      sets.push(column + "=?");
      values.push(Number.isFinite(hours) && hours > 0 ? Math.round(hours) : 24);
      continue;
    }
    const text = String(raw ?? "").trim();
    // 名称和域名是站点的身份，不允许被清空；其余字段可以清成 NULL。
    if (!text && (key === "name" || key === "domain")) continue;
    // 时区错了会让所有窗口静默回退到 UTC，指标看着正常其实全偏 —— 宁可拒绝保存。
    if (key === "timezone" && text && !isValidTimeZone(text)) throw new Error("Unknown timezone: " + text + ". Use an IANA name such as America/Los_Angeles.");
    sets.push(column + "=?");
    values.push(text || null);
  }
  if (!sets.length) return null;
  const result = db.prepare("UPDATE sites SET " + sets.join(",") + ",updated_at=? WHERE id=?").run(...values, new Date().toISOString(), id);
  if (!result.changes) return null;
  return mapSite(db.prepare("SELECT * FROM sites WHERE id=?").get(id) as Record<string, unknown>);
}

/**
 * 删除站点连同它的全部数据。这是不可逆的，所以要求调用方带上站点域名确认，
 * 避免误点一个按钮就把几个月的历史指标删掉。
 */
export function deleteSite(id: string, confirmDomain: string): { status: "deleted" | "not_found" | "mismatch"; message: string } {
  initializeDatabase();
  const site = db.prepare("SELECT id,domain,name FROM sites WHERE id=?").get(id) as { id: string; domain: string; name: string } | undefined;
  if (!site) return { status: "not_found", message: "Site not found." };
  if (confirmDomain.trim().toLowerCase() !== site.domain.toLowerCase()) {
    return { status: "mismatch", message: "Type the exact domain (" + site.domain + ") to confirm deletion." };
  }
  // 漏一张表就是留下孤儿行：单租户模式下 seedSite 用的是固定 id，删站之后重新种同一个
  // id，上一轮留下的数据会原样复活挂到新站点上。加新指标表时记得同步加进来。
  const tables = ["ga_daily_metrics", "ga_page_metrics", "ga_channel_metrics", "ga_event_metrics", "ga_country_metrics", "ga_source_metrics", "ga_device_metrics", "ga_outbound_clicks",
    "gsc_daily_metrics", "gsc_query_window_metrics", "gsc_page_window_metrics", "gsc_query_page_metrics",
    "url_inspections", "sitemap_status", "keyword_catalog", "keyword_trend_metrics", "leads", "orders", "data_import_runs", "sync_runs"];
  // lead_stage_events 挂在 leads 上，要先删它再删 leads，否则会留下孤儿行。
  db.prepare("DELETE FROM lead_stage_events WHERE lead_id IN (SELECT id FROM leads WHERE site_id=?)").run(id);
  for (const table of tables) {
    try { db.prepare("DELETE FROM " + table + " WHERE site_id=?").run(id); } catch { /* 该表可能还没建 */ }
  }
  db.prepare("DELETE FROM sites WHERE id=?").run(id);
  return { status: "deleted", message: site.name + " and all of its stored metrics were removed." };
}

function siteScope(sites: Site[]) {
  const ids = sites.map((site) => site.id);
  return { ids, marks: ids.map(() => "?").join(",") || "''" };
}

/**
 * 窗口边界按站点时区算，而不是服务器时区 —— 两者差一天时会漏掉一个真实的日子，
 * 又多算一个还没有数据的日子。多站点聚合时取第一个站点的时区：站点通常统一设置，
 * 真有差异时边界最多偏一天，且只影响窗口两端。
 */
function scopeTimeZone(sites: Site[]) {
  return sites[0]?.timezone ?? "UTC";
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
  const zone = scopeTimeZone(scopedSites);
  const startDate = (days: number) => windowStart(days, zone);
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
  const gaLeads7 = Number((db.prepare("SELECT COALESCE(SUM(users),0) AS value FROM ga_event_metrics WHERE event_name=? AND date>=? AND site_id IN (" + marks + ")").get("generate_lead", start7, ...ids) as { value: number }).value);
  // 真实询盘记录优先于 GA4 事件：leads 表里是有主体、有归因、可下钻的线索，
  // GA4 generate_lead 只是提交次数的近似。没有导入任何线索时才回退到 GA4，并在 UI 标明口径。
  const realLeads = (from: string, to?: string) => Number((db.prepare("SELECT COUNT(*) AS value FROM leads WHERE site_id IN (" + marks + ") AND created_at>=?" + (to ? " AND created_at<?" : "")).get(...ids, from, ...(to ? [to] : [])) as { value: number }).value);
  const hasLeadRecords = Number((db.prepare("SELECT COUNT(*) AS value FROM leads WHERE site_id IN (" + marks + ")").get(...ids) as { value: number }).value) > 0;
  const leadsSource: "leads" | "ga4" = hasLeadRecords ? "leads" : "ga4";
  const leads7 = hasLeadRecords ? realLeads(dayStart(start7)) : gaLeads7;

  // 上一等长周期：当期是 [start7, 今天]，上期就是 [start14, start7)。
  // 页面顶部一直写着「与上一等长周期对比」，这里把它真正算出来。
  const start14 = startDate(14);
  const start56 = startDate(56);
  const sumBetween = (table: string, column: string, from: string, to: string) => Number((db.prepare("SELECT COALESCE(SUM(" + column + "),0) AS value FROM " + table + " WHERE date>=? AND date<? AND site_id IN (" + marks + ")").get(from, to, ...ids) as { value: number }).value);
  const prevUsers7 = sumBetween("ga_daily_metrics", "users", start14, start7);
  const prevUsers28 = sumBetween("ga_daily_metrics", "users", start56, start28);
  const prevClicks7 = sumBetween("gsc_daily_metrics", "clicks", start14, start7);
  const prevClicks28 = sumBetween("gsc_daily_metrics", "clicks", start56, start28);
  const prevLeads7 = hasLeadRecords
    ? realLeads(dayStart(start14), dayStart(start7))
    : Number((db.prepare("SELECT COALESCE(SUM(users),0) AS value FROM ga_event_metrics WHERE event_name=? AND date>=? AND date<? AND site_id IN (" + marks + ")").get("generate_lead", start14, start7, ...ids) as { value: number }).value);
  // 订单金额只统计站点本币，其他币种在漏斗页按币种单列，不在这里凭空换算。
  const siteCurrency = scopedSites[0]?.currency ?? "USD";
  const orderAmount = (from: string, to?: string) => Number((db.prepare("SELECT COALESCE(SUM(amount),0) AS value FROM orders WHERE site_id IN (" + marks + ") AND currency=? AND ordered_at>=?" + (to ? " AND ordered_at<?" : "")).get(...ids, siteCurrency, from, ...(to ? [to] : [])) as { value: number }).value);
  const orderAmount7 = orderAmount(dayStart(start7));
  const prevOrderAmount7 = orderAmount(dayStart(start14), dayStart(start7));
  // 上期为 0 时百分比没有意义，返回 null 让 UI 显示「—」而不是 +∞ 或 +100%。
  const delta = (current: number, previous: number) => previous > 0 ? (current - previous) / previous : null;
  const deltas = { users7d: delta(users7, prevUsers7), users28d: delta(users28, prevUsers28), clicks7d: delta(clicks7, prevClicks7), clicks28d: delta(clicks28, prevClicks28), leads7d: delta(leads7, prevLeads7), orderAmount7d: delta(orderAmount7, prevOrderAmount7) };

  const gaTrend = (db.prepare("SELECT date,users FROM ga_daily_metrics WHERE date>=? AND site_id IN (" + marks + ") ORDER BY date").all(rangeStart, ...ids) as Array<{ date: string; users: number }>).map((row) => ({ date: String(row.date), users: Number(row.users) }));
  const gscTrend = (db.prepare("SELECT date,clicks FROM gsc_daily_metrics WHERE date>=? AND site_id IN (" + marks + ") ORDER BY date").all(rangeStart, ...ids) as Array<{ date: string; clicks: number }>).map((row) => ({ date: String(row.date), clicks: Number(row.clicks) }));

  // 机器人日判定要用比当前窗口更长的历史 —— 基线是「这一天之前 28 天」的中位数，
  // 只查窗口内的日子会让窗口头几天没有基线可算，7 天视图下就等于全都判不出来。
  const qualityStart = windowStart(rangeDays + 28, zone);
  const quality = assessTrafficQuality(
    (db.prepare("SELECT date,SUM(sessions) AS sessions,SUM(automated_sessions) AS automated FROM ga_daily_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY date ORDER BY date").all(qualityStart, ...ids) as Array<{ date: string; sessions: number; automated: number }>)
      .map((row) => ({ date: String(row.date), sessions: Number(row.sessions), automatedSessions: Number(row.automated) })),
  );
  const suspectDays = new Map(quality.filter((day) => day.suspect).map((day) => [day.date, day]));

  const trendMap = new Map<string, DailyTrend>();
  for (const row of gaTrend) trendMap.set(row.date, { date: row.date, users: row.users, clicks: 0, suspect: suspectDays.has(row.date) });
  for (const row of gscTrend) {
    const current = trendMap.get(row.date) ?? { date: row.date, users: 0, clicks: 0, suspect: suspectDays.has(row.date) };
    current.clicks = row.clicks;
    trendMap.set(row.date, current);
  }
  const trafficTrend = Array.from(trendMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const trafficSources = mapTraffic(db.prepare("SELECT channel AS label,SUM(users) AS users,SUM(sessions) AS sessions,0 AS pageViews FROM ga_channel_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY channel ORDER BY sessions DESC, channel ASC LIMIT 10").all(rangeStart, ...ids) as TrafficBreakdown[]);
  const landingPages = mapTraffic(db.prepare("SELECT page_path AS label,SUM(users) AS users,SUM(sessions) AS sessions,SUM(page_views) AS pageViews FROM ga_page_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY page_path ORDER BY pageViews DESC, page_path ASC LIMIT 10").all(rangeStart, ...ids) as TrafficBreakdown[]);
  const events = (db.prepare("SELECT event_name AS label,SUM(event_count) AS events,SUM(users) AS users FROM ga_event_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY event_name ORDER BY events DESC, event_name ASC LIMIT 12").all(rangeStart, ...ids) as EventBreakdown[]).map((row) => ({ label: String(row.label), events: Number(row.events), users: Number(row.users) }));

  const latestWindow = (table: string) => (db.prepare("SELECT MAX(snapshot_date) AS value FROM " + table + " WHERE window_days=? AND site_id IN (" + marks + ")").get(rangeDays, ...ids) as { value: string | null }).value;
  const querySnapshot = latestWindow("gsc_query_window_metrics");
  const pageSnapshot = latestWindow("gsc_page_window_metrics");
  const seoSelect = (label: string) => "SELECT " + label + " AS label,SUM(clicks) AS clicks,SUM(impressions) AS impressions,CASE WHEN SUM(impressions)>0 THEN CAST(SUM(clicks) AS REAL)/SUM(impressions) ELSE 0 END AS ctr,CASE WHEN SUM(impressions)>0 THEN SUM(average_position*impressions)/SUM(impressions) ELSE 0 END AS position ";
  const keywords = querySnapshot
    ? mapSeo(db.prepare(seoSelect("query") + "FROM gsc_query_window_metrics WHERE snapshot_date=? AND window_days=? AND site_id IN (" + marks + ") GROUP BY query ORDER BY clicks DESC,impressions DESC,query ASC LIMIT 10").all(querySnapshot, rangeDays, ...ids) as SeoBreakdown[])
    : [];
  const seoPages = pageSnapshot
    ? mapSeo(db.prepare(seoSelect("page_url") + "FROM gsc_page_window_metrics WHERE snapshot_date=? AND window_days=? AND site_id IN (" + marks + ") GROUP BY page_url ORDER BY clicks DESC,impressions DESC,page_url ASC LIMIT 10").all(pageSnapshot, rangeDays, ...ids) as SeoBreakdown[])
    : [];

  // 国家：标出是否命中站点配置的目标市场，用来判断流量质量而不只是流量大小。
  // 目标市场可以写国家，也可以写「北美」「欧洲」这类区域，多个用逗号分隔。
  // 区域靠 GA4 的 continent / subContinent 判断，不自己维护国家清单。
  const targets = Array.from(new Set(scopedSites.flatMap((site) => parseTargets(site.targetCountry))));
  const countries = (db.prepare("SELECT country AS label,MAX(continent) AS continent,SUM(users) AS users,SUM(sessions) AS sessions,SUM(conversions) AS conversions FROM ga_country_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY country ORDER BY users DESC, country ASC").all(rangeStart, ...ids) as Array<{ label: string; continent: string | null; users: number; sessions: number; conversions: number }>)
    .map((row) => ({ label: String(row.label), users: Number(row.users), sessions: Number(row.sessions), conversions: Number(row.conversions),
      isTarget: matchesTarget({ country: String(row.label), continent: row.continent }, targets) }));

  // 来源明细：渠道大类之下的一层，例如把 "AI Assistant" 拆成 chatgpt.com / perplexity.ai。
  const sources = (db.prepare("SELECT source,medium,SUM(users) AS users,SUM(sessions) AS sessions,SUM(conversions) AS conversions FROM ga_source_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY source,medium ORDER BY users DESC, source ASC, medium ASC LIMIT 15").all(rangeStart, ...ids) as Array<{ source: string; medium: string; users: number; sessions: number; conversions: number }>)
    .map((row) => ({ source: String(row.source), medium: String(row.medium), users: Number(row.users), sessions: Number(row.sessions), conversions: Number(row.conversions) }));

  // 设备：B2B 站点若移动端占比过高，通常说明流量结构与采购决策场景不匹配。
  const devices = (db.prepare("SELECT device AS label,SUM(users) AS users,SUM(sessions) AS sessions,SUM(conversions) AS conversions FROM ga_device_metrics WHERE date>=? AND site_id IN (" + marks + ") GROUP BY device ORDER BY users DESC, device ASC").all(rangeStart, ...ids) as Array<{ label: string; users: number; sessions: number; conversions: number }>)
    .map((row) => ({ label: String(row.label), users: Number(row.users), sessions: Number(row.sessions), conversions: Number(row.conversions) }));

  // 出站联系点击：WhatsApp / Messenger 这类跳出站点的联系方式，按渠道拆。
  const outboundClicks = (db.prepare("SELECT link_domain AS domain,channel,SUM(events) AS events,SUM(users) AS users FROM ga_outbound_clicks WHERE date>=? AND site_id IN (" + marks + ") GROUP BY link_domain,channel ORDER BY events DESC, link_domain ASC, channel ASC LIMIT 30").all(rangeStart, ...ids) as Array<{ domain: string; channel: string; events: number; users: number }>)
    .map((row) => ({ domain: String(row.domain), contact: getContactLabel(String(row.domain)), channel: String(row.channel), events: Number(row.events), users: Number(row.users), isContact: isContactChannel(String(row.domain)) }));

  const pairSnapshot = latestWindow("gsc_query_page_metrics");
  const pairRows = pairSnapshot
    ? (db.prepare("SELECT query,page_url AS pageUrl,SUM(clicks) AS clicks,SUM(impressions) AS impressions,CASE WHEN SUM(impressions)>0 THEN CAST(SUM(clicks) AS REAL)/SUM(impressions) ELSE 0 END AS ctr,CASE WHEN SUM(impressions)>0 THEN SUM(average_position*impressions)/SUM(impressions) ELSE 0 END AS position FROM gsc_query_page_metrics WHERE snapshot_date=? AND window_days=? AND site_id IN (" + marks + ") GROUP BY query,page_url ORDER BY impressions DESC, query ASC, page_url ASC").all(pairSnapshot, rangeDays, ...ids) as QueryPagePair[])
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
  const inspectionRows = db.prepare("SELECT url,coverage_state AS coverageState,verdict FROM url_inspections WHERE site_id IN (" + marks + ") ORDER BY url ASC").all(...ids) as Array<{ url: string; coverageState: string; verdict: string }>;
  const notIndexed = inspectionRows.filter((row) => row.verdict !== "PASS").map((row) => ({ url: String(row.url), coverageState: String(row.coverageState) }));
  const indexCoverage = { submitted, inspected: inspectionRows.length, indexed: inspectionRows.length - notIndexed.length, notIndexed: notIndexed.slice(0, 20) };

  // 排名变化：对比最近两个快照。position 变小 = 排名上升，所以 delta<0 是好事。
  const snapshotDates = (db.prepare("SELECT DISTINCT snapshot_date AS date FROM gsc_query_window_metrics WHERE window_days=? AND site_id IN (" + marks + ") ORDER BY snapshot_date DESC LIMIT 2").all(rangeDays, ...ids) as Array<{ date: string }>).map((row) => row.date);
  let risers: RankMover[] = [];
  let fallers: RankMover[] = [];
  if (snapshotDates.length === 2) {
    const movers = (db.prepare("SELECT c.query,SUM(c.impressions) AS impressions,SUM(c.clicks) AS clicks,SUM(c.average_position*c.impressions)/NULLIF(SUM(c.impressions),0) AS position,SUM(p.average_position*p.impressions)/NULLIF(SUM(p.impressions),0) AS previousPosition FROM gsc_query_window_metrics c JOIN gsc_query_window_metrics p ON p.site_id=c.site_id AND p.query=c.query AND p.window_days=c.window_days AND p.snapshot_date=? WHERE c.snapshot_date=? AND c.window_days=? AND c.site_id IN (" + marks + ") GROUP BY c.query HAVING SUM(c.impressions)>=3 AND SUM(p.impressions)>0 ORDER BY c.query ASC").all(snapshotDates[1], snapshotDates[0], rangeDays, ...ids) as RankMover[])
      .map((row) => ({ query: String(row.query), position: Number(row.position), previousPosition: Number(row.previousPosition), delta: Number(row.position) - Number(row.previousPosition), impressions: Number(row.impressions), clicks: Number(row.clicks) }))
      .filter((row) => Math.abs(row.delta) >= 1);
    risers = movers.filter((row) => row.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 10);
    fallers = movers.filter((row) => row.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 10);
  }

  // 每站点卡片：始终覆盖全部站点，不受当前选中站点影响 —— 总览就是用来横向比站的。
  // 用 GROUP BY site_id 一次查完，站点数增长时不会变成 N 次查询。
  const bySite = (table: string, column: string, from: string, to?: string, where = "") => {
    const clause = to ? "date>=? AND date<?" : "date>=?";
    const rows = db.prepare("SELECT site_id AS siteId,COALESCE(SUM(" + column + "),0) AS value FROM " + table + " WHERE " + clause + where + " GROUP BY site_id").all(...(to ? [from, to] : [from])) as Array<{ siteId: string; value: number }>;
    return new Map(rows.map((row) => [String(row.siteId), Number(row.value)]));
  };
  const cardUsers7 = bySite("ga_daily_metrics", "users", start7);
  const cardUsers28 = bySite("ga_daily_metrics", "users", start28);
  const cardPrevUsers7 = bySite("ga_daily_metrics", "users", start14, start7);
  const cardClicks7 = bySite("gsc_daily_metrics", "clicks", start7);
  const cardClicks28 = bySite("gsc_daily_metrics", "clicks", start28);
  const cardPrevClicks7 = bySite("gsc_daily_metrics", "clicks", start14, start7);
  const cardLeads7 = new Map((db.prepare("SELECT site_id AS siteId,COALESCE(SUM(users),0) AS value FROM ga_event_metrics WHERE event_name=? AND date>=? GROUP BY site_id").all("generate_lead", start7) as Array<{ siteId: string; value: number }>).map((row) => [String(row.siteId), Number(row.value)]));
  const siteCards: SiteCard[] = sites.map((site) => ({
    siteId: site.id,
    name: site.name,
    domain: site.domain,
    configured: Boolean(site.ga4PropertyId && site.gscSiteUrl),
    users7d: cardUsers7.get(site.id) ?? 0,
    users28d: cardUsers28.get(site.id) ?? 0,
    clicks7d: cardClicks7.get(site.id) ?? 0,
    clicks28d: cardClicks28.get(site.id) ?? 0,
    leads7d: cardLeads7.get(site.id) ?? 0,
    usersDelta7d: delta(cardUsers7.get(site.id) ?? 0, cardPrevUsers7.get(site.id) ?? 0),
    clicksDelta7d: delta(cardClicks7.get(site.id) ?? 0, cardPrevClicks7.get(site.id) ?? 0),
  }));

  // 每个站点每个数据源的最近一次同步，用于站点管理页显示连接状态与失败原因。
  const syncStatus = (db.prepare("SELECT site_id AS siteId,source,status,started_at AS startedAt,finished_at AS finishedAt,records_synced AS recordsSynced,error_message AS errorMessage FROM sync_runs r WHERE started_at=(SELECT MAX(started_at) FROM sync_runs WHERE site_id=r.site_id AND source=r.source) ORDER BY (SELECT domain FROM sites WHERE id=r.site_id) ASC, r.source ASC").all() as Array<Record<string, unknown>>)
    .map((row) => ({ siteId: String(row.siteId), source: String(row.source) as SiteSyncStatus["source"], status: String(row.status), startedAt: String(row.startedAt), finishedAt: row.finishedAt ? String(row.finishedAt) : null, recordsSynced: Number(row.recordsSynced ?? 0), errorMessage: row.errorMessage ? String(row.errorMessage) : null }));

  const hasData = users28 > 0 || clicks28 > 0;
  const configured = scopedSites.some((site) => site.ga4PropertyId && site.gscSiteUrl);

  // 告警在读取时实时算，不落 alerts 表：数据一变就跟着变，也不用处理去重和过期。
  // 跨站聚合的告警不能挂在某一个站点名下 —— 那会把「全站合计」误读成某个站点的问题。
  const scopeName = scopedSites.length === 1 ? scopedSites[0].name : "全部站点";
  const alerts: Alert[] = [];
  const now = new Date().toISOString();
  const add = (id: string, severity: Alert["severity"], message: string, siteName = scopeName) => alerts.push({ id, siteName, severity, message, createdAt: now });

  if (!configured && !hasData) add("connection", "info", "GA4 and Search Console are not connected. All metrics are zero, not real performance.");

  // 最近一次同步失败
  const failed = db.prepare("SELECT si.name AS site,r.source,r.error_message AS error FROM sync_runs r JOIN sites si ON si.id=r.site_id WHERE r.site_id IN (" + marks + ") AND r.status='failed' AND r.started_at=(SELECT MAX(started_at) FROM sync_runs WHERE site_id=r.site_id AND source=r.source) ORDER BY si.name ASC, r.source ASC").all(...ids) as Array<{ site: string; source: string; error: string | null }>;
  const sourceName = (source: string) => source === "ga4" ? "GA4" : source === "gsc" ? "Search Console" : "索引检查";
  for (const row of failed) add("sync-" + row.site + "-" + row.source, "error", sourceName(row.source) + " 最近一次同步失败：" + (row.error ?? "未知错误").slice(0, 120), row.site);

  // 疑似机器人流量。放在流量下滑之前报 —— 它会同时解释「涨」和一周后的「跌」。
  const recentSuspect = quality.filter((day) => day.suspect && day.date >= rangeStart);
  for (const day of recentSuspect) add("bot-traffic-" + day.date, "warning", describeSuspectDay(day, "zh"));

  // 流量周环比大幅下滑。
  // 机器人日一周后会滑进对比期，把基数抬高，于是「回落到正常」会被报成「下滑 80%」。
  // 不因此关掉告警（真下滑也可能同时发生），但要把原因摆在同一句话里。
  const suspectInPrev7 = quality.some((day) => day.suspect && day.date >= start14 && day.date < start7);
  if (prevUsers7 >= 10 && users7 < prevUsers7 * 0.7) {
    add("traffic-drop", "warning", "近 7 天用户 " + users7 + "，较上一周期 " + prevUsers7 + " 下滑 " + Math.round((1 - users7 / prevUsers7) * 100) + "%。"
      + (suspectInPrev7 ? "注意：上一周期含疑似机器人流量日，基数被抬高，这个跌幅多半不是真的。" : ""));
  }

  // 自然搜索点击下滑 —— 与用户数下滑分开报，因为处理动作完全不同
  if (prevClicks7 >= 10 && clicks7 < prevClicks7 * 0.75) add("clicks-drop", "warning", "近 7 天自然搜索点击 " + clicks7 + "，较上一周期 " + prevClicks7 + " 下滑 " + Math.round((1 - clicks7 / prevClicks7) * 100) + "%。");

  // 展现下滑 —— 展现掉说明是被搜索看到的机会变少（收录/排名/需求），不是 CTR 问题
  const impressions7 = Number(sum("gsc_daily_metrics", "impressions", start7).value);
  const prevImpressions7 = sumBetween("gsc_daily_metrics", "impressions", start14, start7);
  if (prevImpressions7 >= 100 && impressions7 < prevImpressions7 * 0.75) add("impressions-drop", "warning", "近 7 天展现 " + impressions7 + "，较上一周期 " + prevImpressions7 + " 下滑 " + Math.round((1 - impressions7 / prevImpressions7) * 100) + "%。展现下滑通常先于点击下滑。");

  // 平均排名下降 ≥5 位。按展现加权，避免长尾词把均值带偏。
  const weightedPosition = (from: string, to?: string) => {
    const clause = to ? "date>=? AND date<?" : "date>=?";
    const row = db.prepare("SELECT CASE WHEN SUM(impressions)>0 THEN SUM(average_position*impressions)/SUM(impressions) ELSE 0 END AS value FROM gsc_daily_metrics WHERE " + clause + " AND site_id IN (" + marks + ")").get(...(to ? [from, to] : [from]), ...ids) as { value: number };
    return Number(row.value);
  };
  const position7 = weightedPosition(start7);
  const prevPosition7 = weightedPosition(start14, start7);
  if (prevPosition7 > 0 && position7 - prevPosition7 >= 5) add("position-drop", "warning", "近 7 天平均排名从 " + prevPosition7.toFixed(1) + " 位降到 " + position7.toFixed(1) + " 位，下降 " + (position7 - prevPosition7).toFixed(1) + " 位。");

  // 连续 24 小时无 GA4 数据 —— 埋点掉了或属性配置出错，比任何指标下滑都优先处理
  if (configured) {
    const latestGaDate = (db.prepare("SELECT MAX(date) AS value FROM ga_daily_metrics WHERE site_id IN (" + marks + ")").get(...ids) as { value: string | null }).value;
    const yesterday = startDate(2);
    if (!latestGaDate || latestGaDate < yesterday) add("ga-stale", "error", latestGaDate ? "GA4 最近一条数据停留在 " + latestGaDate + "，已超过 24 小时没有新数据。请检查埋点与属性配置。" : "GA4 尚无任何数据。请确认 Property ID 与服务账号权限。");
  }

  // 首次响应超时 —— B2B 里响应速度直接决定赢单率，比任何流量指标都该先看
  const slaBreaches = db.prepare("SELECT si.name AS site,si.response_sla_hours AS sla,COUNT(*) AS overdue,MAX((julianday('now')-julianday(l.created_at))*24) AS worst FROM leads l JOIN sites si ON si.id=l.site_id WHERE l.site_id IN (" + marks + ") AND l.first_response_at IS NULL AND l.responded=0 AND (julianday('now')-julianday(l.created_at))*24 > si.response_sla_hours GROUP BY si.id ORDER BY si.name ASC").all(...ids) as Array<{ site: string; sla: number; overdue: number; worst: number }>;
  for (const row of slaBreaches) {
    add("sla-" + row.site, "error", "有 " + row.overdue + " 条询盘超过 " + row.sla + " 小时仍未首次响应，最久的已等待 " + Math.round(Number(row.worst)) + " 小时。", row.site);
  }

  // 询盘断流
  if (prevLeads7 > 0 && leads7 === 0) add("leads-zero", "warning", "近 7 天没有任何询盘，上一周期有 " + prevLeads7 + " 个。");

  // 目标市场占比过低 —— 流量不小但没打到目标客户，比总量下滑更值得先看
  // ⚠️ 这里必须用**全量** countries，不能用展示用的前 12 名。
  //
  // 原来 countries 查询自带 LIMIT 12，占比的分子分母都从那 12 行算 —— 长尾国家整个
  // 不在分母里。实测（2026-08-30，28 天窗口）：elandbag 有 53 个国家，513 个用户里有
  // 140 个不在前 12 名内，占比因此从 32.0% 被算成 27.9%；elandmake 是 48.6% 被算成
  // 49.8%，而阈值就是 50%。方向不单向 —— 取决于长尾比头部更偏目标还是更不偏。
  const targetUsers = countries.filter((row) => row.isTarget).reduce((total, row) => total + row.users, 0);
  const allUsers = countries.reduce((total, row) => total + row.users, 0);
  if (targets.length > 0 && allUsers >= 30 && targetUsers / allUsers < 0.5) {
    add("off-target", "warning", "目标市场（" + targets.join("、") + "）只占 " + Math.round((targetUsers / allUsers) * 100) + "% 的用户，其余流量来自非目标地区。");
  }

  // 同类相食：同一个词 3 个以上页面在争，权重被分散
  // 抽查里未收录占比过高 —— 未收录的页面永远不会带来自然流量
  // ⚠️ 分子用 inspected - indexed，**不能**用 notIndexed.length：后者是给页面展示的，
  // 已经被 slice(0,20) 截断过。抽查 100 页有 60 页未收录时 notIndexed.length 恒为 20，
  // 比例算成 20%，低于 0.3 阈值 —— 该报的告警不报。indexed 用的是截断前的数，
  // 所以 inspected - indexed 才是真正的未收录数。
  const notIndexedTotal = indexCoverage.inspected - indexCoverage.indexed;
  if (indexCoverage.inspected >= 10 && notIndexedTotal / indexCoverage.inspected > 0.3) {
    add("index-coverage", "warning", "已抽查的 " + indexCoverage.inspected + " 个页面里有 " + notIndexedTotal + " 个未被收录（" + Math.round(notIndexedTotal / indexCoverage.inspected * 100) + "%）。见 SEO 页。");
  }

  const heavy = Array.from(perQuery.entries()).filter(([, rows]) => rows.length >= 3).sort((a, b) => b[1].length - a[1].length);
  if (heavy.length) add("cannibalization", "warning", "有 " + heavy.length + " 个搜索词被多个页面同时争排名，最严重的是「" + heavy[0][0] + "」（" + heavy[0][1].length + " 个页面）。见 SEO 页。");
  return {
    sites,
    rangeDays,
    totals: { users7d: users7, users28d: users28, clicks7d: clicks7, clicks28d: clicks28, leads7d: leads7, orderAmount7d: orderAmount7 },
    leadsSource,
    currency: siteCurrency,
    deltas,
    trafficTrend,
    trafficSources,
    events,
    landingPages,
    keywords,
    seoPages,
    // 展示只给前 12；上面的 off-target 告警用的是**全量** countries。
    countries: countries.slice(0, 12),
    sources,
    devices,
    outboundClicks,
    siteCards,
    syncStatus,
    queryPages,
    indexCoverage,
    risers,
    fallers,
    cannibalized,
    alerts,
    dataState: hasData ? "connected" : "waiting_for_connection",
  };
}
