import { NextResponse } from "next/server";
import db, { initializeDatabase } from "@/lib/db";
import { LEAD_ALIASES, ORDER_ALIASES, mapHeaders, parseCsv } from "@/lib/csv";
import { beginImport, finishImport, upsertLead, upsertOrder } from "@/lib/leads";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const truthy = (value: string | undefined) => Boolean(value && /^(1|true|yes|y|是|有效)$/i.test(value.trim()));
const number = (value: string | undefined) => {
  if (!value) return null;
  const parsed = Number(value.replace(/[^\d.\-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * CSV 导入。幂等：同一份表格重复导入只会更新，不会翻倍。
 * 单行出错不中断整批 —— 失败的行连同行号和原因写进 data_import_runs.error_report。
 */
export const POST = withTenant(postHandler);
async function postHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  initializeDatabase();
  const site = db.prepare("SELECT id FROM sites WHERE id=?").get(id) as { id: string } | undefined;
  if (!site) return NextResponse.json({ error: "Site not found." }, { status: 404 });

  const url = new URL(request.url);
  let kind = (url.searchParams.get("kind") ?? "leads").toLowerCase();
  let csv = "";
  let label: string | null = null;

  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Attach a CSV file as the 'file' field." }, { status: 400 });
    csv = await file.text();
    label = file.name;
    const formKind = form.get("kind");
    if (typeof formKind === "string" && formKind) kind = formKind.toLowerCase();
  } else {
    csv = await request.text();
    label = url.searchParams.get("label");
  }

  if (kind !== "leads" && kind !== "orders") return NextResponse.json({ error: "kind must be 'leads' or 'orders'." }, { status: 400 });
  const rows = parseCsv(csv);
  if (rows.length < 2) return NextResponse.json({ error: "CSV needs a header row and at least one data row." }, { status: 400 });

  const headers = rows[0];
  const index = mapHeaders(headers, kind === "leads" ? LEAD_ALIASES : ORDER_ALIASES);
  const required = kind === "leads" ? ["email", "company", "name"] : ["orderNo", "externalId", "customerName"];
  if (!required.some((field) => index[field] !== undefined)) {
    return NextResponse.json({ error: "Could not recognise any identifying column. Expected one of: " + required.join(", ") + ". Found headers: " + headers.join(", ") }, { status: 422 });
  }

  const run = beginImport(site.id, "csv", label);
  const cell = (row: string[], field: string) => index[field] === undefined ? undefined : (row[index[field]] ?? "").trim() || undefined;
  const errors: Array<{ row: number; message: string }> = [];
  let created = 0;
  let updated = 0;

  for (let position = 1; position < rows.length; position += 1) {
    const row = rows[position];
    try {
      const raw = Object.fromEntries(headers.map((header, column) => [header, row[column] ?? ""]));
      const result = kind === "leads"
        ? upsertLead(site.id, "csv", {
            externalId: cell(row, "externalId"), createdAt: cell(row, "createdAt"), name: cell(row, "name"), email: cell(row, "email"),
            company: cell(row, "company"), phone: cell(row, "phone"), country: cell(row, "country"), message: cell(row, "message"),
            landingPage: cell(row, "landingPage"), referrer: cell(row, "referrer"), utmSource: cell(row, "utmSource"), utmMedium: cell(row, "utmMedium"),
            utmCampaign: cell(row, "utmCampaign"), utmTerm: cell(row, "utmTerm"), utmContent: cell(row, "utmContent"), keyword: cell(row, "keyword"),
            productLine: cell(row, "productLine"), owner: cell(row, "owner"), stage: cell(row, "stage"), qualified: truthy(cell(row, "qualified")),
            estimatedAmount: number(cell(row, "estimatedAmount")), currency: cell(row, "currency"), firstResponseAt: cell(row, "firstResponseAt"), raw,
          })
        : upsertOrder(site.id, "csv", {
            externalId: cell(row, "externalId"), orderNo: cell(row, "orderNo"), customerName: cell(row, "customerName"), customerEmail: cell(row, "customerEmail"),
            amount: number(cell(row, "amount")), currency: cell(row, "currency"), status: cell(row, "status"), orderedAt: cell(row, "orderedAt"), raw,
          });
      if (result.status === "created") created += 1; else updated += 1;
    } catch (error) {
      errors.push({ row: position + 1, message: error instanceof Error ? error.message.slice(0, 200) : "Row failed." });
    }
  }

  const total = rows.length - 1;
  const status = errors.length === 0 ? "success" : errors.length === total ? "failed" : "partial";
  finishImport(run, status, { total, created, updated, failed: errors.length }, errors);
  return NextResponse.json({ status, kind, total, created, updated, failed: errors.length, errors: errors.slice(0, 20) }, { status: status === "failed" ? 422 : 200 });
}
