/**
 * 当前请求属于哪个租户 —— 用 AsyncLocalStorage 沿异步调用链自动传播。
 *
 * 为什么不把 tenantId 当参数一路传下去:业务代码里有 135 处 `db.prepare(...)`,
 * 散在 16 个文件。改签名等于全库大改,而且**漏掉任何一处都是跨租户泄漏** ——
 * 这正是选「每租户一个库」时最想避免的那类失败。
 *
 * 改成上下文之后,`lib/db.ts` 在真正取连接的那一刻才解析租户,业务代码一个字不用动。
 * 与 Reacho 后端用 contextvar 传租户是同一套思路(见其 core/tenant_context.py)。
 */
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<{ tenantId: number }>();

export function runWithTenant<T>(tenantId: number, fn: () => T): T {
  return storage.run({ tenantId }, fn);
}

/** 没有上下文返回 null。调用方**绝不能**把 null 当成「用默认库」—— 见 lib/db.ts。 */
export function currentTenantId(): number | null {
  return storage.getStore()?.tenantId ?? null;
}
