"use client";
import { AiAnalysisPanel } from "@/app/components/ai-analysis";
import { useDesk } from "@/app/components/desk-shell";

export default function AiPage() {
  const { selectedSite, rangeDays, language } = useDesk();
  return <AiAnalysisPanel siteId={selectedSite?.id} days={rangeDays} language={language} />;
}
