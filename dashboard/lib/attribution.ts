/**
 * 归因与阶段规范化。这里刻意不 import server-only / db —— 它是纯函数模块，
 * 可以被单元测试直接加载，也不会在导入时产生任何副作用。
 */

export const UNKNOWN = "未知";

export const STAGES = ["inquiry", "qualified", "quoted", "ordered"] as const;
export type Stage = (typeof STAGES)[number] | "lost";
export const STAGE_ORDER = new Map<string, number>(STAGES.map((stage, index) => [stage, index]));

const SEARCH_ENGINES = /(^|\.)(google|bing|yahoo|duckduckgo|yandex|baidu|naver|ecosia|brave)\./i;
const SOCIAL = /(^|\.)(facebook|instagram|linkedin|twitter|x|t|pinterest|reddit|tiktok|youtube|weibo)\./i;
const AI_ASSISTANTS = /(^|\.)(chatgpt|openai|perplexity|claude|anthropic|gemini|copilot|poe)\./i;

function host(value: string | null): string | null {
  if (!value) return null;
  try { return new URL(value.includes("://") ? value : "https://" + value).hostname.toLowerCase(); } catch { return null; }
}

/**
 * 前后各补一个点再匹配，让裸名字和完整域名走同一套规则：
 * "google" → ".google."，"www.google.com" → ".www.google.com."。
 * 少了这一步，最常见的 utm_source=google 会被归成 Referral。
 */
const network = (value: string) => {
  const padded = "." + value.replace(/^\.+|\.+$/g, "") + ".";
  if (SEARCH_ENGINES.test(padded)) return "Organic Search";
  if (AI_ASSISTANTS.test(padded)) return "AI Assistant";
  if (SOCIAL.test(padded)) return "Organic Social";
  return null;
};

/**
 * 归因优先级（PRD §14）：明确的 UTM → 引荐来源/媒介 → 未知。
 * 绝不猜测：拿不到任何来源信号时归为「未知」并单列，不摊到 Direct 里。
 */
export function attributeChannel(input: { utmSource?: string | null; utmMedium?: string | null; referrer?: string | null }): string {
  const medium = (input.utmMedium ?? "").trim().toLowerCase();
  const source = (input.utmSource ?? "").trim().toLowerCase();
  if (medium) {
    if (/cpc|ppc|paid|ads?/.test(medium)) return "Paid Search";
    if (/organic/.test(medium)) return "Organic Search";
    if (/email|newsletter|edm/.test(medium)) return "Email";
    if (/social/.test(medium)) return "Organic Social";
    if (/referral/.test(medium)) return "Referral";
    if (/none|direct/.test(medium)) return "Direct";
    return "Referral";
  }
  if (source) {
    const matched = network(source);
    if (matched) return matched;
    if (source === "direct" || source === "(direct)") return "Direct";
    return "Referral";
  }
  const referrerHost = host(input.referrer ?? null);
  if (referrerHost) return network(referrerHost) ?? "Referral";
  return UNKNOWN;
}

/** 把各种写法的阶段（中英文、CRM 的叫法）收敛到简化 4 段 + lost。 */
export function normalizeStage(value: string | null, qualified: boolean): Stage {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return qualified ? "qualified" : "inquiry";
  if (/lost|流失|丢单|关闭/.test(raw)) return "lost";
  if (/order|ordered|下单|返单|成交|po\b/.test(raw)) return "ordered";
  if (/quote|quoted|报价|议价/.test(raw)) return "quoted";
  if (/qualified|mql|sql|有效|接受/.test(raw)) return "qualified";
  return qualified ? "qualified" : "inquiry";
}

/** 阶段已推进到报价/下单，就一定是有效询盘 —— 否则漏斗会出现下一层比上一层大。 */
export function isQualified(stage: Stage, explicit: boolean): boolean {
  return explicit || (STAGE_ORDER.get(stage) ?? -1) >= 1;
}
