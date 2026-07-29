import { NextResponse } from "next/server";
import { OAUTH_STATE_COOKIE, OAUTH_STATE_TTL_SECONDS, encodeOAuthState, oauthStateExpiry, safeReturnTo } from "@/lib/session";
import { authorizeUrl, createState, createVerifier } from "@/lib/reacho-oauth";
import { cookieOptions } from "@/lib/cookies";

export const runtime = "nodejs";

/**
 * 跳去 Reacho 授权。
 *
 * PKCE 的 verifier 和 state 一起放进一个密封的短命 cookie —— 服务端不留会话表,
 * 面板重启/多进程也不会把授权中途的用户丢掉。
 */
export async function GET(request: Request) {
  const returnTo = safeReturnTo(new URL(request.url).searchParams.get("next"));
  const state = createState();
  const verifier = createVerifier();

  let target: string;
  try {
    target = authorizeUrl(state, verifier);
  } catch (error) {
    // 缺 REACHO_OAUTH_CLIENT_ID / OPS_DESK_PUBLIC_URL 时给出能直接照做的提示,
    // 而不是把用户送到一个必然报「client_id 无效」的 Reacho 页面。
    const message = error instanceof Error ? error.message : "OAuth 未配置";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const response = NextResponse.redirect(target);
  response.cookies.set(
    OAUTH_STATE_COOKIE,
    encodeOAuthState({ state, verifier, returnTo, expiresAt: oauthStateExpiry() }),
    { ...cookieOptions(), maxAge: OAUTH_STATE_TTL_SECONDS },
  );
  return response;
}
