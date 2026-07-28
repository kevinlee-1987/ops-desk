import "server-only";
import db, { initializeDatabase } from "@/lib/db";
import { UNKNOWN } from "@/lib/leads";
import { windowStart } from "@/lib/dates";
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
  const from = startDate(days) + "T00:00:00.000Z";
  const previousFrom = startDate(days * 2) + "T00:00:00.000Z";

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
      "FROM leads WHERE site_id IN (" + marks + ") AND created_at>=? GROUP BY label ORDER BY leads DESC LIMIT " + limit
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

  return {
    days,
    currency: target[0]?.currency ?? "USD",
    stages,
    previousInquiries,
    amountByCurrency,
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
