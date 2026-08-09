/**
 * 落地页路径归一化：把同一个页面的 N 个带参数变体合并成一行。
 *
 * 起因是「最热落地页」表被同一个页面的十几个变体占满：改站时为了绕开缓存，
 * 会用 `?batch3-local=1` 一路点到 `=9`，GA4 把每个都当成不同页面，
 * 于是真正的热门页被自己的测试流量挤出前十。
 *
 * 用**白名单之外全删**是危险的：`product_name` / `product_slug` / `source_url`
 * 这些参数是询盘归因链的一环（询盘从哪个产品页发起，靠的就是落地 URL 的查询串），
 * 删掉它们等于把归因打断。所以这里只删明确认识的那几类，其余一律原样保留 ——
 * 漏删只是表里多几行噪音，误删会让归因静默失真。
 */

/** 广告平台的点击 ID。对分析没有信息量，只会把一个页面裂成上百行。 */
const CLICK_IDS = new Set(["fbclid", "gclid", "gbraid", "wbraid", "msclkid", "ttclid", "igshid", "twclid", "_ga", "ga"]);

/** 改站时自己加的缓存绕过参数。见文件头。 */
const QA_PARAMS = new Set(["qa", "verify", "audit", "preview", "topbar", "fresh"]);

/** 站内嵌浏览器（TikTok / 微信这类）自动挂上的参数，与访问行为无关。 */
const WEBVIEW_PARAMS = new Set(["gtm_latency", "use_xbridge3", "loader_name", "need_sec_link", "sec_link_scene"]);

/**
 * `batch2-local` / `batch3-production` / `batch2-final-home` 这一类。
 * 名字是当场编的，穷举不了，所以按前缀认。
 */
const QA_PREFIX = /^batch\d/i;

/**
 * 以后要加新的测试参数，用 `_qa` 开头就会被自动清掉，不用回来改这个文件。
 */
const QA_CONVENTION = "_qa";

function isNoise(key: string): boolean {
  const name = key.toLowerCase();
  return CLICK_IDS.has(name) || QA_PARAMS.has(name) || WEBVIEW_PARAMS.has(name)
    || QA_PREFIX.test(name) || name.startsWith(QA_CONVENTION);
}

/**
 * 清掉噪音参数，保留其余查询串。没有参数、或参数全被保留时原样返回。
 *
 * GA4 给的是 pagePathPlusQueryString，永远以 `/` 开头、不含域名，
 * 所以这里手工切 `?` 而不是构造 URL —— 不需要为了解析编一个假的 origin 出来。
 */
export function normalizePagePath(path: string): string {
  const mark = path.indexOf("?");
  if (mark < 0) return path;
  const base = path.slice(0, mark);
  const kept = path.slice(mark + 1).split("&").filter((pair) => pair && !isNoise(pair.split("=")[0]));
  return kept.length ? base + "?" + kept.join("&") : base;
}
