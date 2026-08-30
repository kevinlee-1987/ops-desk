"use client";
import { useState } from "react";
import type { DashboardSnapshot, Site } from "@/lib/types";
import type { Dict, Language } from "@/lib/i18n";
import { sourceLabel, timeAgo } from "@/app/components/format";

export function ManageSection({
  snapshot,
  t,
  language,
  syncing,
  onSync,
  onConfigure,
  onAdd,
}: {
  snapshot: DashboardSnapshot;
  t: Dict;
  language: Language;
  syncing: boolean;
  onSync: (site: Site) => void;
  onConfigure: (site: Site) => void;
  /** 建站。返回 true = 成功,表单自己清空并收起;返回 false = 失败,保留用户填的内容。 */
  onAdd: (fields: {
    name: string;
    domain: string;
    ga4PropertyId: string;
    gscSiteUrl: string;
  }) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [ga4PropertyId, setGa4PropertyId] = useState("");
  const [gscSiteUrl, setGscSiteUrl] = useState("");
  const add = async () => {
    const ok = await onAdd({ name, domain, ga4PropertyId, gscSiteUrl });
    if (!ok) return;
    setName("");
    setDomain("");
    setGa4PropertyId("");
    setGscSiteUrl("");
    setAdding(false);
  };
  return (
    <>
      <section className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold">{t.managed}</h3>
            <p className="mt-1 text-sm text-[#64716e]">{t.managedNote}</p>
          </div>
          <button
            onClick={() => setAdding(!adding)}
            className="rounded-xl border border-[#0f4c45] px-4 py-2 text-sm font-bold text-[#0f4c45]"
          >
            {adding ? t.cancel : t.add}
          </button>
        </div>
        {adding && (
          <div className="mt-5 grid gap-3 rounded-xl bg-[#f3f4ef] p-4 md:grid-cols-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t.name}
              className="rounded-lg border border-[#dfe3da] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]"
            />
            <input
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="example.com"
              className="rounded-lg border border-[#dfe3da] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]"
            />
            <input
              value={ga4PropertyId}
              onChange={(event) => setGa4PropertyId(event.target.value)}
              placeholder={t.ga4}
              className="rounded-lg border border-[#dfe3da] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]"
            />
            <input
              value={gscSiteUrl}
              onChange={(event) => setGscSiteUrl(event.target.value)}
              placeholder={t.gsc}
              className="rounded-lg border border-[#dfe3da] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]"
            />
            <button
              onClick={add}
              className="rounded-lg bg-[#0f4c45] px-4 py-2 text-sm font-bold text-white"
            >
              {t.save}
            </button>
          </div>
        )}
        <div className="mt-5 divide-y divide-[#e6e9e1]">
          {snapshot.sites.map((site) => (
            <div
              key={site.id}
              className="flex flex-col gap-4 py-5 md:flex-row md:items-center md:justify-between"
            >
              <div className="min-w-0">
                <h4 className="font-bold">{site.name}</h4>
                <p className="mt-1 text-sm text-[#64716e]">
                  {site.domain} / {site.targetCountry || t.market} / {site.currency}
                </p>
                {(() => {
                  const runs = snapshot.syncStatus.filter((run) => run.siteId === site.id);
                  if (!runs.length)
                    return (
                      <p className="mt-2 text-xs text-[#a9b2af]">
                        {language === "zh" ? "尚未同步过。" : "Never synced."}
                      </p>
                    );
                  return (
                    <div className="mt-2 space-y-1">
                      {runs.map((run) => (
                        <p key={run.source} className="text-xs text-[#7a8582]">
                          <span className="font-bold text-[#41514d]">
                            {sourceLabel(run.source, language)}
                          </span>
                          {" · "}
                          <span
                            className={
                              run.status === "failed"
                                ? "font-bold text-[#b4522b]"
                                : run.status === "running"
                                  ? "text-[#7c5615]"
                                  : "text-[#31523d]"
                            }
                          >
                            {run.status === "failed"
                              ? language === "zh"
                                ? "失败"
                                : "failed"
                              : run.status === "running"
                                ? language === "zh"
                                  ? "同步中"
                                  : "running"
                                : language === "zh"
                                  ? "成功"
                                  : "success"}
                          </span>
                          {" · "}
                          {timeAgo(run.finishedAt, language)}
                          {run.status === "success" &&
                            (language === "zh"
                              ? " · " + run.recordsSynced.toLocaleString() + " 行"
                              : " · " + run.recordsSynced.toLocaleString() + " rows")}
                          {run.errorMessage && (
                            <span className="ml-1 text-[#b4522b]" title={run.errorMessage}>
                              — {run.errorMessage.slice(0, 90)}
                            </span>
                          )}
                        </p>
                      ))}
                    </div>
                  );
                })()}
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={
                    "rounded-full px-3 py-1 text-xs font-bold " +
                    (site.ga4PropertyId && site.gscSiteUrl
                      ? "bg-[#dcefbf] text-[#31523d]"
                      : "bg-[#f6e7c8] text-[#7c5615]")
                  }
                >
                  {site.ga4PropertyId && site.gscSiteUrl ? t.ready : t.needsSetup}
                </span>
                <button
                  onClick={() => onConfigure(site)}
                  className="text-sm font-bold text-[#64716e] underline underline-offset-4"
                >
                  {t.configure}
                </button>
                <button
                  disabled={syncing}
                  onClick={() => onSync(site)}
                  className="text-sm font-bold text-[#0f4c45] underline underline-offset-4 disabled:cursor-wait disabled:opacity-60"
                >
                  {syncing ? (language === "zh" ? "同步中..." : "Syncing...") : t.sync}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
