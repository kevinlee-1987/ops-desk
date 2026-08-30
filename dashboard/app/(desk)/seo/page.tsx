"use client";
import { SeoSection } from "@/app/components/sections/seo-section";
import { useDesk } from "@/app/components/desk-shell";

export default function SeoPage() {
  const { snapshot, language, selectedSite, rangeDays } = useDesk();
  return (
    <SeoSection
      snapshot={snapshot}
      language={language}
      selectedSite={selectedSite}
      rangeDays={rangeDays}
    />
  );
}
