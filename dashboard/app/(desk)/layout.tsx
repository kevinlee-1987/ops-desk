/**
 * 面板八个页面共用的外壳(2026-08-30 由原 app/page.tsx 改造而来)。
 *
 * 鉴权、租户上下文、那次 34KB 的聚合查询都在这一层做一次。放在 layout 而不是
 * 每个 page 里,是因为 App Router 在标签间做客户端导航时**不会重挂载 layout** ——
 * 切一次标签重跑一遍全站聚合查询,是这个面板承受不起的。
 *
 * `(desk)` 是路由组,不出现在 URL 里:总览仍然是 `/`,不是 `/desk`。
 * /login 在这个组之外,所以不会套上这层外壳。
 */
import { headers } from "next/headers";
import { DeskShell } from "@/app/components/desk-shell";
import { authMode, sessionFromCookieHeader } from "@/lib/auth";
import { ensureAutoSync } from "@/lib/auto-sync";
import { getDashboardSnapshot } from "@/lib/dashboard-data";
import { runWithTenant } from "@/lib/tenant-context";

export const dynamic = "force-dynamic";

export default async function DeskLayout({ children }: { children: React.ReactNode }) {
  ensureAutoSync();
  if (authMode() !== "reacho") {
    return <DeskShell initialSnapshot={getDashboardSnapshot()}>{children}</DeskShell>;
  }
  // 服务端组件拿不到 Request，只能从请求头里取 cookie。没有会话时 proxy.ts 早就跳走了，
  // 这里再判一次是防 matcher 被改窄 —— 宁可空页面，也不能读到别人的库。
  const session = sessionFromCookieHeader((await headers()).get("cookie"));
  if (session === null) return null;
  return runWithTenant(session.tenantId, () => (
    <DeskShell initialSnapshot={getDashboardSnapshot()}>{children}</DeskShell>
  ));
}
