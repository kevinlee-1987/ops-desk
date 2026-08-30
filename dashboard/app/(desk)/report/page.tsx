"use client";
import { ReportPanel } from "@/app/components/report-panel";
import { useDesk } from "@/app/components/desk-shell";

export default function ReportPage() {
  const { selectedSite, language } = useDesk();
  return <ReportPanel siteId={selectedSite?.id} language={language} />;
}
