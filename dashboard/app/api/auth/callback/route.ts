import { NextResponse } from "next/server";
import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  decodeOAuthState,
  encodeSession,
  safeReturnTo,
  sessionExpiry,
} from "@/lib/session";
import { exchangeCode, fetchIdentity, tokenExpiryIso } from "@/lib/reacho-oauth";
import { constantTimeEqual } from "@/lib/secrets";
import { saveReachoToken, upsertTenant } from "@/lib/control-db";
import { cookieOptions, readCookie } from "@/lib/cookies";
import { absoluteUrl } from "@/lib/public-url";

export const runtime = "nodejs";

/** 失败一律回登录页带一个短码,不把内部报错拼进 URL(会进浏览器历史和 nginx 日志)。 */
function fail(request: Request, code: string) {
  const url = absoluteUrl("/login", request.url);
  url.searchParams.set("error", code);
  const response = NextResponse.redirect(url);
  response.cookies.delete(OAUTH_STATE_COOKIE);
  return response;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;

  // 用户在 Reacho 授权页点了「拒绝」
  if (params.get("error")) return fail(request, "denied");

  const code = params.get("code");
  const returnedState = params.get("state");
  if (!code || !returnedState) return fail(request, "missing_code");

  const pending = decodeOAuthState(readCookie(request.headers.get("cookie"), OAUTH_STATE_COOKIE));
  if (pending === null) return fail(request, "state_expired");
  // CSRF:回调里的 state 必须等于我们发起时存下的那个
  if (!constantTimeEqual(returnedState, pending.state)) return fail(request, "state_mismatch");

  let identity;
  let token;
  try {
    token = await exchangeCode(code, pending.verifier);
    identity = await fetchIdentity(token.access_token);
  } catch (error) {
    console.error("[auth] Reacho 授权回调失败:", error);
    return fail(request, "exchange_failed");
  }

  // 平台超管(Reacho 里 tenant_id 为空)在身份端点就会被拒,这里再兜一层:
  // 没有租户就没有数据域,面板无从决定给他看哪一家。
  if (!identity.tenant || typeof identity.tenant.id !== "number") return fail(request, "no_tenant");

  upsertTenant({
    tenantId: identity.tenant.id,
    name: identity.tenant.name,
    slug: identity.tenant.slug,
    status: identity.tenant.status,
  });
  saveReachoToken({
    tenantId: identity.tenant.id,
    userId: identity.user.id,
    accessToken: token.access_token,
    scopes: (token.scope || "").split(" ").filter(Boolean),
    expiresAt: tokenExpiryIso(token.expires_in),
  });

  const response = NextResponse.redirect(absoluteUrl(safeReturnTo(pending.returnTo), request.url));
  response.cookies.set(
    SESSION_COOKIE,
    encodeSession({
      tenantId: identity.tenant.id,
      tenantName: identity.tenant.name,
      tenantSlug: identity.tenant.slug,
      userId: identity.user.id,
      email: identity.user.email,
      name: identity.user.name,
      role: identity.user.role,
      expiresAt: sessionExpiry(),
    }),
    { ...cookieOptions(), maxAge: SESSION_TTL_SECONDS },
  );
  response.cookies.delete(OAUTH_STATE_COOKIE);
  return response;
}
