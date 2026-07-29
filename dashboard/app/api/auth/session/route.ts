import { NextResponse } from "next/server";
import { authMode, sessionFromRequest } from "@/lib/auth";
import { getReachoToken, hasEverAuthorized } from "@/lib/control-db";
import { serviceAccountEmail } from "@/lib/google-access";

export const runtime = "nodejs";

/**
 * 界面需要知道的账号状态:我是谁、Google 服务账号邮箱是什么、Reacho 授权还在不在。
 *
 * 三件事合成一个接口，是因为它们在界面上要一起显示，分三次请求只会让侧栏闪三下。
 * **不返回 token 本身** —— 前端不需要它，返回了就等于把凭证送进浏览器。
 */
export async function GET(request: Request) {
  const mode = authMode();
  if (mode !== "reacho") {
    return NextResponse.json({ mode, session: null, googleServiceAccount: serviceAccountEmail(), reacho: null });
  }

  const session = sessionFromRequest(request);
  if (session === null) return NextResponse.json({ error: "未登录" }, { status: 401 });

  // 「从没授权过」和「授权失效了」在界面上是两句不同的话、两个不同的动作。
  const authorized = getReachoToken(session.tenantId) !== null;
  return NextResponse.json({
    mode,
    session: {
      tenantName: session.tenantName,
      tenantSlug: session.tenantSlug,
      email: session.email,
      name: session.name,
      role: session.role,
    },
    googleServiceAccount: serviceAccountEmail(),
    reacho: { authorized, everAuthorized: hasEverAuthorized(session.tenantId) },
  });
}
