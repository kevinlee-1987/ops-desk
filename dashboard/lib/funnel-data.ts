import "server-only";
import db, { initializeDatabase } from "@/lib/db";
import { UNKNOWN } from "@/lib/leads";
import { dayStart, windowStart } from "@/lib/dates";
import { getContactLabel, isContactChannel } from "@/lib/channel-label";
import type { FunnelBreakdown, FunnelSnapshot, FunnelStage, ImportRun } from "@/lib/types";



/**
 * 漏斗按「询盘创建时间」归入窗口，而不是按阶段发生时间 —— 这样每一层看的都是
 * 同一批询盘的推进结果，转化率才有意义（同期群口径）。
 */
export function getFunnelSnapshot(siteId: string | undefined, days: number): FunnelSnapshot {
  initializeDatabase();
  const sites = db.prepare("SELECT id,name,currency,timezone FROM sites ORDER BY created_at ASC").all() as Array<{ id: string; name: string; currency: string; timezone: string }>;
  const scoped = siteId ? sites.filter((site) => site.id === siteId) : sites;
  const target = scoped.length ? scoped : sites;
  const ids = target.map((site) => site.id);
  const marks = ids.map(() => "?").join(",") || "''";
  // 窗口按站点时区切，理由见 lib/dates.ts
  const zone = target[0]?.timezone ?? "UTC";
  const startDate = (n: number) => windowStart(n, zone);
  const from = dayStart(startDate(days));
  const previousFrom = dayStart(startDate(days * 2));

  const count = (where: string, params: string[] = []) =>
    Number((db.prepare("SELECT COUNT(*) AS value FROM leads WHERE site_id IN (" + marks + ") AND created_at>=? " + where).get(...ids, from, ...params) as { value: number }).value);

  const inquiries = count("");
  const qualified = count("AND qualified=1");
  const quoted = count("AND stage IN ('quoted','ordered')");
  const ordered = count("AND stage='ordered'");

  // 上一等长周期，用来判断转化率是在改善还是恶化
  const previous = (where: string) =>
    Number((db.prepare("SELECT COUNT(*) AS value FROM leads WHERE site_id IN (" + marks + ") AND created_at>=? AND created_at<? " + where).get(...ids, previousFrom, from) as { value: number }).value);
  const previousInquiries = previous("");

  const stages: FunnelStage[] = [
    { key: "inquiry", label: "询盘", count: inquiries, rate: 1 },
    { key: "qualified", label: "有效询盘", count: qualified, rate: inquiries ? qualified / inquiries : 0 },
    { key: "quoted", label: "报价", count: quoted, rate: qualified ? quoted / qualified : 0 },
    { key: "ordered", label: "订单", count: ordered, rate: quoted ? ordered / quoted : 0 },
  ];

  // 订单金额按币种分组。不做汇率换算 —— 面板不该替业务凭空定一个汇率。
  const amountByCurrency = (db.prepare("SELECT currency,COALESCE(SUM(amount),0) AS amount,COUNT(*) AS orders FROM orders WHERE site_id IN (" + marks + ") AND ordered_at>=? GROUP BY currency ORDER BY amount DESC").all(...ids, from) as Array<{ currency: string; amount: number; orders: number }>)
    .map((row) => ({ currency: String(row.currency), amount: Number(row.amount), orders: Number(row.orders) }));

  // 各维度拆解。COALESCE + NULLIF 把空值统一并进「未知」，绝不静默摊到已归因的行里。
  const breakdown = (column: string, limit = 12): FunnelBreakdown[] =>
    (db.prepare(
      "SELECT COALESCE(NULLIF(TRIM(" + column + "),''),?) AS label," +
      "COUNT(*) AS leads," +
      "SUM(CASE WHEN qualified=1 THEN 1 ELSE 0 END) AS qualified," +
      "SUM(CASE WHEN stage IN ('quoted','ordered') THEN 1 ELSE 0 END) AS quoted," +
      "SUM(CASE WHEN stage='ordered' THEN 1 ELSE 0 END) AS ordered " +
      // 次级键 label ASC 是刻意加的：原来只写 ORDER BY leads DESC，并列行的先后由引擎
      // 自己定 —— 而这里带 LIMIT，并列时不只是顺序变，**取到哪几行**都会变。
      // 实测 90 天窗口下有 8 个国家并列 leads=1，卡在 LIMIT 12 的边界上。
      "FROM leads WHERE site_id IN (" + marks + ") AND created_at>=? GROUP BY label ORDER BY leads DESC, label ASC LIMIT " + limit
    ).all(UNKNOWN, ...ids, from) as Array<Record<string, unknown>>)
      .map((row) => ({
        label: String(row.label),
        leads: Number(row.leads),
        qualified: Number(row.qualified),
        quoted: Number(row.quoted),
        ordered: Number(row.ordered),
        isUnknown: String(row.label) === UNKNOWN,
      }));

  // 首次响应时长中位数（小时）。中位数比平均值抗离群 —— 一条隔了两周才回的询盘
  // 不该把整体响应水平拉成灾难。
  const responseHours = (db.prepare("SELECT (julianday(first_response_at)-julianday(created_at))*24 AS hours FROM leads WHERE site_id IN (" + marks + ") AND created_at>=? AND first_response_at IS NOT NULL ORDER BY hours").all(...ids, from) as Array<{ hours: number }>)
    .map((row) => Number(row.hours)).filter((value) => Number.isFinite(value) && value >= 0);
  const medianResponseHours = responseHours.length
    ? (responseHours.length % 2 ? responseHours[(responseHours.length - 1) / 2] : (responseHours[responseHours.length / 2 - 1] + responseHours[responseHours.length / 2]) / 2)
    : null;
  // 「已回过但不知何时回的」不算待响应 —— 从 CRM 同步的线索拿不到首次响应时间。
  const awaitingResponse = count("AND first_response_at IS NULL AND responded=0");

  // 归因质量：未知渠道的询盘、以及连不上任何询盘的订单，都必须单独可见。
  const unknownChannelLeads = count("AND (channel=? OR channel IS NULL OR TRIM(channel)='')", [UNKNOWN]);
  const unlinkedOrders = Number((db.prepare("SELECT COUNT(*) AS value FROM orders WHERE site_id IN (" + marks + ") AND ordered_at>=? AND lead_id IS NULL").get(...ids, from) as { value: number }).value);

  const imports = (db.prepare("SELECT id,site_id AS siteId,kind,status,label,started_at AS startedAt,finished_at AS finishedAt,total_rows AS totalRows,created_rows AS createdRows,updated_rows AS updatedRows,failed_rows AS failedRows,error_report AS errorReport FROM data_import_runs WHERE site_id IN (" + marks + ") ORDER BY started_at DESC LIMIT 10").all(...ids) as Array<Record<string, unknown>>)
    .map((row): ImportRun => ({
      id: String(row.id), kind: String(row.kind), status: String(row.status), label: row.label ? String(row.label) : null,
      startedAt: String(row.startedAt), finishedAt: row.finishedAt ? String(row.finishedAt) : null,
      totalRows: Number(row.totalRows), createdRows: Number(row.createdRows), updatedRows: Number(row.updatedRows), failedRows: Number(row.failedRows),
      errors: row.errorReport ? (JSON.parse(String(row.errorReport)) as Array<{ row: number; message: string }>).slice(0, 5) : [],
    }));

  /**
   * 联系意图：买家点了 WhatsApp / Messenger 这类外链准备联系你。
   *
   * 它和上面的漏斗**不是同一批人**，所以单列而不是并进 stages —— 一个人可能点两次，
   * 也可能点完不联系，两边加起来没有意义。
   *
   * 放进漏斗页而不是只留在流量页，是因为在 elandbag 上它目前是**唯一**端到端可归因
   * 的转化信号：2026-08-12 实测 18 条询盘里 15 条来自 CRM（Reacho 的 prospect 接口
   * 一个归因字段都没有），网站表单自 8/5 上线只收到过自己人的测试。渠道 ROI 的问题
   * 只能靠这里回答，把它埋在流量页下面等于让人用「未知来源 83%」去做决策。
   *
   * 只统计 isContactChannel 的域名：点进 Facebook 主页是浏览，点 wa.me 是要开口谈。
   */
  const contactIntent = (() => {
    const rows = db.prepare("SELECT channel,link_domain AS domain,SUM(events) AS events,SUM(users) AS users FROM ga_outbound_clicks WHERE site_id IN (" + marks + ") AND date>=? GROUP BY channel,link_domain ORDER BY channel ASC,link_domain ASC").all(...ids, startDate(days)) as Array<{ channel: string; domain: string; events: number; users: number }>;
    const byChannel = new Map<string, { channel: string; events: number; users: number; contacts: Set<string> }>();
    for (const row of rows) {
      if (!isContactChannel(String(row.domain))) continue;
      const key = String(row.channel);
      const current = byChannel.get(key) ?? { channel: key, events: 0, users: 0, contacts: new Set<string>() };
      current.events += Number(row.events);
      current.users += Number(row.users);
      current.contacts.add(getContactLabel(String(row.domain)));
      byChannel.set(key, current);
    }
    const list = Array.from(byChannel.values()).map((row) => ({ channel: row.channel, events: row.events, users: row.users, contacts: Array.from(row.contacts).sort() }));
    const total = list.reduce((sum, row) => sum + row.events, 0);
    // share 按点击次数算，与 events 同口径；总数为 0 时给 0 而不是 NaN。
    return list.map((row) => ({ ...row, share: total ? row.events / total : 0 })).sort((a, b) => b.events - a.events);
  })();

  return {
    days,
    currency: target[0]?.currency ?? "USD",
    stages,
    previousInquiries,
    amountByCurrency,
    contactIntent,
    channels: breakdown("channel"),
    keywords: breakdown("keyword"),
    landingPages: breakdown("landing_page"),
    countries: breakdown("country"),
    productLines: breakdown("product_line"),
    owners: breakdown("owner"),
    medianResponseHours,
    awaitingResponse,
    unknownChannelLeads,
    unlinkedOrders,
    imports,
    hasData: inquiries > 0 || amountByCurrency.length > 0,
  };
}
