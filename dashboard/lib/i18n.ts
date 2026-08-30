/**
 * 面板文案字典(2026-08-30 从 dashboard.tsx 抽出)。
 *
 * 原来 zh / en 两张表和 39802 字符的 JSX 挤在同一个文件里,而且中文全写成 \uXXXX
 * 转义 —— 改一句文案要先解码才知道自己在改什么。这里解回真字符,并让两张表成为
 * 独立模块,拆出去的每个 section 都从这里取。
 *
 * **两张表的键必须一一对应**:`Dict` 由 zh 推导,en 声明成同一类型,少一个键就编译不过。
 * 这是照着 Reacho 的 i18n 约定来的(那边是 zh/en 写在同一行,结构上无法漏翻)。
 */

export type Language = "zh" | "en";
export const zh = {
  overview: "总览",
  detail: "站点详情",
  seo: "SEO",
  keywords: "关键词",
  funnel: "询盘漏斗",
  report: "周报",
  ai: "智能分析",
  manage: "站点管理",
  title: "今天，先看真正重要的变化。",
  local: "仅本机",
  localNote:
    "数据只保存于这台电脑，不对外网开放。",
  sync: "立即同步",
  syncAll: "同步全部站点",
  window: "7 天窗口 / 与上一等长周期对比",
  users: "近7天用户",
  clicks: "自然搜索点击",
  leads: "询盘",
  orders: "订单金额",
  trend: "站点趋势",
  trendNote:
    "连接后显示用户、自然点击与转化趋势。",
  days: "最近 28 天",
  waiting: "等待首轮同步",
  waitingNote: "配置 Google 凭证后将建立历史趋势。",
  status: "数据状态",
  connected: "首轮同步已完成",
  disconnected: "尚未连接数据源",
  statusNote:
    "面板不会以示例数据替代真实的 GA4 与 Search Console 指标。",
  configure: "前往配置",
  attention: "需要注意",
  noAlerts: "暂无异常提醒。",
  managed: "已管理站点",
  managedNote:
    "每个站点独立保存 GA4 与 Search Console 配置。",
  add: "+ 添加站点",
  cancel: "取消",
  save: "保存站点",
  name: "站点名称",
  ga4: "GA4 Property ID（可选）",
  gsc: "Search Console 站点 URL（可选）",
  market: "未设置目标市场",
  ready: "待同步",
  needsSetup: "待配置",
  detailTitle: "连接数据后即可查看此页。",
  detailNote:
    "这里将展示用户、会话、渠道、页面、国家、设备与实时数据。",
  seoNote:
    "这里将展示点击、展示、CTR、排名、关键词、落地页与下滑诊断。",
  saved:
    "站点已添加。请配置 Google 凭证后再同步。",
  error: "无法创建站点。",
  crm: "GA4 generate_lead",
  sales: "销售数据待接入",
};
export const en = {
  overview: "Overview",
  detail: "Site detail",
  seo: "SEO",
  keywords: "Keywords",
  funnel: "Funnel",
  report: "Report",
  ai: "AI analysis",
  manage: "Site management",
  title: "Start with the changes that matter.",
  local: "LOCAL ONLY",
  localNote: "Data stays on this computer and is not exposed publicly.",
  sync: "Sync now",
  syncAll: "Sync all sites",
  window: "7-day window / compared with prior period",
  users: "7-day users",
  clicks: "Organic clicks",
  leads: "Leads",
  orders: "Order value",
  trend: "Site trend",
  trendNote: "Users, organic clicks and conversions appear after connection.",
  days: "Last 28 days",
  waiting: "Waiting for the first sync",
  waitingNote: "Set Google credentials to establish historical trends.",
  status: "Data status",
  connected: "Initial sync complete",
  disconnected: "No data source connected",
  statusNote: "The desk never substitutes sample data for real GA4 or Search Console figures.",
  configure: "Configure connections",
  attention: "Needs attention",
  noAlerts: "No active alerts.",
  managed: "Managed sites",
  managedNote: "Each site keeps independent GA4 and Search Console settings.",
  add: "+ Add site",
  cancel: "Cancel",
  save: "Save site",
  name: "Site name",
  ga4: "GA4 Property ID (optional)",
  gsc: "Search Console site URL (optional)",
  market: "Target market not set",
  ready: "Ready to sync",
  needsSetup: "Needs setup",
  detailTitle: "Connect data to unlock this view.",
  detailNote: "Users, sessions, channels, pages, countries, devices and realtime data will appear here.",
  seoNote: "Clicks, impressions, CTR, rankings, keywords, pages and decline diagnosis will appear here.",
  saved: "Site added. Add Google credentials before syncing.",
  error: "Could not create site.",
  crm: "GA4 generate_lead",
  sales: "Sales data later",
};

/** 语言字典。en 必须和 zh 键集完全一致,少一个键在这行编译不过。 */
export type Dict = typeof zh;
const _enCheck: Dict = en;
void _enCheck;

export function dict(language: Language): Dict {
  return language === "zh" ? zh : en;
}

/** 时间范围下拉的选项文案。原来内联在 Dashboard 里,拆分后三个 section 都要用。 */
export function rangeText(days: 7 | 28 | 90, language: Language): string {
  return language === "zh" ? "过去 " + days + " 天" : "Last " + days + " days";
}
