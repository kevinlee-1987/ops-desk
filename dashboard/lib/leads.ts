import "server-only";

import { createHash, randomUUID } from "node:crypto";
import db, { initializeDatabase } from "@/lib/db";

// 归因与阶段规范化已抽到 lib/attribution.ts —— 那是个无副作用的纯模块，可被单元测试直接加载。
export { STAGES, STAGE_ORDER, UNKNOWN, attributeChannel, normalizeStage, isQualified } from "@/lib/attribution";
import { attributeChannel, isQualified, normalizeStage, type Stage } from "@/lib/attribution";
export type { Stage };

export type LeadInput = {
  externalId?: string | null;
  createdAt?: string | null;
  name?: string | null;
  email?: string | null;
  company?: string | null;
  phone?: string | null;
  country?: string | null;
  message?: string | null;
  landingPage?: string | null;
  referrer?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  keyword?: string | null;
  productLine?: string | null;
  owner?: string | null;
  stage?: string | null;
  qualified?: boolean | null;
  estimatedAmount?: number | null;
  currency?: string | null;
  firstResponseAt?: string | null;
  /** 已经回复过，但可能不知道具体时间（例如从 CRM 同步）。 */
  responded?: boolean | null;
  raw?: unknown;
};

const text = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length ? trimmed.slice(0, 2000) : null;
};




/** 没有外部 ID 时用内容指纹兜底，让同一条询盘重复投递/重复导入不会变成两条。 */
function fingerprint(siteId: string, input: LeadInput): string {
  const parts = [siteId, text(input.email) ?? "", text(input.createdAt) ?? "", text(input.message)?.slice(0, 200) ?? "", text(input.name) ?? ""];
  return "fp_" + createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 24);
}

function normalizeDate(value: string | null): string {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}


export type UpsertResult = { status: "created" | "updated"; leadId: string };

/**
 * 幂等写入：同一 (site_id, external_id) 重复投递只会更新，不会新增。
 * 阶段变化会额外落一条 lead_stage_events，保留阶段历史（PRD 要求可回溯）。
 */
export function upsertLead(siteId: string, sourceSystem: string, input: LeadInput): UpsertResult {
  initializeDatabase();
  const now = new Date().toISOString();
  const externalId = text(input.externalId) ?? fingerprint(siteId, input);
  const qualified = Boolean(input.qualified);
  const stage = normalizeStage(text(input.stage), qualified);
  const channel = attributeChannel({ utmSource: input.utmSource, utmMedium: input.utmMedium, referrer: input.referrer });
  const existing = db.prepare("SELECT id,stage FROM leads WHERE site_id=? AND external_id=?").get(siteId, externalId) as { id: string; stage: string } | undefined;
  const leadId = existing?.id ?? randomUUID();
  // 只有投递方明确带了时间才用它；否则新建时取当前时间、重复投递时保留原值，
  // 不能让一次重投把询盘的创建时间挪到今天（那会把它挪进错误的统计窗口）。
  const providedCreatedAt = text(input.createdAt) ? normalizeDate(text(input.createdAt)) : null;
  const values = [
    siteId, externalId, sourceSystem, providedCreatedAt,
    text(input.name), text(input.email)?.toLowerCase() ?? null, text(input.company), text(input.phone), text(input.country),
    text(input.message), text(input.landingPage), text(input.referrer),
    text(input.utmSource), text(input.utmMedium), text(input.utmCampaign), text(input.utmTerm), text(input.utmContent),
    channel, text(input.keyword), text(input.productLine), text(input.owner),
    // 阶段已经推进到报价/下单，就一定是有效询盘 —— 否则漏斗会出现下一层比上一层还大。
    stage, isQualified(stage, qualified) ? 1 : 0,
    input.estimatedAmount ?? null, text(input.currency)?.toUpperCase() ?? "USD", text(input.firstResponseAt) ? normalizeDate(text(input.firstResponseAt)) : null,
    input.responded || text(input.firstResponseAt) ? 1 : 0,
    input.raw === undefined ? null : JSON.stringify(input.raw).slice(0, 20000),
  ];

  if (existing) {
    db.prepare("UPDATE leads SET source_system=?,created_at=COALESCE(?,created_at),name=COALESCE(?,name),email=COALESCE(?,email),company=COALESCE(?,company),phone=COALESCE(?,phone),country=COALESCE(?,country),message=COALESCE(?,message),landing_page=COALESCE(?,landing_page),referrer=COALESCE(?,referrer),utm_source=COALESCE(?,utm_source),utm_medium=COALESCE(?,utm_medium),utm_campaign=COALESCE(?,utm_campaign),utm_term=COALESCE(?,utm_term),utm_content=COALESCE(?,utm_content),channel=?,keyword=COALESCE(?,keyword),product_line=COALESCE(?,product_line),owner=COALESCE(?,owner),stage=?,qualified=?,estimated_amount=COALESCE(?,estimated_amount),currency=?,first_response_at=COALESCE(?,first_response_at),responded=MAX(responded,?),raw_json=COALESCE(?,raw_json),updated_at=? WHERE id=?")
      .run(...values.slice(2), now, leadId);
  } else {
    db.prepare("INSERT INTO leads (id,site_id,external_id,source_system,created_at,name,email,company,phone,country,message,landing_page,referrer,utm_source,utm_medium,utm_campaign,utm_term,utm_content,channel,keyword,product_line,owner,stage,qualified,estimated_amount,currency,first_response_at,responded,raw_json,imported_at,updated_at) VALUES (" + new Array(31).fill("?").join(",") + ")")
      .run(leadId, ...values.map((value, position) => position === 3 ? (value ?? now) : value), now, now);
  }

  if (!existing || existing.stage !== stage) {
    db.prepare("INSERT INTO lead_stage_events (id,lead_id,from_stage,to_stage,occurred_at,source,note) VALUES (?,?,?,?,?,?,?)")
      .run(randomUUID(), leadId, existing?.stage ?? null, stage, now, sourceSystem, null);
  }
  return { status: existing ? "updated" : "created", leadId };
}

export type OrderInput = { externalId?: string | null; orderNo?: string | null; customerName?: string | null; customerEmail?: string | null; amount?: number | null; currency?: string | null; status?: string | null; orderedAt?: string | null; raw?: unknown };

/** 订单同样幂等。lead_id 按邮箱回连到询盘；连不上就留空，在漏斗里算作「未归因订单」。 */
export function upsertOrder(siteId: string, sourceSystem: string, input: OrderInput): UpsertResult {
  initializeDatabase();
  const now = new Date().toISOString();
  const email = text(input.customerEmail)?.toLowerCase() ?? null;
  const externalId = text(input.externalId) ?? text(input.orderNo) ?? "fp_" + createHash("sha1").update([siteId, email ?? "", text(input.orderedAt) ?? "", String(input.amount ?? "")].join("|")).digest("hex").slice(0, 24);
  const linked = email ? db.prepare("SELECT id FROM leads WHERE site_id=? AND email=? ORDER BY created_at DESC LIMIT 1").get(siteId, email) as { id: string } | undefined : undefined;
  const existing = db.prepare("SELECT id FROM orders WHERE site_id=? AND external_id=?").get(siteId, externalId) as { id: string } | undefined;
  const id = existing?.id ?? randomUUID();
  const row = [linked?.id ?? null, text(input.orderNo), text(input.customerName), email, Number.isFinite(Number(input.amount)) ? Number(input.amount) : 0, text(input.currency)?.toUpperCase() ?? "USD", text(input.status) ?? "confirmed", normalizeDate(text(input.orderedAt)), sourceSystem, input.raw === undefined ? null : JSON.stringify(input.raw).slice(0, 20000)];
  if (existing) {
    db.prepare("UPDATE orders SET lead_id=COALESCE(?,lead_id),order_no=COALESCE(?,order_no),customer_name=COALESCE(?,customer_name),customer_email=COALESCE(?,customer_email),amount=?,currency=?,status=?,ordered_at=?,source_system=?,raw_json=COALESCE(?,raw_json),updated_at=? WHERE id=?").run(...row, now, id);
  } else {
    db.prepare("INSERT INTO orders (id,site_id,external_id,lead_id,order_no,customer_name,customer_email,amount,currency,status,ordered_at,source_system,raw_json,imported_at,updated_at) VALUES (" + new Array(15).fill("?").join(",") + ")").run(id, siteId, externalId, ...row, now, now);
  }
  return { status: existing ? "updated" : "created", leadId: id };
}

export function beginImport(siteId: string, kind: string, label: string | null) {
  initializeDatabase();
  const id = randomUUID();
  db.prepare("INSERT INTO data_import_runs (id,site_id,kind,status,label,started_at) VALUES (?,?,?,?,?,?)").run(id, siteId, kind, "running", label, new Date().toISOString());
  return id;
}

export function finishImport(id: string, status: "success" | "partial" | "failed", counts: { total: number; created: number; updated: number; failed: number }, errors: Array<{ row: number; message: string }>) {
  db.prepare("UPDATE data_import_runs SET status=?,finished_at=?,total_rows=?,created_rows=?,updated_rows=?,failed_rows=?,error_report=? WHERE id=?")
    .run(status, new Date().toISOString(), counts.total, counts.created, counts.updated, counts.failed, errors.length ? JSON.stringify(errors.slice(0, 200)) : null, id);
}
