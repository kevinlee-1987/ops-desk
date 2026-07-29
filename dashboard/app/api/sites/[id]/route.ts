import { NextResponse } from "next/server";
import { deleteSite, updateSite } from "@/lib/dashboard-data";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";

export const PATCH = withTenant(patchHandler);
async function patchHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json() as Record<string, unknown>;
  let site;
  try {
    site = updateSite(id, body);
  } catch (error) {
    // 校验失败（例如时区名无效）要说清哪里错了，而不是笼统的 500。
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid site settings." }, { status: 400 });
  }
  if (!site) return NextResponse.json({ error: "Site not found, or no editable field was supplied." }, { status: 404 });
  return NextResponse.json({ site });
}

/** 删除要求带上站点域名确认 —— 它会连同全部历史指标一起删掉，且不可恢复。 */
export const DELETE = withTenant(deleteHandler);
async function deleteHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const confirm = new URL(request.url).searchParams.get("confirm") ?? "";
  const result = deleteSite(id, confirm);
  const status = result.status === "deleted" ? 200 : result.status === "not_found" ? 404 : 400;
  return NextResponse.json(result, { status });
}
