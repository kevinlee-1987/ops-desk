import { NextResponse } from "next/server";
import { ensureAutoSync } from "@/lib/auto-sync";
import { addSite, getDashboardSnapshot, getSites, normalizeRangeDays } from "@/lib/dashboard-data";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";

// withTenant 把处理函数放进当前会话的租户上下文，`db` 据此选库。函数声明会提升，
// 所以 const 导出写在前面是合法的。
export const GET = withTenant(getHandler);
async function getHandler(request: Request) {
  ensureAutoSync();
  const params = new URL(request.url).searchParams;
  const siteId = params.get("siteId") ?? undefined;
  const days = normalizeRangeDays(Number(params.get("days") ?? 28));
  return NextResponse.json({ sites: getSites(), snapshot: getDashboardSnapshot(siteId, days) });
}

export const POST = withTenant(postHandler);
async function postHandler(request: Request) {
  const body = await request.json() as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const domain = String(body.domain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  const ga4PropertyId = String(body.ga4PropertyId ?? "").trim() || null;
  const gscSiteUrl = String(body.gscSiteUrl ?? "").trim() || null;
  if (!name || !domain) return NextResponse.json({ error: "Site name and domain are required." }, { status: 400 });
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return NextResponse.json({ error: "Enter a valid domain, for example example.com." }, { status: 400 });
  try {
    const site = addSite({ name, domain, ga4PropertyId, gscSiteUrl, currency: "USD", timezone: "Asia/Shanghai", targetCountry: "", language: "en", enabled: true, responseSlaHours: 24 });
    return NextResponse.json({ site }, { status: 201 });
  } catch (error) {
    // 只有真的撞了唯一约束才报「域名已存在」。原来是裸 catch，任何失败都被说成重复域名 ——
    // 新租户第一次建站其实是「表不存在」，却收到一句「这个域名已经存在了」，
    // 排查时根本想不到该往建表方向看。
    const message = error instanceof Error ? error.message : String(error);
    if (/UNIQUE|constraint/i.test(message)) {
      return NextResponse.json({ error: "This domain already exists." }, { status: 409 });
    }
    console.error("[sites] 建站失败:", error);
    return NextResponse.json({ error: "Could not create the site. Check the server log." }, { status: 500 });
  }
}
