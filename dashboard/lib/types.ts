export type Site = { id:string; name:string; domain:string; ga4PropertyId:string|null; gscSiteUrl:string|null; currency:string; timezone:string; targetCountry:string; language:string; enabled:boolean; };
export type Alert = { id:string; siteName:string; severity:"warning"|"error"|"info"; message:string; createdAt:string; };
export type TrafficBreakdown = { label:string; users:number; sessions:number; pageViews:number; };
export type SeoBreakdown = { label:string; clicks:number; impressions:number; ctr:number; position:number; };
export type DailyTrend = { date:string; users:number; clicks:number; };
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
export type AiProvider = { id:string; name:string; protocol:"responses"|"chat_completions"|"deepseek"|"gemini"; endpoint:string; model:string; enabled:boolean; hasApiKey:boolean; };
export type AiAnalysis = { provider:string; model:string; content:string; generatedAt:string; };
export type DashboardSnapshot = { sites:Site[]; rangeDays:7|28|90; totals:{users7d:number; users28d:number; clicks7d:number; clicks28d:number; leads7d:number; orderAmount7d:number}; /** 相对上一等长周期的变化率；上期为 0 时为 null（百分比无意义）。 */ deltas:{users7d:number|null; users28d:number|null; clicks7d:number|null; clicks28d:number|null; leads7d:number|null; orderAmount7d:number|null}; trafficTrend:DailyTrend[]; trafficSources:TrafficBreakdown[]; events:EventBreakdown[]; landingPages:TrafficBreakdown[]; keywords:SeoBreakdown[]; seoPages:SeoBreakdown[]; countries:CountryBreakdown[]; sources:SourceBreakdown[]; queryPages:QueryPagePair[]; cannibalized:QueryPagePair[]; indexCoverage:IndexCoverage; risers:RankMover[]; fallers:RankMover[]; alerts:Alert[]; dataState:"waiting_for_connection"|"connected"; };