"use client";
import type { DashboardSnapshot, Site } from "@/lib/types";
import type { Language } from "@/lib/i18n";
import { rangeText } from "@/lib/i18n";
import { SeoChart } from "@/app/components/analytics-charts";

export function SeoSection({
  snapshot, language, selectedSite, rangeDays,
}: {
  snapshot: DashboardSnapshot;
  language: Language;
  selectedSite: Site | undefined;
  rangeDays: 7 | 28 | 90;
}) {
  return (
    <>
      <section className="space-y-5">
        <div className="grid gap-5 xl:grid-cols-[1fr_1.4fr]">
          <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
            <h4 className="font-bold">{language === "zh" ? "索引覆盖" : "Index coverage"}</h4>
            <p className="mt-1 text-sm text-[#64716e]">
              {language === "zh"
                ? "sitemap 提交量 vs 实际确认收录。每轮同步抽查一批，逐步覆盖全站。"
                : "Sitemap submissions vs pages confirmed in the index. A batch is checked each sync."}
            </p>
            <div className="mt-5 grid grid-cols-3 gap-3">
              {[
                [language === "zh" ? "已提交" : "Submitted", snapshot.indexCoverage.submitted],
                [language === "zh" ? "已抽查" : "Inspected", snapshot.indexCoverage.inspected],
                [language === "zh" ? "确认收录" : "Indexed", snapshot.indexCoverage.indexed],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl bg-[#f3f5ef] p-4">
                  <p className="text-xs text-[#64716e]">{label}</p>
                  <p className="mt-1 text-2xl font-black tabular-nums">
                    {Number(value).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
            {snapshot.indexCoverage.inspected > 0 && (
              <p className="mt-4 text-sm text-[#64716e]">
                {language === "zh" ? "已抽查的页面里，收录率 " : "Indexed rate among inspected: "}
                <span className="font-black text-[#0f4c45]">
                  {Math.round(
                    (snapshot.indexCoverage.indexed / snapshot.indexCoverage.inspected) * 100,
                  )}
                  %
                </span>
              </p>
            )}
          </article>
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "未被收录的页面" : "Pages not indexed"}
              </h4>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "这些页面 Google 已知但未收录，不会带来任何自然流量。"
                  : "Google knows these pages but has not indexed them."}
              </p>
            </div>
            {snapshot.indexCoverage.notIndexed.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5 overflow-x-auto">
                <table className="w-full text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="px-2.5 py-4 md:px-4 text-left">URL</th>
                      <th className="w-56 px-3 py-4 md:px-6 text-left">
                        {language === "zh" ? "状态" : "Coverage state"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.indexCoverage.notIndexed.map((row) => (
                      <tr key={row.url} className="hover:bg-[#f8faf5]">
                        <td className="max-w-0 px-2.5 py-4 md:px-4">
                          <a
                            href={row.url}
                            target="_blank"
                            rel="noreferrer"
                            className="block truncate font-mono text-xs font-semibold text-[#0f4c45] underline decoration-[#a9ce67] decoration-2 underline-offset-4"
                            title={row.url}
                          >
                            {row.url}
                          </a>
                        </td>
                        <td className="px-3 py-4 md:px-6 text-[#b4522b]">{row.coverageState}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {snapshot.indexCoverage.inspected
                  ? language === "zh"
                    ? "已抽查的页面全部被收录。"
                    : "Every inspected page is indexed."
                  : language === "zh"
                    ? "下次同步后开始抽查索引状态。"
                    : "Index checks begin on the next sync."}
              </p>
            )}
          </article>
        </div>
        {(snapshot.risers.length > 0 || snapshot.fallers.length > 0) && (
          <div className="grid gap-5 xl:grid-cols-2">
            {(
              [
                [language === "zh" ? "排名上升" : "Moved up", snapshot.risers, true],
                [language === "zh" ? "排名下滑" : "Moved down", snapshot.fallers, false],
              ] as const
            ).map(([title, rows, up]) => (
              <article
                key={String(title)}
                className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]"
              >
                <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
                  <h4 className="font-bold">{title}</h4>
                  <p className="mt-1 text-sm text-[#64716e]">
                    {language === "zh"
                      ? "对比最近两次同步的快照"
                      : "Between the two most recent snapshots"}
                  </p>
                </div>
                {rows.length ? (
                  <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                    <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                      <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                        <tr>
                          <th className="px-2.5 py-4 md:px-4 text-left">
                            {language === "zh" ? "搜索词" : "Query"}
                          </th>
                          <th
                            style={{ textAlign: "right" }}
                            className="w-28 px-2.5 py-4 md:px-4 text-right"
                          >
                            {language === "zh" ? "排名" : "Position"}
                          </th>
                          <th
                            style={{ textAlign: "right" }}
                            className="w-24 px-3 py-4 md:px-6 text-right"
                          >
                            {language === "zh" ? "变化" : "Change"}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e6e9e1]">
                        {rows.map((row) => (
                          <tr key={row.query} className="hover:bg-[#f8faf5]">
                            <td className="max-w-0 px-2.5 py-4 md:px-4">
                              <span
                                className="block truncate font-semibold text-[#17211f]"
                                title={row.query}
                              >
                                {row.query}
                              </span>
                            </td>
                            <td
                              style={{ textAlign: "right" }}
                              className="px-2.5 py-4 md:px-4 text-right tabular-nums text-[#64716e]"
                            >
                              {row.previousPosition.toFixed(1)} →{" "}
                              <span className="font-black text-[#17211f]">
                                {row.position.toFixed(1)}
                              </span>
                            </td>
                            <td
                              style={{ textAlign: "right" }}
                              className={
                                "px-3 py-4 md:px-6 text-right font-black tabular-nums " +
                                (up ? "text-[#31523d]" : "text-[#b4522b]")
                              }
                            >
                              {(up ? "▲ " : "▼ +") + Math.abs(Math.round(row.delta * 10) / 10)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="p-5 text-sm text-[#64716e]">
                    {language === "zh" ? "暂无明显变化。" : "No significant movement."}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
        <div>
          <p className="text-sm font-bold text-[#0f4c45]">SEO PERFORMANCE</p>
          <h3 className="mt-2 text-2xl font-black">
            {language === "zh"
              ? "关键词与搜索落地页"
              : "Keywords and search landing pages"}
          </h3>
          <p className="mt-2 text-sm text-[#64716e]">
            {language === "zh"
              ? "Search Console 同步的最新 90 天统计快照。"
              : rangeText(rangeDays, language) + " Search Console snapshot."}
          </p>
        </div>
        <SeoChart keywords={snapshot.keywords} language={language} days={rangeDays} />
        <div className="grid gap-5 xl:grid-cols-2">
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "Top 关键词" : "Top keywords"}
              </h4>
            </div>
            {snapshot.keywords.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="w-12 px-3 py-4 md:px-6 text-left">#</th>
                      <th className="px-2.5 py-4 md:px-4 text-left">
                        {language === "zh" ? "搜索词" : "Query"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-24 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "点击" : "Clicks"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-28 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "展示" : "Impressions"}
                      </th>
                      <th style={{ textAlign: "right" }} className="w-28 px-3 py-4 md:px-6 text-right">
                        {language === "zh" ? "平均排名" : "Avg. position"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.keywords.map((row, index) => (
                      <tr key={row.label} className="transition-colors duration-150 hover:bg-[#f8faf5]">
                        <td className="px-3 py-5 md:px-6 font-mono text-xs text-[#89938f]">
                          {String(index + 1).padStart(2, "0")}
                        </td>
                        <td className="max-w-0 px-2.5 py-5 md:px-4">
                          <span
                            className="block truncate font-semibold text-[#17211f]"
                            title={row.label}
                          >
                            {row.label}
                          </span>
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.clicks.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-semibold tabular-nums text-[#41514d]"
                        >
                          {row.impressions.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-3 py-5 md:px-6 text-right font-black tabular-nums text-[#17211f]"
                        >
                          {row.position.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {language === "zh"
                  ? "暂无关键词数据。"
                  : "No keyword data yet."}
              </p>
            )}
          </article>
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "Top SEO 落地页" : "Top SEO landing pages"}
              </h4>
            </div>
            {snapshot.seoPages.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="w-12 px-3 py-4 md:px-6 text-left">#</th>
                      <th className="px-2.5 py-4 md:px-4 text-left">
                        {language === "zh" ? "搜索落地页" : "Search landing page"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-24 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "点击" : "Clicks"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-28 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "展示" : "Impressions"}
                      </th>
                      <th style={{ textAlign: "right" }} className="w-24 px-3 py-4 md:px-6 text-right">
                        CTR
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.seoPages.map((row, index) => (
                      <tr key={row.label} className="transition-colors duration-150 hover:bg-[#f8faf5]">
                        <td className="px-3 py-5 md:px-6 font-mono text-xs text-[#89938f]">
                          {String(index + 1).padStart(2, "0")}
                        </td>
                        <td className="max-w-0 px-2.5 py-5 md:px-4">
                          <a
                            href={
                              (selectedSite?.domain ? "https://" + selectedSite?.domain : "") +
                              row.label
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="block truncate font-mono text-[13px] font-semibold text-[#0f4c45] underline decoration-[#a9ce67] decoration-2 underline-offset-4 hover:text-[#31523d]"
                            title={row.label}
                          >
                            {row.label}
                          </a>
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.clicks.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-semibold tabular-nums text-[#41514d]"
                        >
                          {row.impressions.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-3 py-5 md:px-6 text-right font-black tabular-nums text-[#17211f]"
                        >
                          {Math.round(row.ctr * 1000) / 10}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {language === "zh"
                  ? "暂无搜索落地页数据。"
                  : "No SEO landing-page data yet."}
              </p>
            )}
          </article>
        </div>
        <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
          <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
            <h4 className="font-bold">{language === "zh" ? "关键词 → 页面" : "Keyword to page"}</h4>
            <p className="mt-1 text-sm text-[#64716e]">
              {language === "zh"
                ? "每个搜索词实际由哪个页面在承接排名。"
                : "Which page actually ranks for each query."}
            </p>
          </div>
          {snapshot.queryPages.length ? (
            <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5 overflow-x-auto">
              <table className="w-full text-[13px] leading-6 md:text-[15px]">
                <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                  <tr>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "搜索词" : "Query"}
                    </th>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "承接页面" : "Page"}
                    </th>
                    <th style={{ textAlign: "right" }} className="px-2.5 py-4 md:px-4 text-right">
                      {language === "zh" ? "展现" : "Impr."}
                    </th>
                    <th style={{ textAlign: "right" }} className="px-2.5 py-4 md:px-4 text-right">
                      {language === "zh" ? "点击" : "Clicks"}
                    </th>
                    <th style={{ textAlign: "right" }} className="px-3 py-4 md:px-6 text-right">
                      {language === "zh" ? "排名" : "Pos."}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e6e9e1]">
                  {snapshot.queryPages.map((row) => (
                    <tr
                      key={row.query + "|" + row.pageUrl}
                      className="transition-colors duration-150 hover:bg-[#f8faf5]"
                    >
                      <td className="px-2.5 py-4 md:px-4">
                        <span className="font-semibold text-[#17211f]">{row.query}</span>
                      </td>
                      <td className="max-w-0 px-2.5 py-4 md:px-4">
                        <a
                          href={row.pageUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block truncate font-mono text-xs font-semibold text-[#0f4c45] underline decoration-[#a9ce67] decoration-2 underline-offset-4"
                          title={row.pageUrl}
                        >
                          {row.pageUrl}
                        </a>
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-2.5 py-4 md:px-4 text-right font-semibold tabular-nums text-[#41514d]"
                      >
                        {row.impressions.toLocaleString()}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-2.5 py-4 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                      >
                        {row.clicks.toLocaleString()}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-3 py-4 md:px-6 text-right font-black tabular-nums text-[#17211f]"
                      >
                        {row.position.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="p-5 text-sm text-[#64716e]">
              {language === "zh"
                ? "下次同步后显示关键词与页面的对应关系。"
                : "Keyword-to-page data appears after the next sync."}
            </p>
          )}
        </article>
        {snapshot.cannibalized.length > 0 && (
          <article className="overflow-hidden rounded-2xl border border-[#e8d5a8] bg-[#fffdf7]">
            <div className="border-b border-[#efe2c4] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "关键词同类相食" : "Keyword cannibalization"}
              </h4>
              <p className="mt-1 text-sm text-[#7c6a45]">
                {language === "zh"
                  ? "同一个搜索词有多个页面在争排名，通常意味着内容重复、权重被分散。考虑合并页面或明确各自定位。"
                  : "Several pages compete for the same query, splitting authority. Consider consolidating them."}
              </p>
            </div>
            <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5 overflow-x-auto">
              <table className="w-full text-[13px] leading-6 md:text-[15px]">
                <thead className="border-b border-[#efe2c4] bg-[#fdf6e7] text-[11px] font-bold uppercase tracking-[0.11em] text-[#7c6a45]">
                  <tr>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "搜索词" : "Query"}
                    </th>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "竞争页面" : "Competing page"}
                    </th>
                    <th style={{ textAlign: "right" }} className="px-2.5 py-4 md:px-4 text-right">
                      {language === "zh" ? "展现" : "Impr."}
                    </th>
                    <th style={{ textAlign: "right" }} className="px-3 py-4 md:px-6 text-right">
                      {language === "zh" ? "排名" : "Pos."}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efe2c4]">
                  {snapshot.cannibalized.map((row) => (
                    <tr key={row.query + "|" + row.pageUrl}>
                      <td className="px-2.5 py-4 md:px-4 font-semibold text-[#17211f]">{row.query}</td>
                      <td className="max-w-0 px-2.5 py-4 md:px-4">
                        <a
                          href={row.pageUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block truncate font-mono text-xs font-semibold text-[#8a6d1f] underline decoration-[#e8d5a8] decoration-2 underline-offset-4"
                          title={row.pageUrl}
                        >
                          {row.pageUrl}
                        </a>
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-2.5 py-4 md:px-4 text-right font-semibold tabular-nums text-[#41514d]"
                      >
                        {row.impressions.toLocaleString()}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-3 py-4 md:px-6 text-right font-black tabular-nums text-[#17211f]"
                      >
                        {row.position.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        )}
      </section>
    </>
  );
}
