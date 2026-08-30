"use client";
import { KeywordsPanel } from "@/app/components/keywords-panel";
import { useDesk } from "@/app/components/desk-shell";

export default function KeywordsPage() {
  const { selectedSite, rangeDays, language } = useDesk();
  return <KeywordsPanel siteId={selectedSite?.id} days={rangeDays} language={language} />;
}
