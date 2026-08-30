"use client";
import type { DashboardSnapshot, Site } from "@/lib/types";
import type { Dict, Language } from "@/lib/i18n";
import { percent } from "@/app/components/format";

export function OverviewSection({
  snapshot,
  t,
  language,
  selectedSite,
  onSelectSite,
  onMove,
}: {
  snapshot: DashboardSnapshot;
  t: Dict;
  language: Language;
  selectedSite: Site | undefined;
  /** 选站:换 id 之外还要立刻拉这个站的数据,两件事在调用方合成一个动作。 */
  onSelectSite: (siteId: string) => void;
  onMove: (key: "overview" | "detail" | "seo" | "manage") => void;
}) {
  return (
    <>
      <div className="mb-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[
          [t.users, "users7d", "GA4"],
          [language === "zh" ? "近28天用户" : "28-day users", "users28d", "GA4"],
          [t.clicks, "clicks7d", "Search Console"],
          [
            language === "zh" ? "近28天自然搜索点击" : "28-day organic clicks",
            "clicks28d",
            "Search Console",
          ],
          [
            t.leads,
            "leads7d",
            snapshot.leadsSource === "leads"
              ? language === "zh"
                ? "询盘记录"
                : "Lead records"
              : t.crm,
          ],
          [
            t.orders,
            "orderAmount7d",
            language === "zh"
              ? "订单记录 · " + snapshot.currency
              : "Order records · " + snapshot.currency,
          ],
        ].map(([label, key, source]) => (
          <article key={key} className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5">
            <p className="text-sm text-[#64716e]">{label}</p>
            <p className="mt-3 text-3xl font-black">
              {key === "orderAmount7d"
                ? snapshot.totals.orderAmount7d.toLocaleString()
                : snapshot.totals[key as keyof typeof snapshot.totals].toLocaleString()}
            </p>
            <p className="mt-3 text-xs text-[#7a8582]">{source}</p>
            {(() => {
              const change = snapshot.deltas[key as keyof typeof snapshot.deltas];
              if (change === null || change === undefined)
                return (
                  <p className="mt-1 text-xs text-[#a9b2af]">
                    {language === "zh" ? "上一周期无数据" : "No prior-period data"}
                  </p>
                );
              const up = change >= 0;
              return (
                <p className={"mt-1 text-xs font-bold " + (up ? "text-[#31523d]" : "text-[#b4522b]")}>
                  {(up ? "▲ +" : "▼ ") + Math.round(change * 1000) / 10 + "%"}
                  <span className="ml-1 font-normal text-[#a9b2af]">
                    {language === "zh" ? "环比" : "vs prior"}
                  </span>
                </p>
              );
            })()}
          </article>
        ))}
      </div>
      {snapshot.siteCards.length > 1 && (
        <section className="mb-5 rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-bold">{language === "zh" ? "各站点对比" : "Site by site"}</h3>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "所有站点的近 7 天表现，与上一等长周期对比。点击卡片切换到该站点。"
                  : "Last 7 days for every site, compared with the prior period. Click a card to switch site."}
              </p>
            </div>
          </div>
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {snapshot.siteCards.map((card) => (
              <button
                key={card.siteId}
                onClick={() => {
                  onSelectSite(card.siteId);
                }}
                className={
                  "rounded-2xl border p-5 text-left transition hover:border-[#0f4c45] " +
                  (card.siteId === selectedSite?.id
                    ? "border-[#0f4c45] bg-[#f7ffe8]"
                    : "border-[#e6e9e1] bg-[#fbfcf8]")
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-bold text-[#17211f]" title={card.name}>
                      {card.name}
                    </p>
                    <p className="truncate font-mono text-xs text-[#89938f]" title={card.domain}>
                      {card.domain}
                    </p>
                  </div>
                  {!card.configured && (
                    <span className="shrink-0 rounded-full bg-[#f6e7c8] px-2 py-0.5 text-[10px] font-bold text-[#7c5615]">
                      {t.needsSetup}
                    </span>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                  {(
                    [
                      [t.users, card.users7d, card.usersDelta7d],
                      [t.clicks, card.clicks7d, card.clicksDelta7d],
                      [t.leads, card.leads7d, null],
                    ] as const
                  ).map(([label, value, change]) => (
                    <div key={String(label)}>
                      <p className="truncate text-[11px] text-[#64716e]" title={String(label)}>
                        {label}
                      </p>
                      <p className="mt-1 text-xl font-black tabular-nums text-[#123f3a]">
                        {value.toLocaleString()}
                      </p>
                      <p className="mt-0.5 text-[11px]">
                        {percent(change, language) ?? <span className="text-[#c3cac7]">—</span>}
                      </p>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[11px] text-[#89938f]">
                  {language === "zh" ? "近 28 天：" : "28 days: "}
                  {card.users28d.toLocaleString()}
                  {language === "zh" ? " 用户 / " : " users / "}
                  {card.clicks28d.toLocaleString()}
                  {language === "zh" ? " 点击" : " clicks"}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
        <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="font-bold">{t.trend}</h3>
              <p className="mt-1 text-sm text-[#64716e]">{t.trendNote}</p>
            </div>
            <span className="rounded-full bg-[#eef0ea] px-3 py-1 text-xs text-[#64716e]">
              {t.days}
            </span>
          </div>
          <div className="mt-7 grid h-44 place-items-center rounded-xl border border-dashed border-[#ccd4c9] bg-[#fafbf8] text-center text-sm text-[#64716e]">
            <div>
              {snapshot.dataState === "connected" ? (
                <>
                  <p className="font-semibold text-[#17211f]">
                    {language === "zh" ? "首轮同步已完成" : "Initial sync complete"}
                  </p>
                  <p className="mt-1">
                    {language === "zh"
                      ? "近7天：" +
                        snapshot.totals.users7d +
                        " 用户 / " +
                        snapshot.totals.clicks7d +
                        " 自然搜索点击"
                      : "Last 7 days: " +
                        snapshot.totals.users7d +
                        " users / " +
                        snapshot.totals.clicks7d +
                        " organic clicks"}
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-[#17211f]">{t.waiting}</p>
                  <p className="mt-1">{t.waitingNote}</p>
                </>
              )}
            </div>
          </div>
        </article>
        <article className="rounded-2xl bg-[#dcefbf] p-6">
          <p className="text-sm font-bold text-[#31523d]">{t.status}</p>
          <h3 className="mt-3 text-xl font-black">
            {snapshot.dataState === "connected" ? t.connected : t.disconnected}
          </h3>
          <p className="mt-3 text-sm leading-6 text-[#31523d]">{t.statusNote}</p>
          <button
            onClick={() => onMove("manage")}
            className="mt-5 text-sm font-bold underline underline-offset-4"
          >
            {t.configure} -&gt;
          </button>
        </article>
      </section>
      <section className="mt-5 rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
        <h3 className="font-bold">{t.attention}</h3>
        <div className="mt-4 space-y-3">
          {snapshot.alerts.map((alert) => (
            <div key={alert.id} className="flex gap-3 rounded-xl bg-[#faf3e7] p-4 text-sm">
              <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-[#d28b26]" />
              <div>
                <span className="font-bold">{alert.siteName}</span> / {alert.message}
              </div>
            </div>
          ))}
          {!snapshot.alerts.length && <p className="text-sm text-[#64716e]">{t.noAlerts}</p>}
        </div>
      </section>
    </>
  );
}
