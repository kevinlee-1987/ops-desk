import "server-only";

import { randomUUID } from "node:crypto";
import db, { initializeDatabase } from "@/lib/db";
import { normalizeRangeDays, type DateRangeDays } from "@/lib/dashboard-data";
import { comparisonWindows } from "@/lib/dates";
import { AI_KEY_PURPOSE, openCredential, sealCredential } from "@/lib/secrets";
import { AUTOMATED_PROXY_NOTE, assessTrafficQuality, describeSuspectDay } from "@/lib/traffic-quality";
import type { AiAnalysis, AiProvider } from "@/lib/types";

type ProviderRow = { id: string; name: string; protocol: "responses" | "chat_completions" | "deepseek" | "gemini"; endpoint: string; api_key: string; model: string; enabled: number };

/**
 * 模型 API key 落库前密封。
 *
 * 多租户下这一列装的是**别人的**凭证,不该跟单人版一样明文躺在 sqlite 文件里 ——
 * Reacho token 早就密封了,这里补齐。接口从来只回 `hasApiKey`、不回原值,所以这
 * 纯粹是 at-rest 的事。已经落库的明文由 lib/db.ts 的 sealExistingAiKeys 就地回填。
 */
const sealApiKey = (raw: string) => sealCredential(raw, AI_KEY_PURPOSE);
const openApiKey = (stored: string) => openCredential(stored, AI_KEY_PURPOSE);

function mapProvider(row: ProviderRow): AiProvider {
  return { id: row.id, name: row.name, protocol: row.protocol, endpoint: row.endpoint, model: row.model, enabled: Boolean(row.enabled), hasApiKey: Boolean(row.api_key) };
}

/** 取行时就把 key 解出来，调用方拿到的 `api_key` 始终是可以直接用的明文。 */
function getProviderRow(id: string) {
  initializeDatabase();
  const row = db.prepare("SELECT id,name,protocol,endpoint,api_key,model,enabled FROM ai_providers WHERE id=? AND enabled=1").get(id) as ProviderRow | undefined;
  if (row) row.api_key = openApiKey(row.api_key);
  return row;
}

export function getAiProviders(): AiProvider[] {
  initializeDatabase();
  return (db.prepare("SELECT id,name,protocol,endpoint,api_key,model,enabled FROM ai_providers ORDER BY created_at ASC").all() as ProviderRow[]).map(mapProvider);
}

export function addAiProvider(input: { name: string; protocol: "responses" | "chat_completions" | "deepseek" | "gemini"; endpoint: string; apiKey: string; model: string }) {
  initializeDatabase();
  const id = randomUUID();
  const now = new Date().toISOString();
  const endpoint = input.endpoint.replace(/\/$/, "");
  db.prepare("INSERT INTO ai_providers (id,name,protocol,endpoint,api_key,model,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").run(id, input.name, input.protocol, endpoint, sealApiKey(input.apiKey), input.model, 1, now, now);
  return mapProvider({ id, name: input.name, protocol: input.protocol, endpoint, api_key: input.apiKey, model: input.model, enabled: 1 });
}

function outputText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const data = value as Record<string, unknown>;
  if (typeof data.output_text === "string") return data.output_text;
  if (Array.isArray(data.choices)) {
    const choice = data.choices[0];
    const message = choice && typeof choice === "object" ? (choice as Record<string, unknown>).message : null;
    if (message && typeof message === "object") {
      const value = message as Record<string, unknown>;
      if (typeof value.content === "string" && value.content.trim()) return value.content;
      if (typeof value.reasoning_content === "string" && value.reasoning_content.trim()) return value.reasoning_content;
    }
  }
  if (Array.isArray(data.candidates)) {
    const candidate = data.candidates[0];
    const content = candidate && typeof candidate === "object" ? (candidate as Record<string, unknown>).content : null;
    const parts = content && typeof content === "object" ? (content as Record<string, unknown>).parts : null;
    if (Array.isArray(parts)) return parts.map((part) => part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string" ? (part as Record<string, unknown>).text as string : "").join("\n");
  }
  if (Array.isArray(data.output)) {
    const texts: string[] = [];
    for (const item of data.output) {
      if (!item || typeof item !== "object") continue;
      const parts = (item as Record<string, unknown>).content;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) if (part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string") texts.push((part as Record<string, unknown>).text as string);
    }
    return texts.join("\n");
  }
  return "";
}

/**
 * 分析指令。
 *
 * 原来的版本给了配额:「3-5 条洞察」「14 天内跨获客/落地页/SEO/转化四个方向的建议」。
 * 配额是这类 prompt 最大的问题 —— 数据只支持一条时，模型不会说「只有一条」，它会
 * 凑够三条，而凑出来的那两条读起来跟真的一模一样。本站是低量级 B2B（月询盘个位数），
 * 绝大多数周期里数据本来就支撑不了三条结论。
 *
 * 所以这一版:取消下限、每条结论必须挂着它依据的数字、明令禁止「不看数据也能写出来」
 * 的通用建议。对齐的是 lib/weekly-report.ts 那份规则周报的做法（每条待办后面跟着
 * 它用到的原始数字），让两种产出在可信度上是同一个标准。
 */
function analysisPrompt(language: "zh" | "en") {
  const outputLanguage = language === "zh" ? "Simplified Chinese" : "English";
  return [
    "You are a senior B2B growth analyst reviewing one small B2B site. Analyze ONLY the supplied data: daily GA4 and Search Console rows, query-page detail, and raw inquiry/order records.",
    "The data covers the current period AND the immediately preceding period of equal length — use the previous period as the comparison baseline.",
    "",
    "Hard rules:",
    "- Every claim must name the specific number it rests on. No number, no claim.",
    "- There is no minimum number of findings. If the data supports two, give two. If it supports none, say so plainly — \"this period is inconclusive\" is a valid and useful answer.",
    "- Never write advice that could have been written without seeing this data. Generic growth advice (\"improve CTR\", \"add more content\") is worse than silence: it reads as insight while carrying none.",
    "- This is a low-volume B2B site — a handful of conversions per period is normal and expected. Treat small differences as noise unless the absolute numbers are large enough to act on, and say when they are not.",
    "- Search Console data lags several days. Do not read the most recent days as a trend.",
    "",
    "Return concise Markdown in " + outputLanguage + " with exactly these sections:",
    "1. Bottom line — one short paragraph, or an explicit statement that the period is inconclusive and why.",
    "2. Findings supported by the data — each one carrying its number and the window it covers.",
    "3. Recommendations — only actions that follow from section 2, each naming the finding it comes from.",
    "4. Data gaps — what is missing, too thin, or unreliable to judge on, and what to collect next.",
    "",
    "If you are about to write something in section 3 that does not trace back to a finding in section 2, delete it instead.",
  ].join("\n");
}

/**
 * 给模型的不再是聚合快照，而是分析窗口（含等长对比期）内的**全量明细行**。
 *
 * 依据是量级：生产库所有指标表加起来才一万多行，一个 90 天窗口的明细轻松放进一次
 * 调用的上下文。预聚合丢掉的正是分析要用的东西——逐日走势、query×page 组合、单条
 * 询盘的原文。数据小到塞得下时，取舍就不该发生在取数这一步。
 *
 * 维度表仍设上限兜底（数据涨了也不至于把请求撑爆），截断时写进 notes 让模型知道
 * 自己看到的不是全部。
 */
export async function createAiAnalysis(input: { providerId: string; siteId: string; days?: number; language: "zh" | "en" }): Promise<AiAnalysis> {
  const provider = getProviderRow(input.providerId);
  if (!provider) throw new Error("Selected AI provider is unavailable.");
  // 解不开的密文也会落到这里(换过 OPS_DESK_SESSION_SECRET),所以文案要指向「重填一次」。
  if (!provider.api_key) throw new Error("This AI provider has no usable API key — re-enter it.");
  const days: DateRangeDays = normalizeRangeDays(input.days);
  initializeDatabase();
  const site = db.prepare("SELECT id,name,domain,currency,target_country,timezone FROM sites WHERE id=?").get(input.siteId) as { id: string; name: string; domain: string; currency: string; target_country: string; timezone: string } | undefined;
  if (!site) throw new Error("Selected site was not found.");

  // 窗口边界按站点时区切，和周报同一套规则；对比期紧贴当前期、等长。
  const range = comparisonWindows(days, site.timezone);
  const notes: string[] = [
    "Search Console data is normally delayed by several days.",
    "Dates are in the site's timezone (" + site.timezone + ").",
    "Fields ending in 'Daily' are raw per-day rows. Fields ending in 'Totals' are summed over a whole "
      + "period: each row carries a 'period' field of 'current' or 'previous', so the same page, query, "
      + "country or device appears once per period and the two are directly comparable. "
      + "In the Totals fields, ctr and average_position are re-derived from the summed clicks and "
      + "impressions (position weighted by impressions), not averaged across days.",
    "Per-day figures for individual pages and queries are deliberately not supplied — on a site this size "
      + "they are almost all 0 or 1. Read day-level movement from gaDaily, gscDaily, gaChannelDaily and "
      + "gaSourceDaily, and page- or query-level movement from the Totals fields.",
  ];

  // 明细行的兜底上限：截断必须留痕，否则模型会把「看到的」当成「全部的」。
  const capped = <T>(label: string, rows: T[], cap: number) => {
    if (rows.length <= cap) return rows;
    notes.push(label + ": showing " + cap + " of " + rows.length + " rows (ordered by volume, tail truncated).");
    return rows.slice(0, cap);
  };
  const daily = (table: string, columns: string) =>
    db.prepare("SELECT " + columns + " FROM " + table + " WHERE site_id=? AND date>=? AND date<=? ORDER BY date").all(input.siteId, range.previousStart, range.end);

  /**
   * 页面/词表/国家/设备/事件这几张维度表按「当前期 / 对比期」两段聚合，不再逐日发。
   *
   * 起因是 payload:90 天窗口含等长对比期、实际跨 180 天,逐日的页面、词表、国家、
   * 事件明细加起来 355 KB,占请求总量的 71%,把一次非流式调用推过了 90 秒超时。
   * 而 (日期 × 页面) 这一层给不出额外结论 —— 分析要回答的是「这一期比上一期怎么样」,
   * 逐日明细却按天数线性膨胀,窗口一开大就必然超时。
   *
   * 逐日走势没有丢:gaDaily、gscDaily、gaChannelDaily、gaSourceDaily 仍是原样逐日行,
   * 趋势、渠道结构、机器人日判定都还在那里读得到。这里压掉的只是「某个具体页面在
   * 某一天的数字」这一层 —— 低量级 B2B 站上,单页单日通常就是 0 或 1。
   *
   * period 列是给模型用的对比锚点:同一个页面会出现两行(current / previous),
   * 差值直接可读,不需要它自己按日期去分桶。
   */
  const periodCase = "CASE WHEN date>=? THEN 'current' ELSE 'previous' END AS period";
  const dimensionArgs = [range.start, input.siteId, range.previousStart, range.end] as const;

  const gaDimension = (label: string, table: string, dimensions: string, extra: string, order: string, cap: number) =>
    capped(label, db.prepare(
      "SELECT " + dimensions + "," + periodCase + ",SUM(users) AS users" + extra
      + " FROM " + table + " WHERE site_id=? AND date>=? AND date<=?"
      + " GROUP BY " + dimensions + ",period ORDER BY " + order + " DESC",
    ).all(...dimensionArgs), cap);

  /**
   * ctr 与 average_position 不能相加,也不能直接取平均 —— 直接平均会让一个 1 次展现的
   * 长尾词和一个 500 次展现的词等权,算出来的排名是错的。按展现量加权还原。
   */
  const gscDimension = (label: string, table: string, dimensions: string, cap: number) =>
    capped(label, db.prepare(
      "SELECT " + dimensions + "," + periodCase
      + ",SUM(clicks) AS clicks,SUM(impressions) AS impressions"
      + ",ROUND(CAST(SUM(clicks) AS REAL)/NULLIF(SUM(impressions),0),4) AS ctr"
      + ",ROUND(SUM(average_position*impressions)/NULLIF(SUM(impressions),0),1) AS average_position"
      + " FROM " + table + " WHERE site_id=? AND date>=? AND date<=?"
      + " GROUP BY " + dimensions + ",period ORDER BY impressions DESC",
    ).all(...dimensionArgs), cap);

  // query×page 是快照表：只取最新一期快照，窗口天数对齐分析窗口（28 天快照兜底）。
  const qpSnapshot = db.prepare("SELECT snapshot_date,window_days FROM gsc_query_page_metrics WHERE site_id=? AND window_days IN (?,28) ORDER BY snapshot_date DESC, window_days=? DESC LIMIT 1").get(input.siteId, days, days) as { snapshot_date: string; window_days: number } | undefined;
  const queryPages = qpSnapshot
    ? capped("queryPages", db.prepare("SELECT query,page_url,clicks,impressions,ctr,average_position FROM gsc_query_page_metrics WHERE site_id=? AND snapshot_date=? AND window_days=? ORDER BY impressions DESC").all(input.siteId, qpSnapshot.snapshot_date, qpSnapshot.window_days), 300)
    : [];
  if (qpSnapshot) notes.push("queryPages is a single Search Console snapshot dated " + qpSnapshot.snapshot_date + " covering the trailing " + qpSnapshot.window_days + " days.");

  // 询盘给原文（message 截断防个别超长粘贴），邮箱/电话与分析无关，不送出门。
  const leads = db.prepare("SELECT created_at,company,country,message,landing_page,referrer,channel,utm_source,utm_medium,utm_campaign,keyword,product_line,stage,qualified,estimated_amount,currency,first_response_at FROM leads WHERE site_id=? AND created_at>=? AND created_at<=? ORDER BY created_at").all(input.siteId, range.previousStart + "T00:00:00.000Z", range.end + "T23:59:59.999Z") as Array<Record<string, unknown>>;
  for (const lead of leads) if (typeof lead.message === "string" && lead.message.length > 500) lead.message = lead.message.slice(0, 500) + "…";
  const orders = db.prepare("SELECT ordered_at,lead_id,amount,currency,status FROM orders WHERE site_id=? AND ordered_at>=? AND ordered_at<=? ORDER BY ordered_at").all(input.siteId, range.previousStart + "T00:00:00.000Z", range.end + "T23:59:59.999Z");

  // 机器人日判定。基线要往窗口之前多取 28 天，否则窗口开头几天没有基线可算。
  const quality = assessTrafficQuality(
    (db.prepare("SELECT date,sessions,automated_sessions AS automated FROM ga_daily_metrics WHERE site_id=? AND date>=date(?,'-28 day') AND date<=? ORDER BY date").all(input.siteId, range.previousStart, range.end) as Array<{ date: string; sessions: number; automated: number }>)
      .map((row) => ({ date: String(row.date), sessions: Number(row.sessions), automatedSessions: Number(row.automated) })),
  );
  const suspect = quality.filter((day) => day.suspect && day.date >= range.previousStart);
  if (suspect.length) {
    notes.push("suspectedBotDays lists dates whose traffic is automated, not human. Exclude them when reading trends, "
      + "growth or channel mix; never present them as a real increase. " + AUTOMATED_PROXY_NOTE);
    for (const day of suspect) notes.push(describeSuspectDay(day, "en"));
  }

  const report = {
    site: { name: site.name, domain: site.domain, targetCountry: site.target_country, currency: site.currency },
    window: { current: { start: range.start, end: range.end }, previous: { start: range.previousStart, end: range.previousEnd } },
    generatedAt: new Date().toISOString(),
    gaDaily: daily("ga_daily_metrics", "date,users,sessions,page_views,engagement_rate,conversions,automated_sessions"),
    // 疑似机器人日单独列出来，但**不**从 gaDaily 里删掉：删了的话逐日数字与
    // 国家/来源/页面几张维度表就对不上，模型会以为是数据缺失而绕开这段窗口。
    // 明确告诉它「这几天不是人」，比悄悄改数字更可靠，也让人能自己复核。
    suspectedBotDays: suspect,
    gscDaily: daily("gsc_daily_metrics", "date,clicks,impressions,ctr,average_position"),
    // 渠道与来源保持逐日 —— 归因结构的变化要看得出发生在哪一天。
    gaChannelDaily: capped("gaChannelDaily", db.prepare("SELECT date,channel,users,sessions,conversions FROM ga_channel_metrics WHERE site_id=? AND date>=? AND date<=? ORDER BY users DESC").all(input.siteId, range.previousStart, range.end), 1000),
    gaSourceDaily: capped("gaSourceDaily", db.prepare("SELECT date,source,medium,users,sessions,conversions FROM ga_source_metrics WHERE site_id=? AND date>=? AND date<=? ORDER BY users DESC").all(input.siteId, range.previousStart, range.end), 1000),
    gaCountryTotals: gaDimension("gaCountryTotals", "ga_country_metrics", "country", ",SUM(sessions) AS sessions,SUM(conversions) AS conversions", "users", 300),
    gaDeviceTotals: gaDimension("gaDeviceTotals", "ga_device_metrics", "device", ",SUM(sessions) AS sessions,SUM(conversions) AS conversions", "users", 50),
    gaEventTotals: gaDimension("gaEventTotals", "ga_event_metrics", "event_name", ",SUM(event_count) AS event_count", "event_count", 200),
    gaPageTotals: gaDimension("gaPageTotals", "ga_page_metrics", "page_path", ",SUM(sessions) AS sessions,SUM(page_views) AS page_views,SUM(conversions) AS conversions", "page_views", 300),
    gscQueryTotals: gscDimension("gscQueryTotals", "gsc_query_metrics", "query", 300),
    gscPageTotals: gscDimension("gscPageTotals", "gsc_page_metrics", "page_url", 300),
    queryPages,
    leads,
    orders,
    notes,
  };
  const instructions = analysisPrompt(input.language);
  const reportText = JSON.stringify(report);
  const isGemini = provider.protocol === "gemini";
  const endpoint = isGemini ? provider.endpoint + "/models/" + encodeURIComponent(provider.model) + ":generateContent" : provider.protocol === "responses" ? provider.endpoint : provider.endpoint.endsWith("/chat/completions") ? provider.endpoint : provider.endpoint + "/chat/completions";
  /**
   * DeepSeek 显式关掉思考链。
   *
   * 默认是 thinking.type="enabled" + reasoning_effort="high",实测下来这一档为一次分析
   * 生成 15000-25000 个 reasoning token,整个请求要 90-150 秒 —— 而这跟送多少数据几乎
   * 无关:拿 400 行的小 payload 测,照样跑满两分钟。关掉之后同一个请求 10 秒返回,
   * reasoning token 归零,正文反而更长(3676 字 vs 3040 字)。
   *
   * 顺带一提 reasoning_effort="low" 是个陷阱:实测 229 秒、35000 个 reasoning token,
   * 比默认的 high 还慢一倍。别拿它当折中方案。
   *
   * 这里不做成可配置项 —— 本面板要的是一份挂着数字的结构化简报,不是需要长链推理的
   * 难题。思考链在这个任务上换不来质量,只换来一个必然超时的请求。
   */
  const noThinking = provider.protocol === "deepseek" ? { thinking: { type: "disabled" } } : {};
  const body = isGemini
    ? { systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: "user", parts: [{ text: reportText }] }] }
    : provider.protocol === "responses"
      ? { model: provider.model, instructions, input: reportText, store: false }
      : { model: provider.model, messages: [{ role: "system", content: instructions }, { role: "user", content: reportText }], ...noThinking };
  const headers: Record<string, string> = isGemini ? { "Content-Type": "application/json", "x-goog-api-key": provider.api_key } : { "Content-Type": "application/json", Authorization: "Bearer " + provider.api_key };
  /**
   * 110 秒而不是更长:线上 nginx 是 proxy_read_timeout 120s(见 deploy/PUBLIC-ENTRY.md),
   * 超过它再等也只会换成一个更难懂的网关错误。留 10 秒余量把超时判定收在应用这一侧,
   * 这样用户看到的是下面那句能照做的提示,而不是 502。
   */
  /**
   * 超时的 catch 必须把**读正文**也包进来,不能只包 fetch。
   *
   * 这些接口是先回响应头、正文再慢慢传:实测 fetch() 0.2 秒就 resolve 了,而真正的
   * 等待发生在 response.json()。只 catch fetch 的话,AbortSignal 到点时抛出的
   * TimeoutError 从 json() 这一侧穿出去,一路原样透到界面 —— 用户看到的还是那句
   * "The operation was aborted due to timeout",看上去就像改动完全没生效。
   */
  let payload: unknown;
  try {
    const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(110_000) });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300).replace(/api[_ -]?key[^,} ]*/gi, "credential");
      throw new Error("AI request failed (" + response.status + "): " + detail);
    }
    payload = await response.json();
  } catch (cause) {
    // TimeoutError 的原文是浏览器底层文案,直接透到界面上等于没提示。
    // 换成能照做的那一句,并带上窗口天数与模型名,好让人知道该改哪个。
    if (cause instanceof Error && cause.name === "TimeoutError") {
      throw new Error("AI analysis timed out after 110s (" + days + "-day window, model " + provider.model + "). "
        + "Retry with a shorter range, or switch to a model that does not use a long reasoning chain.");
    }
    throw cause;
  }
  const content = outputText(payload);
  if (!content) throw new Error("The AI provider returned no readable text.");
  return { provider: provider.name, model: provider.model, content, generatedAt: new Date().toISOString() };
}
