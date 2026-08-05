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

type ExistingLead = {
  id: string;
  stage: string;
  utm_source: string | null;
  utm_medium: string | null;
  referrer: string | null;
  landing_page: string | null;
};

const SELECT_EXISTING = "SELECT id,stage,utm_source,utm_medium,referrer,landing_page FROM leads";

/**
 * 找出这条投递对应的既有询盘，三级：本源的 external_id → 别名 → 同站点同邮箱。
 *
 * 第三级是关键：同一个客户会从两条路进来 —— 网站表单落进 D1（带 UTM、落地页），
 * 销售把他录进 Reacho（带阶段、成交进度）。两边的 external_id 天然不同，只按
 * external_id 认的话漏斗第一层会凭空翻倍，而「询盘数」正是转化率的分母。
 *
 * 认领成功时记一条别名，下次同步就能直接命中，不必再依赖邮箱比对。
 */
function resolveExisting(siteId: string, externalId: string, email: string | null): { row: ExistingLead; viaAlias: boolean } | null {
  const direct = db.prepare(SELECT_EXISTING + " WHERE site_id=? AND external_id=?").get(siteId, externalId) as ExistingLead | undefined;
  if (direct) return { row: direct, viaAlias: false };

  const alias = db.prepare("SELECT lead_id FROM lead_aliases WHERE site_id=? AND external_id=?").get(siteId, externalId) as { lead_id: string } | undefined;
  if (alias) {
    const row = db.prepare(SELECT_EXISTING + " WHERE id=?").get(alias.lead_id) as ExistingLead | undefined;
    if (row) return { row, viaAlias: false };
  }

  if (!email) return null;
  // 最早的那条，让合并后的创建时间落在客户第一次找上门的时刻，而不是被录进 CRM 的时刻。
  const byEmail = db.prepare(SELECT_EXISTING + " WHERE site_id=? AND email=? ORDER BY created_at LIMIT 1").get(siteId, email) as ExistingLead | undefined;
  return byEmail ? { row: byEmail, viaAlias: true } : null;
}

/**
 * 幂等写入：同一 (site_id, external_id) 重复投递只会更新，不会新增。
 * 阶段变化会额外落一条 lead_stage_events，保留阶段历史（PRD 要求可回溯）。
 */
export function upsertLead(siteId: string, sourceSystem: string, input: LeadInput): UpsertResult {
  initializeDatabase();
  const now = new Date().toISOString();
  const externalId = text(input.externalId) ?? fingerprint(siteId, input);
  const qualified = Boolean(input.qualified);
  const email = text(input.email)?.toLowerCase() ?? null;
  const resolved = resolveExisting(siteId, externalId, email);
  const existing = resolved?.row;
  const leadId = existing?.id ?? randomUUID();

  // 渠道按**合并后**的字段算，不是只按这次投递带来的字段。
  // 下面的 UPDATE 对归因字段一律 COALESCE（新值为空时保留旧值），channel 却是直接
  // 覆盖 —— 不这样算的话，Reacho 那边一次不带任何 UTM 的同步，就会把网站表单辛苦
  // 采到的「AI 助手」冲成「未知」。
  const channel = attributeChannel({
    utmSource: text(input.utmSource) ?? existing?.utm_source,
    utmMedium: text(input.utmMedium) ?? existing?.utm_medium,
    referrer: text(input.referrer) ?? existing?.referrer,
    landingPage: text(input.landingPage) ?? existing?.landing_page,
  });

  /**
   * 「没说阶段」和「阶段是 inquiry」是两回事。
   *
   * 网站表单那类来源根本不知道成交进度，它们投递的每一条都是新询盘；把那当成一次
   * 阶段声明的话，一条已经在 CRM 里推进到「有效询盘」的线索，会被一次例行的网站
   * 同步打回「询盘」—— 漏斗第二层就这么凭空少一条。生产上真发生过（2026-08-05，
   * roni@virtueculture.com 被 D1 同步从 qualified 打回 inquiry）。
   *
   * 所以只有投递方明确写了阶段才采信；没写就保留既有阶段，新建时才落到默认值。
   */
  const declaredStage = text(input.stage);
  const stage: Stage = declaredStage
    ? normalizeStage(declaredStage, qualified)
    : (existing?.stage as Stage | undefined) ?? normalizeStage(null, qualified);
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

  // 按邮箱认领来的，记下别名：下次同步直接命中，不再依赖邮箱比对（客户改邮箱、
  // 或销售在 CRM 里填了另一个联系人，都会让邮箱这条线断掉）。
  if (resolved?.viaAlias) {
    db.prepare("INSERT OR IGNORE INTO lead_aliases (site_id,external_id,lead_id,source_system,created_at) VALUES (?,?,?,?,?)")
      .run(siteId, externalId, leadId, sourceSystem, now);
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
