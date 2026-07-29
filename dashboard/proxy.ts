/**
 * 登录闸门 —— 全站唯一一处。
 *
 * Next 16 把 middleware.ts 改名成 proxy.ts(named export 也从 middleware 改成 proxy),
 * 运行时固定 nodejs 且不可配置,所以这里能直接用 node:crypto 解会话,不用退化成
 * 「只看 cookie 在不在、让各路由自己验」那种一漏就穿的写法。
 *
 * matcher 有意**包含** /api —— Next 文档给的示例把 api 排除在外,照抄的话 16 个
 * 业务接口会全部裸奔,而页面看着是锁上的,最容易骗过自己。
 */
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, decodeSession } from "@/lib/session";

/** 免登录路径。前缀匹配,但都以 / 结尾比较,避免 /login-something 被顺带放行。 */
const PUBLIC_PATHS = ["/login", "/api/auth"];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function proxy(request: NextRequest) {
  // single 模式(默认)维持面板原样:无登录,靠 Tailscale 挡在网络层。见 lib/auth.ts。
  if (process.env.OPS_DESK_AUTH_MODE !== "reacho") return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  // 询盘 webhook 是给外部表单服务调的,自带 OPS_DESK_WEBHOOK_SECRET 验签,
  // 不该也不能要求浏览器会话。它未配置密钥时本就拒绝一切请求。
  if (pathname.startsWith("/api/webhooks/")) return NextResponse.next();

  if (decodeSession(request.cookies.get(SESSION_COOKIE)?.value) !== null) return NextResponse.next();

  // 接口返 401 而不是跳转:fetch 拿到一个 302 到 HTML 登录页,只会在前端炸成
  // 一句莫名其妙的 JSON 解析错误。
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "未登录或会话已过期，请重新登录。" }, { status: 401 });
  }

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // 只排静态资源。/api 必须进闸门。
  matcher: ["/((?!_next/static|_next/image|favicon.svg|.*\\.svg$).*)"],
};
