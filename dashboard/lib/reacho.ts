import "server-only";

import db, { initializeDatabase } from "@/lib/db";
import { toGa4Country } from "@/lib/countries";
import { beginImport, finishImport, upsertLead } from "@/lib/leads";

/**
 * Reacho-AI（OEM Sales Agent）只读连接器。
 *
 * 走它的 REST API 而不是直连 Postgres：不用暴露数据库、租户隔离由 Reacho 自己的
 * principal 保证、表结构变了也打不穿这里（deals 模块被整块砍过）。用的是 MCP 的
 * agent token（`rcho_` 开头），scope 只有 leads:read。
 *
 * 也没走它的 MCP 网关：那套工具是 `paginate(cap=50)` 且没有 offset，最多拿 50 条
 * 翻不了页 —— 给 agent 问答用的，不适合全量同步。REST 列表接口才有真正的分页。
 *
 * 只同步询盘。Reacho 里绝大多数客资是展会名录、Amazon 这类主动挖来的出站线索，
 * 混进来的话漏斗第一层会被撑大几十倍，转化率就没有意义了。判据是 `source` 字段
 * 恰好存的就是站点域名（elandbag.com），它同时解决了多站点归属。
 *
 * 报价与订单不同步：Reacho 线上这两张表目前是空的，等真开始录了再接。
 */
export type ReachoResult = { status: "success" | "needs_configuration" | "failed"; message: string; matched?: number };

/** Reacho 的成交轴 → 面板的简化 4 段。取最保守的等价阶段，不夸大进度。 */
const STAGE_MAP: Record<string, string> = {
  new: "inquiry", developing: "inquiry", replied: "inquiry", dormant: "inquiry", on_hold: "inquiry",
  inquiry: "qualified",
  quoted: "quoted", negotiating: "quoted", sampling: "quoted", proofing: "quoted", sample_confirmed: "quoted",
  ordered: "ordered", reordered: "ordered",
  lost: "lost",
};

type Prospect = {
  id: number; source: string | null; sales_stage: string; status: string | null;
  company_name: string | null; company_country: string | null; company_domain: string | null;
  company_industry: string | null; first_email: string | null; is_customer: boolean; email_count: number | null;
  created_at: string; updated_at: string | null;
};

const PER_PAGE = 200;
const MAX_PAGES = 50; // 一万条封顶，防止对面分页出问题时无限翻

export async function syncReacho(siteId: string): Promise<ReachoResult> {
  initializeDatabase();
  const base = process.env.REACHO_API_BASE?.replace(/\/+$/, "");
  const token = process.env.REACHO_API_TOKEN;
  if (!base || !token) {
    return { status: "needs_configuration", message: "Set REACHO_API_BASE and REACHO_API_TOKEN in .env to pull inquiries from Reacho-AI." };
  }
  const site = db.prepare("SELECT id,domain FROM sites WHERE id=?").get(siteId) as { id: string; domain: string } | undefined;
  if (!site) return { status: "failed", message: "Site not found." };
  const domain = site.domain.trim().toLowerCase();

  const run = beginImport(site.id, "reacho", "Reacho-AI inquiries");
  try {
    const prospects: Prospect[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const response = await fetch(base + "/api/v1/prospects?page=" + page + "&per_page=" + PER_PAGE, {
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error("Reacho API returned " + response.status + " on page " + page);
      const body = await response.json() as { items?: Prospect[]; total_pages?: number };
      const items = body.items ?? [];
      prospects.push(...items);
      if (items.length < PER_PAGE || (body.total_pages !== undefined && page >= body.total_pages)) break;
    }

    // 只要 source 正好是本站点域名的。其余（show-*、amazon、csv-import…）是出站开发线索，不属于网站漏斗。
    const inbound = prospects.filter((row) => (row.source ?? "").trim().toLowerCase() === domain);

    let created = 0;
    let updated = 0;
    for (const row of inbound) {
      const stage = STAGE_MAP[row.sales_stage] ?? "inquiry";
      const result = upsertLead(site.id, "reacho", {
        externalId: "reacho:prospect:" + row.id,
        createdAt: row.created_at,
        company: row.company_name,
        email: row.first_email,
        country: toGa4Country(row.company_country),
        productLine: row.company_industry,
        // 列表接口给得出「发过几封邮件」，给不出「第一封是什么时候发的」——
        // /interactions 没对 agent token 开放。所以只标记「回过了」，不编时间：
        // 否则要么误报超时未响应，要么让响应时长中位数变成假数字。
        responded: (row.email_count ?? 0) > 0,
        stage,
        // 渠道留空 —— Reacho 不带 UTM / 落地页 / 关键词，猜一个「Direct」会污染归因。
        // 归因逻辑会把它记成「未知」并单列，这是诚实的做法。
        raw: row,
      });
      if (result.status === "created") created += 1; else updated += 1;
    }

    finishImport(run, "success", { total: inbound.length, created, updated, failed: 0 }, []);
    return {
      status: "success",
      matched: inbound.length,
      message: "Reacho: " + inbound.length + " inquiries from " + domain + " (" + created + " new, " + updated + " updated), out of " + prospects.length + " prospects scanned.",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Reacho pull failed.";
    finishImport(run, "failed", { total: 0, created: 0, updated: 0, failed: 1 }, [{ row: 0, message }]);
    return { status: "failed", message };
  }
}
