import { NextResponse } from "next/server";
import db, { initializeDatabase } from "@/lib/db";
import { beginImport, finishImport, upsertLead, type LeadInput } from "@/lib/leads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 表单询盘接收端。面板本身只绑 127.0.0.1，所以这个端点默认只有本机/tailnet 可达；
 * 一旦被反代到公网，没有密钥就等于把写库权限开给所有人 —— 因此密钥是硬要求，
 * 没配置时直接拒绝，而不是「没配就放行」。
 */
function authorized(request: Request, url: URL) {
  const secret = process.env.OPS_DESK_WEBHOOK_SECRET;
  if (!secret) return { ok: false, status: 503, message: "Set OPS_DESK_WEBHOOK_SECRET in .env before using the webhook." };
  const provided = request.headers.get("x-ops-desk-secret") ?? url.searchParams.get("secret") ?? "";
  if (provided !== secret) return { ok: false, status: 401, message: "Invalid webhook secret." };
  return { ok: true, status: 200, message: "" };
}

const pick = (source: Record<string, unknown>, keys: string[]): string | null => {
  for (const key of keys) {
    const match = Object.keys(source).find((candidate) => candidate.toLowerCase().replace(/[\s_-]/g, "") === key);
    if (match === undefined) continue;
    const value = source[match];
    if (value === null || value === undefined) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return null;
};

/** 兼容自建表单和 Formspree：Formspree 会把字段原样转发，并带 _replyto / _subject 等下划线字段。 */
export function mapPayload(payload: Record<string, unknown>): LeadInput {
  const nested = payload.data && typeof payload.data === "object" ? payload.data as Record<string, unknown> : null;
  const source = nested ? { ...payload, ...nested } : payload;
  return {
    externalId: pick(source, ["id", "submissionid", "_id", "eventid"]),
    createdAt: pick(source, ["createdat", "submittedat", "timestamp", "date", "_submittedat"]),
    name: pick(source, ["name", "fullname", "yourname", "contactname"]),
    email: pick(source, ["email", "replyto", "emailaddress", "youremail"]),
    company: pick(source, ["company", "companyname", "organization", "business"]),
    phone: pick(source, ["phone", "tel", "telephone", "whatsapp", "mobile"]),
    country: pick(source, ["country", "region", "location"]),
    message: pick(source, ["message", "comment", "comments", "inquiry", "enquiry", "content", "details", "requirements"]),
    landingPage: pick(source, ["landingpage", "page", "pageurl", "url", "_page", "sourceurl"]),
    referrer: pick(source, ["referrer", "referer", "ref", "_referrer"]),
    utmSource: pick(source, ["utmsource"]),
    utmMedium: pick(source, ["utmmedium"]),
    utmCampaign: pick(source, ["utmcampaign"]),
    utmTerm: pick(source, ["utmterm"]),
    utmContent: pick(source, ["utmcontent"]),
    keyword: pick(source, ["keyword", "searchterm", "query"]),
    productLine: pick(source, ["productline", "product", "category", "interestedin"]),
    owner: pick(source, ["owner", "salesrep", "assignedto"]),
    stage: pick(source, ["stage", "status"]),
    estimatedAmount: Number(pick(source, ["estimatedamount", "amount", "budget", "value"]) ?? "") || null,
    currency: pick(source, ["currency"]),
    raw: payload,
  };
}

export async function POST(request: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const url = new URL(request.url);
  const auth = authorized(request, url);
  if (!auth.ok) return NextResponse.json({ error: auth.message }, { status: auth.status });

  const { siteId } = await params;
  initializeDatabase();
  const site = db.prepare("SELECT id FROM sites WHERE id=? OR domain=?").get(siteId, siteId) as { id: string } | undefined;
  if (!site) return NextResponse.json({ error: "Unknown site." }, { status: 404 });

  let payload: Record<string, unknown>;
  try {
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      payload = await request.json() as Record<string, unknown>;
    } else {
      payload = Object.fromEntries((await request.formData()).entries()) as Record<string, unknown>;
    }
  } catch {
    return NextResponse.json({ error: "Body must be JSON or form data." }, { status: 400 });
  }

  const run = beginImport(site.id, "webhook", "form submission");
  try {
    const input = mapPayload(payload);
    if (!input.email && !input.message && !input.name) {
      finishImport(run, "failed", { total: 1, created: 0, updated: 0, failed: 1 }, [{ row: 1, message: "No recognisable name, email or message field." }]);
      return NextResponse.json({ error: "Payload has no recognisable lead fields." }, { status: 422 });
    }
    const result = upsertLead(site.id, "webhook", input);
    finishImport(run, "success", { total: 1, created: result.status === "created" ? 1 : 0, updated: result.status === "updated" ? 1 : 0, failed: 0 }, []);
    return NextResponse.json({ status: result.status, leadId: result.leadId }, { status: result.status === "created" ? 201 : 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Webhook failed.";
    finishImport(run, "failed", { total: 1, created: 0, updated: 0, failed: 1 }, [{ row: 1, message }]);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
