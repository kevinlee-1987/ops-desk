/**
 * 登录会话 —— 一个密封的 httpOnly cookie,装身份,不装 Reacho token。
 *
 * token 在控制库里(lib/control-db.ts):后台同步没有请求上下文、拿不到 cookie,
 * 而且 token 60 天有效,让它每个请求在浏览器和网络上来回跑没有必要。
 *
 * 会话自己的过期时间**短于** token(默认 12 小时):cookie 丢了重新登录一下就行,
 * 反正 Reacho 那边还在登录态,OAuth 会直接跳回来,用户无感。
 */
import { openJson, sealJson } from "@/lib/secrets";

export const SESSION_COOKIE = "ops_desk_session";
export const OAUTH_STATE_COOKIE = "ops_desk_oauth";

const SESSION_PURPOSE = "session";
const STATE_PURPOSE = "oauth-state";

/** 会话有效期。比 Reacho token 的 60 天短得多,见文件头。 */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
/** 授权往返的窗口。Reacho 的授权码本身 5 分钟过期,这里给足余量。 */
export const OAUTH_STATE_TTL_SECONDS = 10 * 60;

export type Session = {
  tenantId: number;
  tenantName: string;
  tenantSlug: string;
  userId: number;
  email: string;
  name: string | null;
  /** Reacho 里的真实角色(owner/admin/member/viewer),决定在面板里能做什么。 */
  role: string;
  /** epoch 秒。 */
  expiresAt: number;
};

export type OAuthState = {
  state: string;
  verifier: string;
  /** 登录成功后跳回的站内路径。只存路径,不存完整 URL —— 见 safeReturnTo。 */
  returnTo: string;
  expiresAt: number;
};

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function encodeSession(session: Session): string {
  return sealJson(session, SESSION_PURPOSE);
}

/** 解不开或已过期 → null。调用方一律当未登录。 */
export function decodeSession(sealed: string | undefined): Session | null {
  if (!sealed) return null;
  const session = openJson<Session>(sealed, SESSION_PURPOSE);
  if (session === null) return null;
  if (typeof session.expiresAt !== "number" || session.expiresAt <= nowSeconds()) return null;
  if (typeof session.tenantId !== "number" || typeof session.userId !== "number") return null;
  return session;
}

export function encodeOAuthState(state: OAuthState): string {
  return sealJson(state, STATE_PURPOSE);
}

export function decodeOAuthState(sealed: string | undefined): OAuthState | null {
  if (!sealed) return null;
  const value = openJson<OAuthState>(sealed, STATE_PURPOSE);
  if (value === null) return null;
  if (typeof value.expiresAt !== "number" || value.expiresAt <= nowSeconds()) return null;
  if (typeof value.state !== "string" || typeof value.verifier !== "string") return null;
  return value;
}

export function sessionExpiry(): number {
  return nowSeconds() + SESSION_TTL_SECONDS;
}

export function oauthStateExpiry(): number {
  return nowSeconds() + OAUTH_STATE_TTL_SECONDS;
}

/**
 * 登录后要跳回哪。只接受单斜杠开头的站内路径。
 *
 * 挡的是 open redirect:`//evil.com` 和 `https://evil.com` 都会被浏览器当外站,
 * 而这个值来自 URL 查询参数,攻击者可控。`/\` 也挡 —— 部分浏览器等价于 `//`。
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/")) return "/";
  if (value.startsWith("//") || value.startsWith("/\\")) return "/";
  return value;
}
