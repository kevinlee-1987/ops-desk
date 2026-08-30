"use client";
import { DetailSection } from "@/app/components/sections/detail-section";
import { useDesk } from "@/app/components/desk-shell";

export default function DetailPage() {
  const { snapshot, language, selectedSite, rangeDays } = useDesk();
  return (
    <DetailSection
      snapshot={snapshot}
      language={language}
      selectedSite={selectedSite}
      rangeDays={rangeDays}
    />
  );
}
