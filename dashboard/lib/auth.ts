/**
 * 登录模式 + 从请求里取会话。
 *
 * 两种模式:
 * - `single`(默认):没有登录,面板全开。这是本面板从第一天起的形态,安全边界在网络层 ——
 *   绑 127.0.0.1 + tailscale serve(见 deploy/DEPLOY.md)。
 * - `reacho`:用 Reacho-AI 账号登录,多租户。上公网必须用这个。
 *
 * 为什么默认是 `single` 而不是 `reacho`:VPS 上正在跑的那一套就是 single,默认改成
 * reacho 会让下一次部署直接把 Kevin 自己关在门外(他还没注册 OAuth 客户端)。所以切换
 * 是显式的一步。**代价是「没配就是全开」**,这一点在 .env.example 里写死了警告:
 * single 模式绝不能暴露到公网 —— 那 16 个 API 一个都不鉴权。
 */
import { readCookie } from "@/lib/cookies";
import { SESSION_COOKIE, type Session, decodeSession } from "@/lib/session";

export type AuthMode = "single" | "reacho";

export function authMode(): AuthMode {
  return process.env.OPS_DESK_AUTH_MODE === "reacho" ? "reacho" : "single";
}

/** cookie 头里挑出会话。解不开/过期都返回 null。 */
export function sessionFromCookieHeader(cookieHeader: string | null): Session | null {
  return decodeSession(readCookie(cookieHeader, SESSION_COOKIE));
}

export function sessionFromRequest(request: Request): Session | null {
  return sessionFromCookieHeader(request.headers.get("cookie"));
}
