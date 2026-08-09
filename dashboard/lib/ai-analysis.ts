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
  const notes: string[] = ["Search Console data is normally delayed by several days.", "All rows are raw daily records, not aggregates. Dates are in the site's timezone (" + site.timezone + ")."];

  // 明细行的兜底上限：截断必须留痕，否则模型会把「看到的」当成「全部的」。
  const capped = <T>(label: string, rows: T[], cap: number) => {
    if (rows.length <= cap) return rows;
    notes.push(label + ": showing " + cap + " of " + rows.length + " rows (ordered by volume, tail truncated).");
    return rows.slice(0, cap);
  };
  const daily = (table: string, columns: string) =>
    db.prepare("SELECT " + columns + " FROM " + table + " WHERE site_id=? AND date>=? AND date<=? ORDER BY date").all(input.siteId, range.previousStart, range.end);
  // 维度表按量排序再截断，砍掉的是长尾而不是随机行。
  const dimension = (label: string, table: string, columns: string, order: string, cap: number) =>
    capped(label, db.prepare("SELECT " + columns + " FROM " + table + " WHERE site_id=? AND date>=? AND date<=? ORDER BY " + order + " DESC").all(input.siteId, range.previousStart, range.end), cap);

  // query×page 是快照表：只取最新一期快照，窗口天数对齐分析窗口（28 天快照兜底）。
  const qpSnapshot = db.prepare("SELECT snapshot_date,window_days FROM gsc_query_page_metrics WHERE site_id=? AND window_days IN (?,28) ORDER BY snapshot_date DESC, window_days=? DESC LIMIT 1").get(input.siteId, days, days) as { snapshot_date: string; window_days: number } | undefined;
  const queryPages = qpSnapshot
    ? capped("queryPages", db.prepare("SELECT query,page_url,clicks,impressions,ctr,average_position FROM gsc_query_page_metrics WHERE site_id=? AND snapshot_date=? AND window_days=? ORDER BY impressions DESC").all(input.siteId, qpSnapshot.snapshot_date, qpSnapshot.window_days), 1500)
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
    gaChannelDaily: dimension("gaChannelDaily", "ga_channel_metrics", "date,channel,users,sessions,conversions", "users", 1000),
    gaSourceDaily: dimension("gaSourceDaily", "ga_source_metrics", "date,source,medium,users,sessions,conversions", "users", 1000),
    gaCountryDaily: dimension("gaCountryDaily", "ga_country_metrics", "date,country,users,sessions,conversions", "users", 1000),
    gaDeviceDaily: dimension("gaDeviceDaily", "ga_device_metrics", "date,device,users,sessions,conversions", "users", 500),
    gaEventDaily: dimension("gaEventDaily", "ga_event_metrics", "date,event_name,event_count,users", "event_count", 1000),
    gaPageDaily: dimension("gaPageDaily", "ga_page_metrics", "date,page_path,users,sessions,page_views,conversions", "page_views", 1500),
    gscQueryDaily: dimension("gscQueryDaily", "gsc_query_metrics", "date,query,clicks,impressions,ctr,average_position", "impressions", 1500),
    gscPageDaily: dimension("gscPageDaily", "gsc_page_metrics", "date,page_url,clicks,impressions,ctr,average_position", "impressions", 1500),
    queryPages,
    leads,
    orders,
    notes,
  };
  const instructions = analysisPrompt(input.language);
  const reportText = JSON.stringify(report);
  const isGemini = provider.protocol === "gemini";
  const endpoint = isGemini ? provider.endpoint + "/models/" + encodeURIComponent(provider.model) + ":generateContent" : provider.protocol === "responses" ? provider.endpoint : provider.endpoint.endsWith("/chat/completions") ? provider.endpoint : provider.endpoint + "/chat/completions";
  const body = isGemini
    ? { systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: "user", parts: [{ text: reportText }] }] }
    : provider.protocol === "responses"
      ? { model: provider.model, instructions, input: reportText, store: false }
      : { model: provider.model, messages: [{ role: "system", content: instructions }, { role: "user", content: reportText }] };
  const headers: Record<string, string> = isGemini ? { "Content-Type": "application/json", "x-goog-api-key": provider.api_key } : { "Content-Type": "application/json", Authorization: "Bearer " + provider.api_key };
  const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300).replace(/api[_ -]?key[^,} ]*/gi, "credential");
    throw new Error("AI request failed (" + response.status + "): " + detail);
  }
  const content = outputText(await response.json());
  if (!content) throw new Error("The AI provider returned no readable text.");
  return { provider: provider.name, model: provider.model, content, generatedAt: new Date().toISOString() };
}
