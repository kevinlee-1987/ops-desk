/**
 * Reacho-AI 当授权服务器,本面板当 OAuth 客户端。
 *
 * 对面已经是完整的 OAuth 2.1 + PKCE 实现(Reacho 的 app/api/v1/oauth.py),所以这里
 * 不写任何登录/注册/改密逻辑,只做四件事:拼授权 URL、换 token、问「我是谁」、算过期。
 *
 * 拿到的 access token 天然绑死租户 —— tenant_id 在授权码阶段就定了,客户端无从覆盖。
 * 也就是说租户隔离的第一道防线由 Reacho 保证,不依赖本面板不写错。
 *
 * 客户端注册是一次性的,见 .env.example 里的 curl。用 PKCE 的 public 客户端,没有
 * client_secret;安全性来自 redirect_uri 白名单 + PKCE,不是密钥。
 */
import { createHash, randomBytes } from "node:crypto";
import { publicBaseUrl } from "@/lib/public-url";

/** 授权后 Reacho 只授予它的 READONLY_SCOPES,请求什么它不完全照给,这里只做声明。 */
const REQUESTED_SCOPE = "leads:read agent:capabilities:read";

export type ReachoIdentity = {
  tenant: { id: number; name: string; slug: string; status: string };
  user: { id: number; email: string; name: string | null; role: string };
  scopes: string[];
  via: string;
};

export type TokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
};

export function oauthBase(): string {
  return (process.env.REACHO_OAUTH_BASE || "https://reachoai.com").replace(/\/$/, "");
}

export function clientId(): string {
  const id = process.env.REACHO_OAUTH_CLIENT_ID ?? "";
  if (!id) throw new Error("REACHO_OAUTH_CLIENT_ID 未设置 —— 见 .env.example 里的一次性注册 curl。");
  return id;
}

/**
 * 回调地址。必须与注册客户端时提交的 redirect_uris 完全一致,否则 Reacho 直接报
 * 「client_id / redirect_uri 无效或未注册」,而且是在授权页之前,看不到有用信息。
 */
export function redirectUri(): string {
  const base = publicBaseUrl();
  if (!base) throw new Error("OPS_DESK_PUBLIC_URL 未设置 —— OAuth 回调地址要用它拼。");
  return `${base}/api/auth/callback`;
}

export function createVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function createState(): string {
  return randomBytes(16).toString("base64url");
}

/** S256:Reacho 只接受这一种 code_challenge_method,plain 会被直接拒。 */
export function challengeFor(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function authorizeUrl(state: string, verifier: string): string {
  const params = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    code_challenge: challengeFor(verifier),
    code_challenge_method: "S256",
    state,
    scope: REQUESTED_SCOPE,
  });
  return `${oauthBase()}/oauth/authorize?${params.toString()}`;
}

export async function exchangeCode(code: string, verifier: string): Promise<TokenResponse> {
  const response = await fetch(`${oauthBase()}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      client_id: clientId(),
      code_verifier: verifier,
    }),
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`换取 token 失败(${response.status}):${detail.slice(0, 300)}`);
  }
  return (await response.json()) as TokenResponse;
}

/**
 * 问 Reacho「这个 token 是哪家租户、是谁」。
 *
 * 这个端点是为本面板加的(Reacho 的 app/api/v1/me.py),必须在它的 agent token
 * 白名单里,否则一律 403。403 在这里几乎总是「白名单没加」,不是 token 有问题。
 */
export async function fetchIdentity(accessToken: string): Promise<ReachoIdentity> {
  const response = await fetch(`${oauthBase()}/api/v1/me/identity`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`读取身份失败(${response.status}):${detail.slice(0, 300)}`);
  }
  return (await response.json()) as ReachoIdentity;
}

/** token 过期时刻。Reacho 目前给 60 天,且**没有 refresh grant**,到期只能重新授权。 */
export function tokenExpiryIso(expiresInSeconds: number): string {
  return new Date(Date.now() + expiresInSeconds * 1000).toISOString();
}
