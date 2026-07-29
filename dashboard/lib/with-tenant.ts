import "server-only";
import { NextResponse } from "next/server";
import { authMode, sessionFromRequest } from "@/lib/auth";
import { runWithTenant } from "@/lib/tenant-context";

type Handler<C> = (request: Request, context: C) => Promise<Response> | Response;

/**
 * 把路由处理函数放进当前会话的租户上下文里跑。
 *
 * 用法:`export const GET = withTenant(async (request) => {...})`。
 *
 * single 模式直接透传 —— 没有租户概念,`db` 走原来那个库,行为与改造前完全一致。
 *
 * 忘了包某个路由会怎样:reacho 模式下该路由第一次碰 `db` 就抛「缺少租户上下文」,
 * 500 一声响。这是有意的 —— 相对于「静默用了默认库」,吵闹的失败是安全的失败。
 */
export function withTenant<C>(handler: Handler<C>): Handler<C> {
  return async (request: Request, context: C) => {
    if (authMode() !== "reacho") return handler(request, context);
    const session = sessionFromRequest(request);
    // proxy.ts 已经在前面挡了一道,这里是第二道:万一 matcher 被改窄,不至于直接漏进业务库。
    if (session === null) {
      return NextResponse.json({ error: "未登录或会话已过期，请重新登录。" }, { status: 401 });
    }
    return runWithTenant(session.tenantId, () => handler(request, context));
  };
}
