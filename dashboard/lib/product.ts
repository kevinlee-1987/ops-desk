/**
 * 产品名 —— 侧栏、登录页、浏览器标题都从这里取，改名只改这一处。
 *
 * 不叫「工作台」：Reacho 自己的 /dashboard 在它代码里就叫工作台
 * （见其 frontend/app/components/AppChrome.tsx）。同一个账号进去，两个都叫工作台，
 * 用户分不清自己在哪。
 *
 * 「官网」这个限定词也是有意的：Reacho 里还有展会名录、Amazon、CSV 导入这些出站线索，
 * 这个面板只看官网带来的那部分。名字不划清楚，看到数字对不上时会以为是漏数据。
 */
export const PRODUCT_NAME_ZH = "官网询盘看板";
export const PRODUCT_NAME_EN = "Site Inquiry Board";
export const PRODUCT_BADGE = "SIB";
export const PRODUCT_TAGLINE_ZH = "把官网流量、SEO 与真实询盘串成一条漏斗。";
export const PRODUCT_TAGLINE_EN = "Connects site traffic and SEO to the inquiries they actually produce.";
