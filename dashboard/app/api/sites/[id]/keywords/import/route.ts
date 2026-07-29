import { NextResponse } from "next/server";
import db, { initializeDatabase } from "@/lib/db";
import { PLANNER_ALIASES, detectDelimiter, findHeaderRow, mapHeaders, parseCsv } from "@/lib/csv";
import { beginImport, finishImport } from "@/lib/leads";
import { rebuildCatalog } from "@/lib/keywords";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const number = (value: string | undefined) => {
  if (!value) return null;
  // Planner 会写成 "1K – 10K"，取下界；金额带货币符号也要剥掉。
  const cleaned = value.replace(/[^\d.KkMm\-–]/g, "").split(/[-–]/)[0] ?? "";
  const scale = /k/i.test(cleaned) ? 1000 : /m/i.test(cleaned) ? 1000000 : 1;
  const parsed = Number(cleaned.replace(/[KkMm]/g, ""));
  return Number.isFinite(parsed) ? Math.round(parsed * scale) : null;
};
const decimal = (value: string | undefined) => {
  if (!value) return null;
  const parsed = Number(value.replace(/[^\d.]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * 导入 Google Keyword Planner 或 Google Trends 的官方导出 CSV。
 *
 * Trends API 目前是限量 Alpha，未获资格前只接受官方导出文件 —— 不做非官方抓取。
 * 所以所有导入数据都标记 data_state='manual'，UI 会明确显示来源是手动导入。
 */
export const POST = withTenant(postHandler);
async function postHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  initializeDatabase();
  const site = db.prepare("SELECT id,target_country FROM sites WHERE id=?").get(id) as { id: string; target_country: string } | undefined;
  if (!site) return NextResponse.json({ error: "Site not found." }, { status: 404 });

  const url = new URL(request.url);
  let kind = (url.searchParams.get("kind") ?? "planner").toLowerCase();
  let raw = "";
  let label: string | null = null;
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Attach the exported CSV as the 'file' field." }, { status: 400 });
    raw = await file.text();
    label = file.name;
    const formKind = form.get("kind");
    if (typeof formKind === "string" && formKind) kind = formKind.toLowerCase();
  } else {
    raw = await request.text();
    label = url.searchParams.get("label");
  }
  if (kind !== "planner" && kind !== "trends") return NextResponse.json({ error: "kind must be 'planner' or 'trends'." }, { status: 400 });

  const rows = parseCsv(raw, detectDelimiter(raw));
  const country = url.searchParams.get("country") || site.target_country || "";
  const now = new Date().toISOString();
  const run = beginImport(site.id, "keywords:" + kind, label);
  const errors: Array<{ row: number; message: string }> = [];
  let created = 0;

  const save = db.prepare("INSERT INTO keyword_trend_metrics (site_id,keyword,source,country,period,monthly_searches,competition,cpc_low,cpc_high,interest,data_state,captured_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(site_id,keyword,source,country,period) DO UPDATE SET monthly_searches=excluded.monthly_searches,competition=excluded.competition,cpc_low=excluded.cpc_low,cpc_high=excluded.cpc_high,interest=excluded.interest,data_state=excluded.data_state,captured_at=excluded.captured_at");

  if (kind === "planner") {
    const headerIndex = findHeaderRow(rows, PLANNER_ALIASES.keyword);
    if (headerIndex < 0) {
      finishImport(run, "failed", { total: 0, created: 0, updated: 0, failed: 1 }, [{ row: 0, message: "No Keyword Planner header row found." }]);
      return NextResponse.json({ error: "Could not find a keyword column. Export from Keyword Planner with 'Download keyword ideas'." }, { status: 422 });
    }
    const index = mapHeaders(rows[headerIndex], PLANNER_ALIASES);
    const period = now.slice(0, 7);
    for (let position = headerIndex + 1; position < rows.length; position += 1) {
      const row = rows[position];
      const cell = (field: string) => index[field] === undefined ? undefined : (row[index[field]] ?? "").trim() || undefined;
      const keyword = cell("keyword")?.toLowerCase();
      if (!keyword) { continue; }
      try {
        save.run(site.id, keyword, "planner", country, period, number(cell("monthlySearches")), cell("competition") ?? null, decimal(cell("cpcLow")), decimal(cell("cpcHigh")), null, "manual", now);
        created += 1;
      } catch (error) {
        errors.push({ row: position + 1, message: error instanceof Error ? error.message.slice(0, 200) : "Row failed." });
      }
    }
  } else {
    // Trends「随时间变化的兴趣度」导出：前几行是说明，表头是 "Week,<关键词>: (国家)"，
    // 之后每行一个日期 + 0-100 的相对热度。
    const headerIndex = findHeaderRow(rows, ["week", "day", "month", "时间", "周", "日期"]);
    if (headerIndex < 0 || (rows[headerIndex]?.length ?? 0) < 2) {
      finishImport(run, "failed", { total: 0, created: 0, updated: 0, failed: 1 }, [{ row: 0, message: "No Trends header row found." }]);
      return NextResponse.json({ error: "Could not find a date column. Export 'Interest over time' from Google Trends." }, { status: 422 });
    }
    const header = rows[headerIndex];
    const terms = header.slice(1).map((cell) => cell.replace(/:\s*\([^)]*\)\s*$/, "").trim().toLowerCase()).map((cell) => cell.replace(/^"|"$/g, ""));
    for (let position = headerIndex + 1; position < rows.length; position += 1) {
      const row = rows[position];
      const period = (row[0] ?? "").trim();
      if (!period) continue;
      terms.forEach((keyword, column) => {
        if (!keyword) return;
        const value = Number((row[column + 1] ?? "").replace(/[^\d.]/g, ""));
        if (!Number.isFinite(value)) return;
        try {
          save.run(site.id, keyword, "trends", country, period, null, null, null, null, value, "manual", now);
          created += 1;
        } catch (error) {
          errors.push({ row: position + 1, message: error instanceof Error ? error.message.slice(0, 200) : "Row failed." });
        }
      });
    }
  }

  const catalog = rebuildCatalog(site.id);
  const status = errors.length === 0 ? "success" : created === 0 ? "failed" : "partial";
  finishImport(run, status, { total: created + errors.length, created, updated: catalog.updated, failed: errors.length }, errors);
  return NextResponse.json({ status, kind, imported: created, failed: errors.length, catalogAdded: catalog.added, dataState: "manual", errors: errors.slice(0, 20) }, { status: status === "failed" ? 422 : 200 });
}
