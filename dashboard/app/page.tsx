import { Dashboard } from "@/app/components/dashboard";
import { ensureAutoSync } from "@/lib/auto-sync";
import { getDashboardSnapshot } from "@/lib/dashboard-data";

export const dynamic = "force-dynamic";

export default function Home() {
  ensureAutoSync();
  return <Dashboard initialSnapshot={getDashboardSnapshot()} />;
}
