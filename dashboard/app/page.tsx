import { headers } from "next/headers";
import { Dashboard } from "@/app/components/dashboard";
import { authMode, sessionFromCookieHeader } from "@/lib/auth";
import { ensureAutoSync } from "@/lib/auto-sync";
import { getDashboardSnapshot } from "@/lib/dashboard-data";
import { runWithTenant } from "@/lib/tenant-context";

export const dynamic = "force-dynamic";

export default async function Home() {
  ensureAutoSync();
  if (authMode() !== "reacho") {
    return <Dashboard initialSnapshot={getDashboardSnapshot()} />;
  }
  // 服务端组件拿不到 Request，只能从请求头里取 cookie。没有会话时 proxy.ts 早就跳走了，
  // 这里再判一次是防 matcher 被改窄 —— 宁可空页面，也不能读到别人的库。
  const session = sessionFromCookieHeader((await headers()).get("cookie"));
  if (session === null) return null;
  return runWithTenant(session.tenantId, () => <Dashboard initialSnapshot={getDashboardSnapshot()} />);
}
