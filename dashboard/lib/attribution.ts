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
 * 落地页 URL 上的查询串。落地页可能是完整 URL，也可能只是路径（站点前端存的是
 * `location.pathname`），所以统一带一个占位 base 解析。
 */
function query(value: string | null): URLSearchParams | null {
  if (!value) return null;
  try { return new URL(value, "https://landing.invalid").searchParams; } catch { return null; }
}

/**
 * 广告点击 ID。只认真正由投放平台加的那几个：gclid/gbraid/wbraid 是 Google Ads，
 * msclkid 是 Microsoft Ads —— 出现即付费，没有歧义。
 *
 * fbclid 不同：Facebook 给自然帖和广告的外链都加它，据此判付费会凭空造出广告效果。
 * 宁可少报付费也不多报，所以它只当社交信号用。
 */
const CLICK_IDS: Array<[string, string]> = [
  ["gclid", "Paid Search"],
  ["gbraid", "Paid Search"],
  ["wbraid", "Paid Search"],
  ["msclkid", "Paid Search"],
  ["fbclid", "Organic Social"],
  ["ttclid", "Organic Social"],
];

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
 * 归因优先级（PRD §14）：明确的 UTM → 落地页 URL 上的 UTM → 广告点击 ID →
 * 引荐来源/媒介 → 未知。
 * 绝不猜测：拿不到任何来源信号时归为「未知」并单列，不摊到 Direct 里。
 *
 * 落地页那一档是 2026-08-05 加的，起因是线上一条真实询盘：落地页是
 * `...?utm_source=chatgpt.com`，referrer 却是空的（ChatGPT 会剥掉 referrer），
 * 结果被判成「直接流量」。referrer 越来越不可靠，而落地页的查询串会跟着访客
 * 一路带到表单里，是现在更结实的信号。
 */
export function attributeChannel(input: {
  utmSource?: string | null;
  utmMedium?: string | null;
  referrer?: string | null;
  landingPage?: string | null;
}): string {
  const params = query(input.landingPage ?? null);
  const param = (key: string) => (params?.get(key) ?? "").trim().toLowerCase();

  const declaredSource = (input.utmSource ?? "").trim().toLowerCase();
  // 「(direct)」不是投递方声明的来源，而是「没抓到 referrer」推出来的兜底值，
  // 落地页上有真 UTM 时必须让位，否则 AI 助手来的询盘会被记成直接流量。
  const isFallback = declaredSource === "" || declaredSource === "direct" || declaredSource === "(direct)";
  const medium = (input.utmMedium ?? "").trim().toLowerCase() || param("utm_medium");
  const source = isFallback ? (param("utm_source") || declaredSource) : declaredSource;

  if (medium) {
    // 按「词」判断而不是子串。`ads?` 这种子串会把 utm_medium=leadgen 里的 "ad"
    // 也算成广告；而 GA4 惯用的 paid_social / paidsocial 又必须能整体认出来。
    const words = medium.split(/[^a-z0-9]+/).filter(Boolean);
    const isPaid = words.some((word) => ["cpc", "ppc", "paid", "ad", "ads", "paidsearch", "paidsocial", "display", "banner"].includes(word));
    const isSocial = words.some((word) => word.includes("social"));

    // 社交在付费之前判：paid_social 拆出来同时命中两边，而它是付费社交，不是付费搜索。
    // 判错的代价是实打实的 —— 领英/Facebook 加热帖子的钱会被算进搜索广告的账上。
    if (isSocial) return isPaid ? "Paid Social" : "Organic Social";
    // 没写 social，但来源本身就是社交平台（utm_medium=cpc&utm_source=facebook）。
    if (isPaid) return network(source) === "Organic Social" ? "Paid Social" : "Paid Search";
    if (words.some((word) => word === "organic")) return "Organic Search";
    if (words.some((word) => ["email", "newsletter", "edm", "mail"].includes(word))) return "Email";
    if (words.some((word) => word === "referral")) return "Referral";
    if (words.some((word) => ["none", "direct"].includes(word))) return "Direct";
    return "Referral";
  }
  const claimsDirect = source === "direct" || source === "(direct)";
  if (source && !claimsDirect) return network(source) ?? "Referral";

  // 点击 ID 排在「直接流量」之前：source 为 (direct) 只说明没抓到 referrer，
  // 而落地页上挂着 gclid 就意味着这次访问确实是从广告点进来的。
  for (const [key, channel] of CLICK_IDS) if (param(key)) return channel;

  const referrerHost = host(input.referrer ?? null);
  if (referrerHost) return network(referrerHost) ?? "Referral";

  return claimsDirect ? "Direct" : UNKNOWN;
}

/** 把各种写法的阶段（中英文、CRM 的叫法）收敛到简化 4 段 + lost。 */
export function normalizeStage(value: string | null, qualified: boolean): Stage {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return qualified ? "qualified" : "inquiry";
  // 「成交」的信号必须先看一眼再判流失。
  //
  // 原来 lost 的正则排在最前面且用子串匹配，而「关闭」是个中性词 —— CRM 里
  // 「关闭赢单」「已关闭-成交」这类写法同时带着「关闭」和「成交」，会被判成 lost，
  // 已成交的单子就从漏斗末端凭空消失了。所以 lost 只在**没有任何成交信号**时成立。
  //
  // 成交信号故意只收明确表示「赢」的词（won / 赢单 / 成交），不含「下单/返单」——
  // 否则「取消下单」这类也会被挡在 lost 之外。won 要求整词，不然 wonder 会命中。
  const won = /\bwon\b|赢单|成交/.test(raw);
  if (!won && /lost|流失|丢单|关闭/.test(raw)) return "lost";
  if (/order|ordered|下单|返单|成交|赢单|\bwon\b|po\b/.test(raw)) return "ordered";
  if (/quote|quoted|报价|议价/.test(raw)) return "quoted";
  if (/qualified|mql|sql|有效|接受/.test(raw)) return "qualified";
  return qualified ? "qualified" : "inquiry";
}

/** 阶段已推进到报价/下单，就一定是有效询盘 —— 否则漏斗会出现下一层比上一层大。 */
export function isQualified(stage: Stage, explicit: boolean): boolean {
  return explicit || (STAGE_ORDER.get(stage) ?? -1) >= 1;
}
