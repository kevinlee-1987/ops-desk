import "server-only";

import { randomUUID } from "node:crypto";
import { Client } from "pg";
import db, { initializeDatabase } from "@/lib/db";
import { beginImport, finishImport, upsertOrder } from "@/lib/leads";

/**
 * Reacho-AI（OEM Sales Agent）只读连接器。
 *
 * 为什么直连 Postgres 而不是走它的 REST API：Reacho 的后端服务不常驻，但它的
 * Postgres 容器是 24 小时在的；面板和它在同一台机器上，也就不需要管 token 续期。
 *
 * 代价是耦合了它的表结构（它还在迭代，deals 模块被整块砍过）。所以这里的约定是：
 * 任何查询失败都只让本连接器降级，绝不影响面板的 GA4 / GSC / 询盘主功能。
 * 本模块只执行 SELECT。
 */
export type ReachoResult = { status: "success" | "needs_configuration" | "failed"; message: string; matched?: number; orders?: number };

/** Reacho 的 11 段成交轴 → 面板的简化 4 段。取最靠前的等价阶段，不夸大进度。 */
const STAGE_MAP: Record<string, string> = {
  new: "inquiry", developing: "inquiry", replied: "inquiry",
  inquiry: "qualified",
  quoted: "quoted", negotiating: "quoted", sampling: "quoted", proofing: "quoted", sample_confirmed: "quoted",
  ordered: "ordered", reordered: "ordered",
  lost: "lost", on_hold: "inquiry",
};

export async function syncReacho(siteId: string): Promise<ReachoResult> {
  initializeDatabase();
  const connectionString = process.env.REACHO_DATABASE_URL;
  if (!connectionString) return { status: "needs_configuration", message: "Set REACHO_DATABASE_URL in .env to pull quotes and orders from Reacho-AI." };
  const site = db.prepare("SELECT id FROM sites WHERE id=?").get(siteId) as { id: string } | undefined;
  if (!site) return { status: "failed", message: "Site not found." };
  const tenantId = Number(process.env.REACHO_TENANT_ID ?? "1");

  const run = beginImport(site.id, "reacho", "Reacho-AI pull");
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
  try {
    await client.connect();

    // 每个 prospect 取一个可用邮箱（优先主联系人），这是回连面板询盘的唯一实用键。
    const stages = await client.query<{ prospect_id: number; email: string; sales_stage: string; updated_at: Date | null }>(
      `SELECT DISTINCT ON (LOWER(c.email))
              p.id AS prospect_id, LOWER(c.email) AS email, p.sales_stage, p.updated_at
         FROM prospects p
         JOIN contacts c ON c.prospect_id = p.id
        WHERE p.tenant_id = $1 AND c.email IS NOT NULL AND c.email <> ''
        ORDER BY LOWER(c.email), c.is_primary DESC, c.id ASC`,
      [tenantId],
    );

    const findLead = db.prepare("SELECT id,stage FROM leads WHERE site_id=? AND email=? ORDER BY created_at DESC LIMIT 1");
    const updateLead = db.prepare("UPDATE leads SET stage=?,qualified=?,reacho_prospect_id=?,updated_at=? WHERE id=?");
    const addEvent = db.prepare("INSERT INTO lead_stage_events (id,lead_id,from_stage,to_stage,occurred_at,source,note) VALUES (?,?,?,?,?,?,?)");
    const now = new Date().toISOString();
    let matched = 0;

    for (const row of stages.rows) {
      const lead = findLead.get(site.id, row.email) as { id: string; stage: string } | undefined;
      if (!lead) continue;
      const mapped = STAGE_MAP[row.sales_stage] ?? "inquiry";
      matched += 1;
      if (lead.stage === mapped) continue;
      updateLead.run(mapped, mapped === "inquiry" ? 0 : 1, row.prospect_id, now, lead.id);
      addEvent.run(randomUUID(), lead.id, lead.stage, mapped, (row.updated_at ?? new Date()).toISOString(), "reacho", "Reacho sales_stage=" + row.sales_stage);
    }

    // 订单：带上客户邮箱，让 upsertOrder 能按邮箱回连到询盘；连不上的会算作未归因订单。
    const orders = await client.query<{ id: number; order_no: string; customer_name: string; email: string | null; total_amount: string | null; currency: string; status: string; created_at: Date }>(
      `SELECT o.id, o.order_no, o.customer_name, LOWER(c.email) AS email,
              o.total_amount, o.currency, o.status, o.created_at
         FROM trade_orders o
         LEFT JOIN LATERAL (
              SELECT email FROM contacts
               WHERE prospect_id = o.prospect_id AND email IS NOT NULL AND email <> ''
               ORDER BY is_primary DESC, id ASC LIMIT 1
         ) c ON TRUE
        WHERE o.tenant_id = $1 AND o.status <> 'cancelled'`,
      [tenantId],
    );

    for (const order of orders.rows) {
      upsertOrder(site.id, "reacho", {
        externalId: "reacho:order:" + order.id,
        orderNo: order.order_no,
        customerName: order.customer_name,
        customerEmail: order.email,
        amount: order.total_amount === null ? 0 : Number(order.total_amount),
        currency: order.currency,
        status: order.status,
        orderedAt: order.created_at?.toISOString(),
      });
    }

    finishImport(run, "success", { total: stages.rows.length + orders.rows.length, created: orders.rows.length, updated: matched, failed: 0 }, []);
    return { status: "success", message: "Reacho: matched " + matched + " leads by email, pulled " + orders.rows.length + " orders.", matched, orders: orders.rows.length };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Reacho pull failed.";
    finishImport(run, "failed", { total: 0, created: 0, updated: 0, failed: 1 }, [{ row: 0, message }]);
    return { status: "failed", message };
  } finally {
    await client.end().catch(() => {});
  }
}
