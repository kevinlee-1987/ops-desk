/**
 * 会话类 cookie 的统一属性。
 *
 * sameSite=lax 是必须的,不能收紧成 strict:从 Reacho 授权页跳回 /api/auth/callback
 * 是一次跨站顶层导航,strict 下浏览器不会带上存着 PKCE verifier 的那个 cookie,
 * 回调必然失败 —— 而且表现是「state 校验不通过」,很容易往错的方向查。
 *
 * secure 跟着 OPS_DESK_PUBLIC_URL 的协议走:本地 http://localhost 调试时若强开
 * secure,cookie 会被浏览器静默丢弃,登录变成无限跳转。
 */
import { publicBaseUrl } from "@/lib/public-url";

export function cookieOptions() {
  const isHttps = publicBaseUrl().startsWith("https://");
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttps,
    path: "/",
  };
}

/**
 * 从 Cookie 头里按名字取值。
 *
 * 不用 `header.split(name + "=")` 那种写法:名字是另一个 cookie 名的后缀时会切错
 * (比如取 `ops_desk_oauth` 却命中了 `x_ops_desk_oauth`),而且值里本来就可能有 `=`。
 */
export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}
