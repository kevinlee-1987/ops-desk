import { NextResponse } from "next/server";
import { pushAlerts } from "@/lib/notify";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 手动触发一次推送，用来验证 WECOM_WEBHOOK_URL 配得对不对。force=1 会绕过冷却。 */
export const POST = withTenant(postHandler);
async function postHandler(request: Request) {
  const force = new URL(request.url).searchParams.get("force") === "1";
  const result = await pushAlerts({ force });
  const status = result.status === "failed" ? 502 : result.status === "needs_configuration" ? 400 : 200;
  return NextResponse.json(result, { status });
}
