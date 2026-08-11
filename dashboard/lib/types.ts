export type Site = { id:string; name:string; domain:string; ga4PropertyId:string|null; gscSiteUrl:string|null; currency:string; timezone:string; targetCountry:string; language:string; enabled:boolean; /** 首次响应目标时长（小时），超时进告警与周报待办。 */ responseSlaHours:number; };
export type Alert = { id:string; siteName:string; severity:"warning"|"error"|"info"; message:string; createdAt:string; };
export type TrafficBreakdown = { label:string; users:number; sessions:number; pageViews:number; };
export type SeoBreakdown = { label:string; clicks:number; impressions:number; ctr:number; position:number; };
/** suspect = 这一天被判定为疑似机器人流量，图上要标出来，不能按真实流量读。见 lib/traffic-quality。 */
export type DailyTrend = { date:string; users:number; clicks:number; suspect:boolean; };
export type EventBreakdown = { label:string; events:number; users:number; };
/** 国家/地区。isTarget = 是否命中该站点配置的 target_country。 */
export type CountryBreakdown = { label:string; users:number; sessions:number; conversions:number; isTarget:boolean; };
/** 具体来源，如 chatgpt.com / referral。渠道大类之下的一层。 */
export type SourceBreakdown = { source:string; medium:string; users:number; sessions:number; conversions:number; };
/** GSC query×page 配对。同一个 query 出现在多个 page 上即为同类相食信号。 */
export type QueryPagePair = { query:string; pageUrl:string; clicks:number; impressions:number; ctr:number; position:number; };
/** 索引覆盖。submitted 来自 sitemap；inspected 是已用 URL Inspection 确认过的页面数
 *  （轮换检查，未必等于 submitted）；indexed 是其中确认已收录的。 */
export type IndexCoverage = { submitted:number; inspected:number; indexed:number; notIndexed:Array<{url:string; coverageState:string}>; };
/** 排名变化：对比最近两个快照的同一关键词。delta 为负表示排名上升（数值变小）。 */
export type RankMover = { query:string; position:number; previousPosition:number; delta:number; impressions:number; clicks:number; };
/** 设备类别：desktop / mobile / tablet。B2B 站点移动端占比过高通常意味着流量质量问题。 */
export type DeviceBreakdown = { label:string; users:number; sessions:number; conversions:number; };
/** 总览用的单站卡片。多站并排对比时用，不受当前选中站点影响。 */
export type SiteCard = { siteId:string; name:string; domain:string; configured:boolean; users7d:number; users28d:number; clicks7d:number; clicks28d:number; leads7d:number; usersDelta7d:number|null; clicksDelta7d:number|null; };
/** 每个站点每个数据源的最近一次同步结果，用于站点管理页显示连接状态。 */
export type SiteSyncStatus = { siteId:string; source:"ga4"|"gsc"|"inspection"; status:string; startedAt:string; finishedAt:string|null; recordsSynced:number; errorMessage:string|null; };
/** GA4 实时数据。不落库，打开详情页时现拉。 */
export type RealtimeSnapshot = { activeUsers:number; pages:Array<{path:string; activeUsers:number}>; countries:Array<{label:string; activeUsers:number}>; fetchedAt:string; };
/** 漏斗一层。rate 是相对上一层的转化率，第一层恒为 1。 */
export type FunnelStage = { key:string; label:string; count:number; rate:number; };
/** 任一维度的漏斗拆解。isUnknown 标记「未知」行——它必须单列，不并入已归因数据。 */
export type FunnelBreakdown = { label:string; leads:number; qualified:number; quoted:number; ordered:number; isUnknown:boolean; };
export type ImportRun = { id:string; kind:string; status:string; label:string|null; startedAt:string; finishedAt:string|null; totalRows:number; createdRows:number; updatedRows:number; failedRows:number; errors:Array<{row:number; message:string}>; };
/** 联系意图：买家点击 WhatsApp 这类外链准备开口谈。与漏斗各层不是同一批人，绝不相加。
 *  share 按点击次数在联系类点击总数中的占比。 */
export type ContactIntent = { channel:string; events:number; users:number; contacts:string[]; share:number; };
export type FunnelSnapshot = { days:number; currency:string; stages:FunnelStage[]; previousInquiries:number; contactIntent:ContactIntent[]; amountByCurrency:Array<{currency:string; amount:number; orders:number}>; channels:FunnelBreakdown[]; keywords:FunnelBreakdown[]; landingPages:FunnelBreakdown[]; countries:FunnelBreakdown[]; productLines:FunnelBreakdown[]; owners:FunnelBreakdown[]; medianResponseHours:number|null; awaitingResponse:number; unknownChannelLeads:number; unlinkedOrders:number; imports:ImportRun[]; hasData:boolean; };
/** 关键词布局矩阵的一行。sources 记录这个词是从哪来的（GSC / Planner / 询盘 / 手工）。 */
export type KeywordRow = {
  keyword:string; sources:string[]; intent:string|null; targetCountry:string|null; targetPage:string|null;
  productLine:string|null; contentStatus:"covered"|"weak"|"missing"; manualStatus:boolean; notes:string|null;
  clicks:number; impressions:number; ctr:number; position:number|null;
  monthlySearches:number|null; competition:string|null; cpcLow:number|null; cpcHigh:number|null;
  /** Google Trends 相对热度，0-100。与搜索量并列展示，绝不混算。 */
  interest:number|null; trendState:"manual"|"api"|null;
  leads:number; qualified:number; orders:number;
};
/** 机会清单一条。rule 说明命中哪条规则，evidence 是支撑它的原始数字。 */
export type KeywordOpportunity = { keyword:string; rule:string; ruleLabel:string; action:string; evidence:Array<{label:string; value:string}>; priority:number; };
export type PageOpportunity = { pageUrl:string; pageViews:number; leads:number; ruleLabel:string; action:string; };
export type KeywordSnapshot = {
  days:number; rows:KeywordRow[]; opportunities:KeywordOpportunity[]; pageOpportunities:PageOpportunity[];
  counts:{total:number; covered:number; weak:number; missing:number};
  /** 有无 Planner / Trends 数据，决定 UI 是否显示「未接入」提示而不是空表。 */
  hasPlanner:boolean; hasTrends:boolean;
};
export type ReportMetric = { label:string; current:number; previous:number; delta:number|null; unit?:string; };
export type ReportTodo = { priority:string; text:string; evidence:string; };
/** 规则型周报。markdown 是可直接复制的完整报告，其余字段供 UI 结构化展示。 */
export type WeeklyReport = {
  siteName:string; periodStart:string; periodEnd:string; previousStart:string; previousEnd:string;
  weeks:number; currency:string; slaHours:number;
  metrics:ReportMetric[]; position:number; previousPosition:number;
  whatHappened:Array<{title:string; items:string[]}>; todos:ReportTodo[]; dataQuality:string[];
  generatedAt:string; markdown:string;
};
/** 出站联系点击。只能回答「哪个渠道在推动客户想联系你」，对应不到具体询盘 —— 
 *  链接一跳出站点，UTM 就没了，任何工具都追不回来。 */
export type OutboundClick = { contact:string; domain:string; channel:string; events:number; users:number; isContact:boolean; };
export type AiProvider ={ id:string; name:string; protocol:"responses"|"chat_completions"|"deepseek"|"gemini"; endpoint:string; model:string; enabled:boolean; hasApiKey:boolean; };
export type AiAnalysis = { provider:string; model:string; content:string; generatedAt:string; };
export type DashboardSnapshot = { sites:Site[]; rangeDays:7|28|90; totals:{users7d:number; users28d:number; clicks7d:number; clicks28d:number; leads7d:number; orderAmount7d:number}; /** 相对上一等长周期的变化率；上期为 0 时为 null（百分比无意义）。 */ deltas:{users7d:number|null; users28d:number|null; clicks7d:number|null; clicks28d:number|null; leads7d:number|null; orderAmount7d:number|null}; trafficTrend:DailyTrend[]; trafficSources:TrafficBreakdown[]; events:EventBreakdown[]; landingPages:TrafficBreakdown[]; keywords:SeoBreakdown[]; seoPages:SeoBreakdown[]; countries:CountryBreakdown[]; sources:SourceBreakdown[]; devices:DeviceBreakdown[]; outboundClicks:OutboundClick[]; siteCards:SiteCard[]; syncStatus:SiteSyncStatus[]; queryPages:QueryPagePair[]; cannibalized:QueryPagePair[]; indexCoverage:IndexCoverage; risers:RankMover[]; fallers:RankMover[]; alerts:Alert[]; /** 询盘口径：leads = 真实线索记录；ga4 = 尚无线索记录时回退到 GA4 generate_lead。 */ leadsSource:"leads"|"ga4"; currency:string; dataState:"waiting_for_connection"|"connected"; };