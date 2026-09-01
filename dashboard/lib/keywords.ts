import "server-only";

import { randomUUID } from "node:crypto";
import db, { initializeDatabase } from "@/lib/db";
import { dayStart, windowStart } from "@/lib/dates";
import type { KeywordOpportunity, KeywordRow, KeywordSnapshot, PageOpportunity } from "@/lib/types";

/** B2B 意图分类。只是初值，人工改过（manual_status=1）之后不再被自动覆盖。 */
const INTENT_RULES: Array<{ intent: string; pattern: RegExp }> = [
  { intent: "oem", pattern: /\b(oem|odm|manufacturer|factory|supplier|wholesale|custom|private label|bulk|moq)\b/i },
  { intent: "product", pattern: /\b(buy|price|cost|quote|for sale|purchase|order)\b/i },
  { intent: "solution", pattern: /\b(how|what|why|best|top|vs|versus|guide|ideas|tips|difference)\b/i },
];

function classifyIntent(keyword: string, brandTerms: string[]): string {
  const lower = keyword.toLowerCase();
  // 去掉空格再比：域名是 elandbag.com，用户搜的是 "eland bag"，不归一化就认不出品牌词。
  const squashed = lower.replace(/[^a-z0-9]/g, "");
  // 双向匹配：域名 elandbag 要认出 "eland bag"（更长），也要认出 "eland"（更短）。
  if (brandTerms.some((term) => term.length > 2 && (squashed.includes(term) || (squashed.length >= 4 && term.startsWith(squashed))))) return "brand";
  for (const rule of INTENT_RULES) if (rule.pattern.test(keyword)) return rule.intent;
  return "product";
}

/**
 * 内容状态由实际排名推导：
 * covered = 已有页面排进前 10；weak = 排在 10–30 之间，有基础但不够；
 * missing = 排到 30 开外或根本没有页面在排 —— 30 名之后的展现几乎为零，
 * 把它算作「有覆盖」会让「有需求但没页面」这类机会规则永远不触发。
 * 人工改过的行不会被覆盖 —— 人比规则更清楚一个页面算不算「已覆盖」。
 */
function deriveStatus(position: number | null): "covered" | "weak" | "missing" {
  if (position === null) return "missing";
  if (position <= 10) return "covered";
  if (position <= 30) return "weak";
  return "missing";
}

const latestSnapshot = (siteId: string, table: string, windowDays: number) =>
  (db.prepare("SELECT MAX(snapshot_date) AS value FROM " + table + " WHERE site_id=? AND window_days=?").get(siteId, windowDays) as { value: string | null }).value;

/**
 * 汇总关键词库：GSC 已有词 + 询盘里出现的需求词 + 已导入的 Planner 词 + 人工维护词。
 * 每个词记录它出现在哪些来源里，来源不同权重不同 —— 询盘里出现过的词最值钱。
 */
export function rebuildCatalog(siteId: string, windowDays = 90) {
  initializeDatabase();
  const site = db.prepare("SELECT id,domain,target_country,timezone FROM sites WHERE id=?").get(siteId) as { id: string; domain: string; target_country: string; timezone: string } | undefined;
  if (!site) return { added: 0, updated: 0 };
  const brandTerms = site.domain.replace(/\.[a-z.]+$/i, "").split(/[-.]/).filter(Boolean).map((part) => part.toLowerCase());

  const snapshot = latestSnapshot(siteId, "gsc_query_window_metrics", windowDays);
  const gscTerms = snapshot
    ? (db.prepare("SELECT query FROM gsc_query_window_metrics WHERE site_id=? AND snapshot_date=? AND window_days=?").all(siteId, snapshot, windowDays) as Array<{ query: string }>).map((row) => String(row.query))
    : [];
  const leadTerms = (db.prepare("SELECT DISTINCT keyword FROM leads WHERE site_id=? AND keyword IS NOT NULL AND TRIM(keyword)<>''").all(siteId) as Array<{ keyword: string }>).map((row) => String(row.keyword));
  // 按各自的来源标注：Planner 提供搜索量，Trends 提供相对热度，两者不是一回事。
  const importedTerms = db.prepare("SELECT DISTINCT keyword,source FROM keyword_trend_metrics WHERE site_id=?").all(siteId) as Array<{ keyword: string; source: string }>;

  const sourceMap = new Map<string, Set<string>>();
  const record = (term: string, source: string) => {
    const key = term.trim().toLowerCase();
    if (!key) return;
    if (!sourceMap.has(key)) sourceMap.set(key, new Set());
    sourceMap.get(key)!.add(source);
  };
  gscTerms.forEach((term) => record(term, "gsc"));
  leadTerms.forEach((term) => record(term, "lead"));
  importedTerms.forEach((row) => record(String(row.keyword), String(row.source)));

  // 承接页面与排名：同一个词可能有多个页面在排，取点击最多的那个作为「当前落地页」。
  const pairSnapshot = latestSnapshot(siteId, "gsc_query_page_metrics", windowDays);
  const best = new Map<string, { page: string; position: number }>();
  if (pairSnapshot) {
    for (const row of db.prepare("SELECT query,page_url AS page,clicks,average_position AS position FROM gsc_query_page_metrics WHERE site_id=? AND snapshot_date=? AND window_days=? ORDER BY clicks DESC,impressions DESC,page_url ASC").all(siteId, pairSnapshot, windowDays) as Array<{ query: string; page: string; position: number }>) {
      const key = String(row.query).toLowerCase();
      if (!best.has(key)) best.set(key, { page: String(row.page), position: Number(row.position) });
    }
  }

  const now = new Date().toISOString();
  const existing = new Map((db.prepare("SELECT keyword,manual_status FROM keyword_catalog WHERE site_id=?").all(siteId) as Array<{ keyword: string; manual_status: number }>).map((row) => [String(row.keyword), Number(row.manual_status)]));
  const insert = db.prepare("INSERT INTO keyword_catalog (id,site_id,keyword,sources,intent,target_country,target_page,product_line,content_status,manual_status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,NULL,?,?)");
  const refresh = db.prepare("UPDATE keyword_catalog SET sources=?,updated_at=? WHERE site_id=? AND keyword=?");
  const refreshAuto = db.prepare("UPDATE keyword_catalog SET sources=?,intent=?,target_page=?,content_status=?,updated_at=? WHERE site_id=? AND keyword=? AND manual_status=0");
  let added = 0;
  let updated = 0;

  for (const [keyword, sources] of sourceMap) {
    const list = JSON.stringify(Array.from(sources).sort());
    const match = best.get(keyword) ?? null;
    const status = deriveStatus(match ? match.position : null);
    if (!existing.has(keyword)) {
      insert.run(randomUUID(), siteId, keyword, list, classifyIntent(keyword, brandTerms), site.target_country || null, match?.page ?? null, null, status, now, now);
      added += 1;
      continue;
    }
    if (existing.get(keyword)) refresh.run(list, now, siteId, keyword);
    else refreshAuto.run(list, classifyIntent(keyword, brandTerms), match?.page ?? null, status, now, siteId, keyword);
    updated += 1;
  }
  return { added, updated };
}

export function updateKeyword(siteId: string, keyword: string, patch: Record<string, string | null>) {
  initializeDatabase();
  const fields: Record<string, string> = { intent: "intent", targetCountry: "target_country", targetPage: "target_page", productLine: "product_line", contentStatus: "content_status", notes: "notes" };
  const sets: string[] = [];
  const values: Array<string | null> = [];
  for (const [key, column] of Object.entries(fields)) {
    if (!(key in patch)) continue;
    sets.push(column + "=?");
    values.push(patch[key]);
  }
  if (!sets.length) return false;
  // 人工一旦编辑过就锁住，后续 rebuildCatalog 不再自动覆盖这一行。
  const result = db.prepare("UPDATE keyword_catalog SET " + sets.join(",") + ",manual_status=1,updated_at=? WHERE site_id=? AND keyword=?").run(...values, new Date().toISOString(), siteId, keyword.toLowerCase());
  return Boolean(result.changes);
}

export function getKeywordSnapshot(siteId: string, days: number): KeywordSnapshot {
  initializeDatabase();
  const windowDays = [7, 28, 90].includes(days) ? days : 28;
  const snapshot = latestSnapshot(siteId, "gsc_query_window_metrics", windowDays);
  const metrics = new Map((snapshot
    ? db.prepare("SELECT query,clicks,impressions,ctr,average_position AS position FROM gsc_query_window_metrics WHERE site_id=? AND snapshot_date=? AND window_days=?").all(siteId, snapshot, windowDays) as Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>
    : []).map((row) => [String(row.query).toLowerCase(), { clicks: Number(row.clicks), impressions: Number(row.impressions), ctr: Number(row.ctr), position: Number(row.position) }]));

  // Planner（搜索量/竞争度/CPC）与 Trends（相对热度）分开取，两者不混算 —— 见 PRD §14。
  const planner = new Map((db.prepare("SELECT keyword,monthly_searches AS monthlySearches,competition,cpc_low AS cpcLow,cpc_high AS cpcHigh FROM keyword_trend_metrics WHERE site_id=? AND source='planner' AND period=(SELECT MAX(period) FROM keyword_trend_metrics WHERE site_id=? AND source='planner')").all(siteId, siteId) as Array<Record<string, unknown>>)
    .map((row) => [String(row.keyword).toLowerCase(), { monthlySearches: row.monthlySearches === null ? null : Number(row.monthlySearches), competition: row.competition ? String(row.competition) : null, cpcLow: row.cpcLow === null ? null : Number(row.cpcLow), cpcHigh: row.cpcHigh === null ? null : Number(row.cpcHigh) }]));

  const trendRows = db.prepare("SELECT keyword,period,interest,data_state AS dataState FROM keyword_trend_metrics WHERE site_id=? AND source='trends' ORDER BY keyword,period,country").all(siteId) as Array<{ keyword: string; period: string; interest: number; dataState: string }>;
  const trendSeries = new Map<string, Array<{ period: string; interest: number; state: string }>>();
  for (const row of trendRows) {
    const key = String(row.keyword).toLowerCase();
    if (!trendSeries.has(key)) trendSeries.set(key, []);
    trendSeries.get(key)!.push({ period: String(row.period), interest: Number(row.interest), state: String(row.dataState) });
  }

  const leadCounts = new Map((db.prepare("SELECT LOWER(TRIM(keyword)) AS keyword,COUNT(*) AS leads,SUM(CASE WHEN qualified=1 THEN 1 ELSE 0 END) AS qualified,SUM(CASE WHEN stage='ordered' THEN 1 ELSE 0 END) AS orders FROM leads WHERE site_id=? AND keyword IS NOT NULL AND TRIM(keyword)<>'' GROUP BY LOWER(TRIM(keyword))").all(siteId) as Array<Record<string, unknown>>)
    .map((row) => [String(row.keyword), { leads: Number(row.leads), qualified: Number(row.qualified), orders: Number(row.orders) }]));

  const rows: KeywordRow[] = (db.prepare("SELECT keyword,sources,intent,target_country AS targetCountry,target_page AS targetPage,product_line AS productLine,content_status AS contentStatus,manual_status AS manualStatus,notes FROM keyword_catalog WHERE site_id=? ORDER BY keyword").all(siteId) as Array<Record<string, unknown>>)
    .map((row) => {
      const keyword = String(row.keyword);
      const metric = metrics.get(keyword);
      const plan = planner.get(keyword);
      const series = trendSeries.get(keyword) ?? [];
      const counts = leadCounts.get(keyword) ?? { leads: 0, qualified: 0, orders: 0 };
      return {
        keyword,
        sources: JSON.parse(String(row.sources ?? "[]")) as string[],
        intent: row.intent ? String(row.intent) : null,
        targetCountry: row.targetCountry ? String(row.targetCountry) : null,
        targetPage: row.targetPage ? String(row.targetPage) : null,
        productLine: row.productLine ? String(row.productLine) : null,
        contentStatus: (row.contentStatus ? String(row.contentStatus) : "missing") as KeywordRow["contentStatus"],
        manualStatus: Boolean(row.manualStatus),
        notes: row.notes ? String(row.notes) : null,
        clicks: metric?.clicks ?? 0,
        impressions: metric?.impressions ?? 0,
        ctr: metric?.ctr ?? 0,
        position: metric ? metric.position : null,
        monthlySearches: plan?.monthlySearches ?? null,
        competition: plan?.competition ?? null,
        cpcLow: plan?.cpcLow ?? null,
        cpcHigh: plan?.cpcHigh ?? null,
        interest: series.length ? series[series.length - 1].interest : null,
        trendState: series.length ? (series[series.length - 1].state as "manual" | "api") : null,
        leads: counts.leads,
        qualified: counts.qualified,
        orders: counts.orders,
      };
    })
    .sort((a, b) => b.impressions - a.impressions || b.leads - a.leads);

  // 趋势是否连续 2 个周期上升 —— PRD 的「增长趋势且无目标页」规则要用
  const rising = (keyword: string) => {
    const series = trendSeries.get(keyword) ?? [];
    if (series.length < 3) return false;
    const [a, b, c] = series.slice(-3);
    return c.interest > b.interest && b.interest > a.interest;
  };

  const opportunities: KeywordOpportunity[] = [];
  for (const row of rows) {
    const evidence = (...items: Array<[string, string]>) => items.map(([label, value]) => ({ label, value }));

    // 高展现低 CTR：已经被搜索看到了，但标题/摘要没能把人带进来 —— 改页面比拼排名便宜得多
    if (row.impressions >= 50 && row.ctr < 0.01 && row.position !== null && row.position <= 20) {
      opportunities.push({ keyword: row.keyword, rule: "high-impressions-low-ctr", ruleLabel: "高展现低 CTR", priority: 1,
        action: "改写 " + (row.targetPage ? "承接页" : "对应页面") + "的 title 与 meta description，让它正面回答这个词。",
        evidence: evidence(["展现", String(row.impressions)], ["CTR", Math.round(row.ctr * 1000) / 10 + "%"], ["排名", row.position.toFixed(1)]) });
    }

    // 排名 4-20：离第一屏最近的一批，投入产出比最高
    if (row.position !== null && row.position > 3 && row.position <= 20 && row.impressions >= 20) {
      opportunities.push({ keyword: row.keyword, rule: "position-4-20", ruleLabel: "排名 4–20", priority: 2,
        action: "补充这个词的内容深度与内链，把承接页从第二三屏推进前 3。",
        evidence: evidence(["排名", row.position.toFixed(1)], ["展现", String(row.impressions)], ["点击", String(row.clicks)]) });
    }

    // 已经带来有效询盘却没有对应页面 —— 需求被验证过了，但站上没东西接
    if (row.qualified > 0 && row.contentStatus === "missing") {
      opportunities.push({ keyword: row.keyword, rule: "lead-without-page", ruleLabel: "有有效询盘但无 SEO 页", priority: 0,
        action: "为这个词建产品页或方案页 —— 它已经被真实询盘验证过，却没有任何页面在排名。",
        evidence: evidence(["有效询盘", String(row.qualified)], ["订单", String(row.orders)], ["当前排名", "无"]) });
    }

    // 趋势连续增长，但站上没页面或排名在 20 开外
    if (rising(row.keyword) && (row.contentStatus === "missing" || (row.position ?? 99) > 20)) {
      opportunities.push({ keyword: row.keyword, rule: "growing-no-page", ruleLabel: "趋势增长但无目标页", priority: 1,
        action: "趋势连续两个周期上升，尽早建页面占位，等热度到顶再做就晚了。",
        evidence: evidence(["最新热度", String(row.interest ?? "—")], ["当前排名", row.position === null ? "无" : row.position.toFixed(1)], ["数据来源", row.trendState === "manual" ? "手动导入 Trends CSV" : "Trends API"]) });
    }

    // Planner 有量但站上没页面
    if ((row.monthlySearches ?? 0) >= 100 && row.contentStatus === "missing") {
      opportunities.push({ keyword: row.keyword, rule: "volume-no-page", ruleLabel: "有搜索量但无目标页", priority: 2,
        action: "月搜索量可观却没有承接页，先补一个目标页再谈排名。",
        evidence: evidence(["月搜索量", String(row.monthlySearches)], ["竞争度", row.competition ?? "—"], ["CPC", row.cpcLow === null ? "—" : row.cpcLow + "–" + (row.cpcHigh ?? row.cpcLow)]) });
    }
  }
  opportunities.sort((a, b) => a.priority - b.priority || b.evidence.length - a.evidence.length);

  // 产品页浏览高但询盘低：这是页面级规则，不挂在关键词上。
  // 窗口按站点时区切，理由见 lib/dates.ts
  const zone = (db.prepare("SELECT timezone FROM sites WHERE id=?").get(siteId) as { timezone: string } | undefined)?.timezone ?? "UTC";
  const from = windowStart(windowDays, zone);
  // ORDER BY 补 page_path ASC：只按 views DESC 排时并列页面谁进前 20 由引擎定。
  // 实测 elandbag 90 天窗口里 /factory.html 与 /blog.html 都是 58 次浏览、
  // 另有两页并列 14 次正好卡在第 20/21 位 —— 不是顺序变，是**取到哪几页**都会变。
  const pageViews = db.prepare("SELECT page_path AS path,SUM(page_views) AS views FROM ga_page_metrics WHERE site_id=? AND date>=? GROUP BY page_path ORDER BY views DESC,page_path ASC LIMIT 20").all(siteId, from) as Array<{ path: string; views: number }>;
  const leadsByPage = new Map((db.prepare("SELECT landing_page AS page,COUNT(*) AS leads FROM leads WHERE site_id=? AND created_at>=? GROUP BY landing_page ORDER BY landing_page ASC").all(siteId, dayStart(from)) as Array<{ page: string | null; leads: number }>)
    .filter((row) => row.page).map((row) => [String(row.page).replace(/^https?:\/\/[^/]+/, ""), Number(row.leads)]));
  const pageOpportunities: PageOpportunity[] = pageViews
    .filter((row) => Number(row.views) >= 30 && (leadsByPage.get(String(row.path)) ?? 0) === 0)
    .slice(0, 10)
    .map((row) => ({ pageUrl: String(row.path), pageViews: Number(row.views), leads: leadsByPage.get(String(row.path)) ?? 0,
      ruleLabel: "浏览高但零询盘", action: "页面有流量却没带来任何询盘，检查询盘表单位置、报价入口与页面是否回答了采购问题。" }));

  const counts = { total: rows.length, covered: 0, weak: 0, missing: 0 };
  for (const row of rows) counts[row.contentStatus] += 1;
  return {
    days: windowDays, rows, opportunities: opportunities.slice(0, 40), pageOpportunities, counts,
    hasPlanner: planner.size > 0,
    hasTrends: trendSeries.size > 0,
  };
}
