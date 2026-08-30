"use client";
import { OverviewSection } from "@/app/components/sections/overview-section";
import { useDesk } from "@/app/components/desk-shell";

export default function OverviewPage() {
  const { snapshot, t, language, selectedSite, selectSite, go } = useDesk();
  return (
    <OverviewSection
      snapshot={snapshot}
      t={t}
      language={language}
      selectedSite={selectedSite}
      onSelectSite={selectSite}
      onMove={go}
    />
  );
}
