import { NextResponse } from "next/server";
import { OAUTH_STATE_COOKIE, SESSION_COOKIE } from "@/lib/session";
import { absoluteUrl } from "@/lib/public-url";

export const runtime = "nodejs";

/**
 * 退出 —— 只清本地会话。
 *
 * 不撤销 Reacho 那边的 token:后台同步靠它,撤了整个租户的定时同步就停了。
 * 真要断开授权,得在 Reacho 里吊销凭证,那是另一件事。
 */
export async function POST(request: Request) {
  const response = NextResponse.redirect(absoluteUrl("/login", request.url), { status: 303 });
  response.cookies.delete(SESSION_COOKIE);
  response.cookies.delete(OAUTH_STATE_COOKIE);
  return response;
}
