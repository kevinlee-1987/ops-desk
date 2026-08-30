"use client";
import { FunnelPanel } from "@/app/components/funnel-panel";
import { useDesk } from "@/app/components/desk-shell";

export default function FunnelPage() {
  const { selectedSite, rangeDays, language } = useDesk();
  return <FunnelPanel siteId={selectedSite?.id} days={rangeDays} language={language} />;
}
