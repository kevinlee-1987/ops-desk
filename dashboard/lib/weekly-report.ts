import "server-only";
import db, { initializeDatabase } from "@/lib/db";
import { UNKNOWN } from "@/lib/leads";
import { comparisonWindows, dayEnd, dayStart } from "@/lib/dates";
import type { ReportMetric, ReportTodo, WeeklyReport } from "@/lib/types";

/**
 * 规则型周报：所有结论都由本文件里可读的规则算出，不经过任何模型。
 * 每条结论都带上它用的原始数字，方便人工复核 —— 这正是 PRD 要的「可审阅」。
 */



const pct = (value: number | null) => value === null ? "—" : (value >= 0 ? "+" : "") + Math.round(value * 1000) / 10 + "%";

export function getWeeklyReport(siteId: string, weeks = 1): WeeklyReport | null {
  initializeDatabase();
  const site = db.prepare("SELECT id,name,currency,target_country,timezone,response_sla_hours FROM sites WHERE id=?").get(siteId) as { id: string; name: string; currency: string; target_country: string; timezone: string; response_sla_hours: number } | undefined;
  if (!site) return null;
  // 周报的周期边界同样按站点时区切
  const range = comparisonWindows(weeks * 7, site.timezone);
  const slaHours = Number(site.response_sla_hours ?? 24);

  const sum = (table: string, column: string, from: string, to: string, dateColumn = "date") =>
    Number((db.prepare("SELECT COALESCE(SUM(" + column + "),0) AS value FROM " + table + " WHERE site_id=? AND " + dateColumn + ">=? AND " + dateColumn + "<=?").get(siteId, from, to) as { value: number }).value);
  // 条件里的值一律走参数绑定：SQLite 把双引号当标识符，拼进 SQL 的中文字面量会被当成列名。
  const countLeads = (from: string, to: string, where = "", params: string[] = []) =>
    Number((db.prepare("SELECT COUNT(*) AS value FROM leads WHERE site_id=? AND created_at>=? AND created_at<=? " + where).get(siteId, dayStart(from), dayEnd(to), ...params) as { value: number }).value);
  const orderAmount = (from: string, to: string) =>
    Number((db.prepare("SELECT COALESCE(SUM(amount),0) AS value FROM orders WHERE site_id=? AND currency=? AND ordered_at>=? AND ordered_at<=?").get(siteId, site.currency, dayStart(from), dayEnd(to)) as { value: number }).value);
  const weightedPosition = (from: string, to: string) =>
    Number((db.prepare("SELECT CASE WHEN SUM(impressions)>0 THEN SUM(average_position*impressions)/SUM(impressions) ELSE 0 END AS value FROM gsc_daily_metrics WHERE site_id=? AND date>=? AND date<=?").get(siteId, from, to) as { value: number }).value);

  const delta = (current: number, previous: number) => previous > 0 ? (current - previous) / previous : null;
  const metric = (label: string, current: number, previous: number, unit = ""): ReportMetric => ({ label, current, previous, delta: delta(current, previous), unit });

  const metrics: ReportMetric[] = [
    metric("用户", sum("ga_daily_metrics", "users", range.start, range.end), sum("ga_daily_metrics", "users", range.previousStart, range.previousEnd)),
    metric("自然搜索点击", sum("gsc_daily_metrics", "clicks", range.start, range.end), sum("gsc_daily_metrics", "clicks", range.previousStart, range.previousEnd)),
    metric("展现", sum("gsc_daily_metrics", "impressions", range.start, range.end), sum("gsc_daily_metrics", "impressions", range.previousStart, range.previousEnd)),
    metric("询盘", countLeads(range.start, range.end), countLeads(range.previousStart, range.previousEnd)),
    metric("有效询盘", countLeads(range.start, range.end, "AND qualified=1"), countLeads(range.previousStart, range.previousEnd, "AND qualified=1")),
    metric("报价", countLeads(range.start, range.end, "AND stage IN ('quoted','ordered')"), countLeads(range.previousStart, range.previousEnd, "AND stage IN ('quoted','ordered')")),
    metric("订单金额", orderAmount(range.start, range.end), orderAmount(range.previousStart, range.previousEnd), site.currency),
  ];
  // 平均排名单独处理：数值变小才是变好，和其他指标方向相反。
  const position = weightedPosition(range.start, range.end);
  const previousPosition = weightedPosition(range.previousStart, range.previousEnd);

  const whatHappened: Array<{ title: string; items: string[] }> = [];

  // 1. 排名变化最大的关键词 —— 解释自然点击为什么涨或跌
  const snapshots = (db.prepare("SELECT DISTINCT snapshot_date AS date FROM gsc_query_window_metrics WHERE site_id=? AND window_days=28 ORDER BY snapshot_date DESC LIMIT 2").all(siteId) as Array<{ date: string }>).map((row) => String(row.date));
  if (snapshots.length === 2) {
    const movers = (db.prepare("SELECT c.query,SUM(c.impressions) AS impressions,SUM(c.average_position*c.impressions)/NULLIF(SUM(c.impressions),0) AS position,SUM(p.average_position*p.impressions)/NULLIF(SUM(p.impressions),0) AS previousPosition FROM gsc_query_window_metrics c JOIN gsc_query_window_metrics p ON p.site_id=c.site_id AND p.query=c.query AND p.window_days=c.window_days AND p.snapshot_date=? WHERE c.snapshot_date=? AND c.window_days=28 AND c.site_id=? GROUP BY c.query HAVING SUM(c.impressions)>=5 ORDER BY c.query ASC").all(snapshots[1], snapshots[0], siteId) as Array<{ query: string; impressions: number; position: number; previousPosition: number }>)
      .map((row) => ({ query: String(row.query), impressions: Number(row.impressions), change: Number(row.position) - Number(row.previousPosition), position: Number(row.position) }))
      .filter((row) => Math.abs(row.change) >= 2);
    const down = movers.filter((row) => row.change > 0).sort((a, b) => b.change - a.change).slice(0, 5);
    const up = movers.filter((row) => row.change < 0).sort((a, b) => a.change - b.change).slice(0, 5);
    const items: string[] = [];
    for (const row of down) items.push("「" + row.query + "」排名下降 " + row.change.toFixed(1) + " 位，现在第 " + row.position.toFixed(1) + " 位，" + row.impressions + " 次展现。");
    for (const row of up) items.push("「" + row.query + "」排名上升 " + Math.abs(row.change).toFixed(1) + " 位，现在第 " + row.position.toFixed(1) + " 位。");
    if (items.length) whatHappened.push({ title: "关键词排名变化", items });
  }

  // 2. 渠道增减 —— 说明流量结构变了没有
  const channelNow = new Map((db.prepare("SELECT channel,SUM(users) AS users FROM ga_channel_metrics WHERE site_id=? AND date>=? AND date<=? GROUP BY channel ORDER BY SUM(users) DESC, channel ASC").all(siteId, range.start, range.end) as Array<{ channel: string; users: number }>).map((row) => [String(row.channel), Number(row.users)]));
  const channelBefore = new Map((db.prepare("SELECT channel,SUM(users) AS users FROM ga_channel_metrics WHERE site_id=? AND date>=? AND date<=? GROUP BY channel ORDER BY SUM(users) DESC, channel ASC").all(siteId, range.previousStart, range.previousEnd) as Array<{ channel: string; users: number }>).map((row) => [String(row.channel), Number(row.users)]));
  const channelItems: string[] = [];
  for (const [channel, users] of Array.from(channelNow.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6)) {
    const before = channelBefore.get(channel) ?? 0;
    if (before === 0 && users === 0) continue;
    const change = delta(users, before);
    if (change !== null && Math.abs(change) < 0.2) continue;
    channelItems.push(channel + "：" + users + " 用户（上期 " + before + "，" + pct(change) + "）。");
  }
  if (channelItems.length) whatHappened.push({ title: "渠道变化", items: channelItems });

  // 3. 询盘归因去向 —— 哪些渠道/国家在真正带来询盘
  const leadChannels = db.prepare("SELECT COALESCE(NULLIF(TRIM(channel),''),?) AS label,COUNT(*) AS leads,SUM(CASE WHEN qualified=1 THEN 1 ELSE 0 END) AS qualified FROM leads WHERE site_id=? AND created_at>=? AND created_at<=? GROUP BY label ORDER BY leads DESC, label ASC LIMIT 5").all(UNKNOWN, siteId, dayStart(range.start), dayEnd(range.end)) as Array<{ label: string; leads: number; qualified: number }>;
  if (leadChannels.length) {
    whatHappened.push({ title: "询盘来源", items: leadChannels.map((row) => String(row.label) + "：" + row.leads + " 条询盘，其中有效 " + row.qualified + " 条。" + (String(row.label) === UNKNOWN ? "（未归因，单列不摊入其他渠道）" : "")) });
  }

  const todos: ReportTodo[] = [];
  const addTodo = (priority: "high" | "medium" | "low", text: string, evidence: string) => todos.push({ priority, text, evidence });

  // 待办 1：超过 SLA 还没回的询盘
  // ORDER BY 补 id ASC：同一次导入的多条线索 created_at 可能完全相同，
  // 并列时取哪 10 条由引擎定。
  const overdue = db.prepare("SELECT name,company,email,created_at AS createdAt FROM leads WHERE site_id=? AND first_response_at IS NULL AND responded=0 AND (julianday('now')-julianday(created_at))*24 > ? ORDER BY created_at ASC, id ASC LIMIT 10").all(siteId, slaHours) as Array<{ name: string | null; company: string | null; email: string | null; createdAt: string }>;
  for (const row of overdue) {
    const hours = Math.round((Date.now() - new Date(row.createdAt).getTime()) / 3600000);
    addTodo("high", "回复 " + (row.company || row.name || row.email || "未具名询盘") + " 的询盘。", "已等待 " + hours + " 小时，SLA 目标 " + slaHours + " 小时。");
  }

  // 待办 2：排名下滑最狠的词
  if (previousPosition > 0 && position - previousPosition >= 3) {
    addTodo("high", "排查自然排名整体下滑。", "平均排名从 " + previousPosition.toFixed(1) + " 降到 " + position.toFixed(1) + " 位。");
  }

  // 待办 3：同步失败
  const failed = db.prepare("SELECT source,error_message AS error FROM sync_runs r WHERE site_id=? AND status='failed' AND started_at=(SELECT MAX(started_at) FROM sync_runs WHERE site_id=r.site_id AND source=r.source) ORDER BY r.source ASC").all(siteId) as Array<{ source: string; error: string | null }>;
  for (const row of failed) addTodo("high", "修复 " + String(row.source).toUpperCase() + " 同步。", (row.error ?? "未知错误").slice(0, 120));

  // 待办 4：机会清单里最靠前的几条（有有效询盘却无页面 > 排名 4-20）
  const catalogGaps = db.prepare("SELECT k.keyword,COUNT(l.id) AS leads FROM keyword_catalog k JOIN leads l ON LOWER(TRIM(l.keyword))=k.keyword AND l.site_id=k.site_id AND l.qualified=1 WHERE k.site_id=? AND k.content_status='missing' GROUP BY k.keyword ORDER BY leads DESC, k.keyword ASC LIMIT 3").all(siteId) as Array<{ keyword: string; leads: number }>;
  for (const row of catalogGaps) addTodo("medium", "为「" + String(row.keyword) + "」建目标页。", "已带来 " + row.leads + " 条有效询盘，但站上没有页面在排名。");

  // 待办 5：有流量但零询盘的页面
  const deadPages = db.prepare("SELECT page_path AS path,SUM(page_views) AS views FROM ga_page_metrics WHERE site_id=? AND date>=? AND date<=? GROUP BY page_path HAVING views>=50 ORDER BY views DESC, page_path ASC LIMIT 3").all(siteId, range.start, range.end) as Array<{ path: string; views: number }>;
  const pagesWithLeads = new Set((db.prepare("SELECT DISTINCT landing_page AS page FROM leads WHERE site_id=? AND landing_page IS NOT NULL").all(siteId) as Array<{ page: string }>).map((row) => String(row.page).replace(/^https?:\/\/[^/]+/, "")));
  for (const row of deadPages) {
    if (pagesWithLeads.has(String(row.path))) continue;
    addTodo("medium", "检查 " + String(row.path) + " 的询盘入口。", row.views + " 次浏览但零询盘。");
  }

  // 数据完整性：结论建立在什么数据上，必须说清楚
  // 时间与数字的格式**必须钉死**，不能吃运行环境的默认值：
  //   - 同步时间原来走 toLocaleString("zh-CN") 不带 timeZone，用的是**宿主机时区**。
  //     既不是站点时区也不是 UTC —— 同一份数据在开发机和容器里会显示不同的时间。
  //     现在钉到站点时区（跟窗口边界同一个口径）。
  //   - 指标数字原来走 toLocaleString() 不带 locale，用的是 Node 进程的默认 ICU。
  //     一份中文周报里的千分位格式由部署环境决定，这不该由环境说了算。钉成 en-US。
  const dataQuality: string[] = [];
  const lastSync = db.prepare("SELECT source,MAX(finished_at) AS finishedAt FROM sync_runs WHERE site_id=? AND status='success' GROUP BY source ORDER BY source ASC").all(siteId) as Array<{ source: string; finishedAt: string | null }>;
  for (const row of lastSync) dataQuality.push(String(row.source).toUpperCase() + " 最近成功同步：" + (row.finishedAt ? new Date(String(row.finishedAt)).toLocaleString("zh-CN", { timeZone: site.timezone }) : "无"));
  const totalLeads = countLeads(range.start, range.end);
  const unknownLeads = countLeads(range.start, range.end, "AND (channel=? OR channel IS NULL)", [UNKNOWN]);
  if (totalLeads > 0) dataQuality.push("询盘归因：" + (totalLeads - unknownLeads) + "/" + totalLeads + " 条可归因，" + unknownLeads + " 条未知（单列，未摊入任何渠道）。");
  else dataQuality.push("本周期没有询盘记录；「询盘」相关结论无数据支撑。");
  const unlinkedOrders = Number((db.prepare("SELECT COUNT(*) AS value FROM orders WHERE site_id=? AND lead_id IS NULL AND ordered_at>=? AND ordered_at<=?").get(siteId, dayStart(range.start), dayEnd(range.end)) as { value: number }).value);
  if (unlinkedOrders) dataQuality.push("有 " + unlinkedOrders + " 笔订单未能连回询盘，不参与渠道赢单率计算。");
  dataQuality.push("Google Trends 数据若存在，均为手动导入的官方 CSV，为相对热度，不等于搜索量。");

  const priorityLabel = { high: "高", medium: "中", low: "低" } as const;
  const lines: string[] = [];
  lines.push("# " + site.name + " 运营周报");
  lines.push("");
  lines.push("统计区间：" + range.start + " ~ " + range.end + "（对比 " + range.previousStart + " ~ " + range.previousEnd + "）");
  lines.push("");
  lines.push("## 核心指标");
  lines.push("");
  lines.push("| 指标 | 本期 | 上期 | 变化 |");
  lines.push("|---|---|---|---|");
  for (const row of metrics) lines.push("| " + row.label + " | " + row.current.toLocaleString("en-US") + (row.unit ? " " + row.unit : "") + " | " + row.previous.toLocaleString("en-US") + (row.unit ? " " + row.unit : "") + " | " + pct(row.delta) + " |");
  lines.push("| 平均排名 | " + (position ? position.toFixed(1) : "—") + " | " + (previousPosition ? previousPosition.toFixed(1) : "—") + " | " + (position && previousPosition ? (position < previousPosition ? "上升 " + (previousPosition - position).toFixed(1) + " 位" : "下降 " + (position - previousPosition).toFixed(1) + " 位") : "—") + " |");
  for (const section of whatHappened) {
    lines.push("");
    lines.push("## " + section.title);
    lines.push("");
    for (const item of section.items) lines.push("- " + item);
  }
  lines.push("");
  lines.push("## 待办");
  lines.push("");
  if (todos.length) for (const todo of todos) lines.push("- [" + priorityLabel[todo.priority as keyof typeof priorityLabel] + "] " + todo.text + "（" + todo.evidence + "）");
  else lines.push("- 本周期没有触发任何规则的待办。");
  lines.push("");
  lines.push("## 数据完整性");
  lines.push("");
  for (const item of dataQuality) lines.push("- " + item);
  lines.push("");
  lines.push("> 本周报由固定规则生成，未使用任何模型推断。每条结论后的括号即为它使用的原始数字。");

  return {
    siteName: site.name, periodStart: range.start, periodEnd: range.end,
    previousStart: range.previousStart, previousEnd: range.previousEnd,
    weeks, currency: site.currency, slaHours,
    metrics, position, previousPosition, whatHappened, todos, dataQuality,
    generatedAt: new Date().toISOString(), markdown: lines.join("\n"),
  };
}
