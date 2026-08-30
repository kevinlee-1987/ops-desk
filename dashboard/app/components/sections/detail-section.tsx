"use client";
import type { DashboardSnapshot, Site } from "@/lib/types";
import type { Language } from "@/lib/i18n";
import { rangeText } from "@/lib/i18n";
import { TrafficCharts } from "@/app/components/analytics-charts";
import { RealtimePanel } from "@/app/components/realtime-panel";
import { getChannelLabel, getContactLabel } from "@/lib/channel-label";

export function DetailSection({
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
        <div>
          <p className="text-sm font-bold text-[#0f4c45]">TRAFFIC DETAIL</p>
          <h3 className="mt-2 text-2xl font-black">
            {language === "zh"
              ? "流量来源与落地页"
              : "Traffic sources and landing pages"}
          </h3>
          <p className="mt-2 text-sm text-[#64716e]">
            {language === "zh"
              ? "以近 28 天为统计窗口。"
              : rangeText(rangeDays, language) + "."}
          </p>
        </div>
        <TrafficCharts
          trend={snapshot.trafficTrend}
          sources={snapshot.trafficSources}
          language={language}
          days={rangeDays}
        />
        <div className="grid gap-5 xl:grid-cols-2">
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "流量来源" : "Traffic sources"}
              </h4>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "GA4 会话默认渠道组"
                  : "GA4 session default channel group"}
              </p>
            </div>
            {snapshot.trafficSources.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="w-12 px-3 py-4 md:px-6 text-left">#</th>
                      <th className="px-2.5 py-4 md:px-4 text-left">
                        {language === "zh" ? "渠道" : "Channel"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-28 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "会话" : "Sessions"}
                      </th>
                      <th style={{ textAlign: "right" }} className="w-28 px-3 py-4 md:px-6 text-right">
                        {language === "zh" ? "用户" : "Users"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.trafficSources.map((row, index) => (
                      <tr key={row.label} className="transition-colors duration-150 hover:bg-[#f8faf5]">
                        <td className="px-3 py-5 md:px-6 font-mono text-xs text-[#89938f]">
                          {String(index + 1).padStart(2, "0")}
                        </td>
                        <td className="px-2.5 py-5 md:px-4 font-semibold text-[#17211f]">
                          {getChannelLabel(row.label, language)}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.sessions.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-3 py-5 md:px-6 text-right font-black tabular-nums text-[#17211f]"
                        >
                          {row.users.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {language === "zh"
                  ? "同步后暂无来源数据。"
                  : "No source data yet."}
              </p>
            )}
          </article>
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "Top 落地页" : "Top landing pages"}
              </h4>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "按 GA4 页面浏览量排序"
                  : "Ranked by GA4 page views"}
              </p>
            </div>
            {snapshot.landingPages.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="w-12 px-3 py-4 md:px-6 text-left">#</th>
                      <th className="px-2.5 py-4 md:px-4 text-left">
                        {language === "zh" ? "落地页 URL" : "Landing page URL"}
                      </th>
                      <th style={{ textAlign: "right" }} className="w-32 px-3 py-4 md:px-6 text-right">
                        {language === "zh" ? "页面浏览" : "Page views"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.landingPages.map((row, index) => (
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
                          className="px-3 py-5 md:px-6 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.pageViews.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {language === "zh"
                  ? "同步后暂无落地页数据。"
                  : "No landing-page data yet."}
              </p>
            )}
          </article>
        </div>
        <div className="grid gap-5 xl:grid-cols-2">
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">{language === "zh" ? "国家 / 地区" : "Countries"}</h4>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "绿色标记 = 命中该站点设定的目标市场"
                  : "Highlighted rows match the site target market"}
              </p>
            </div>
            {snapshot.countries.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="w-12 px-3 py-4 md:px-6 text-left">#</th>
                      <th className="px-2.5 py-4 md:px-4 text-left">
                        {language === "zh" ? "国家" : "Country"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-24 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "用户" : "Users"}
                      </th>
                      <th style={{ textAlign: "right" }} className="w-28 px-3 py-4 md:px-6 text-right">
                        {language === "zh" ? "会话" : "Sessions"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.countries.map((row, index) => (
                      <tr
                        key={row.label}
                        className={
                          "transition-colors duration-150 " +
                          (row.isTarget ? "bg-[#f3ffe0] hover:bg-[#ecfbd4]" : "hover:bg-[#f8faf5]")
                        }
                      >
                        <td className="px-3 py-5 md:px-6 font-mono text-xs text-[#89938f]">
                          {String(index + 1).padStart(2, "0")}
                        </td>
                        <td className="max-w-0 px-2.5 py-5 md:px-4">
                          <span
                            className="block truncate font-semibold text-[#17211f]"
                            title={row.label}
                          >
                            {row.label}
                            {row.isTarget && (
                              <span className="ml-2 rounded-full bg-[#c7ed7d] px-2 py-0.5 text-[10px] font-bold text-[#31523d]">
                                {language === "zh" ? "目标" : "TARGET"}
                              </span>
                            )}
                          </span>
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.users.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-3 py-5 md:px-6 text-right font-semibold tabular-nums text-[#41514d]"
                        >
                          {row.sessions.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {language === "zh"
                  ? "下次同步后显示国家分布。"
                  : "Country data appears after the next sync."}
              </p>
            )}
          </article>
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">{language === "zh" ? "来源明细" : "Source / medium"}</h4>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "渠道大类之下的具体来源，如 chatgpt.com"
                  : "The specific referrers behind each channel"}
              </p>
            </div>
            {snapshot.sources.length ? (
              <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
                <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                  <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                    <tr>
                      <th className="w-12 px-3 py-4 md:px-6 text-left">#</th>
                      <th className="px-2.5 py-4 md:px-4 text-left">
                        {language === "zh" ? "来源 / 媒介" : "Source / medium"}
                      </th>
                      <th
                        style={{ textAlign: "right" }}
                        className="w-24 px-2.5 py-4 md:px-4 text-right"
                      >
                        {language === "zh" ? "用户" : "Users"}
                      </th>
                      <th style={{ textAlign: "right" }} className="w-28 px-3 py-4 md:px-6 text-right">
                        {language === "zh" ? "会话" : "Sessions"}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e6e9e1]">
                    {snapshot.sources.map((row, index) => (
                      <tr
                        key={row.source + "/" + row.medium}
                        className="transition-colors duration-150 hover:bg-[#f8faf5]"
                      >
                        <td className="px-3 py-5 md:px-6 font-mono text-xs text-[#89938f]">
                          {String(index + 1).padStart(2, "0")}
                        </td>
                        <td className="max-w-0 px-2.5 py-5 md:px-4">
                          <span
                            className="block truncate font-semibold text-[#17211f]"
                            title={row.source + " / " + row.medium}
                          >
                            {row.source}
                            <span className="ml-1.5 font-mono text-xs font-normal text-[#89938f]">
                              / {row.medium}
                            </span>
                          </span>
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.users.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-3 py-5 md:px-6 text-right font-semibold tabular-nums text-[#41514d]"
                        >
                          {row.sessions.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="p-5 text-sm text-[#64716e]">
                {language === "zh"
                  ? "下次同步后显示来源明细。"
                  : "Source detail appears after the next sync."}
              </p>
            )}
          </article>
        </div>
        <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
          <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
            <h4 className="font-bold">{language === "zh" ? "设备" : "Devices"}</h4>
            <p className="mt-1 text-sm text-[#64716e]">
              {language === "zh"
                ? "B2B 采购决策多发生在桌面端，移动端占比过高通常意味着流量结构不匹配。"
                : "B2B buying decisions skew to desktop; a mobile-heavy mix usually signals a traffic-quality problem."}
            </p>
          </div>
          {snapshot.devices.length ? (
            <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5">
              <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
                <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                  <tr>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "设备" : "Device"}
                    </th>
                    <th style={{ textAlign: "right" }} className="w-24 px-2.5 py-4 md:px-4 text-right">
                      {language === "zh" ? "用户" : "Users"}
                    </th>
                    <th style={{ textAlign: "right" }} className="w-24 px-2.5 py-4 md:px-4 text-right">
                      {language === "zh" ? "会话" : "Sessions"}
                    </th>
                    <th style={{ textAlign: "right" }} className="w-24 px-3 py-4 md:px-6 text-right">
                      {language === "zh" ? "占比" : "Share"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e6e9e1]">
                  {(() => {
                    const total = snapshot.devices.reduce((sum, row) => sum + row.users, 0);
                    return snapshot.devices.map((row) => (
                      <tr key={row.label} className="transition-colors duration-150 hover:bg-[#f8faf5]">
                        <td className="px-2.5 py-5 md:px-4 font-semibold text-[#17211f]">
                          {row.label}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                        >
                          {row.users.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-2.5 py-5 md:px-4 text-right font-semibold tabular-nums text-[#41514d]"
                        >
                          {row.sessions.toLocaleString()}
                        </td>
                        <td
                          style={{ textAlign: "right" }}
                          className="px-3 py-5 md:px-6 text-right font-black tabular-nums text-[#17211f]"
                        >
                          {total ? Math.round((row.users / total) * 1000) / 10 : 0}%
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="p-5 text-sm text-[#64716e]">
              {language === "zh"
                ? "下次同步后显示设备分布。"
                : "Device data appears after the next sync."}
            </p>
          )}
        </article>
        {snapshot.outboundClicks.length > 0 && (
          <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
            <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
              <h4 className="font-bold">
                {language === "zh" ? "出站联系点击" : "Outbound contact clicks"}
              </h4>
              <p className="mt-1 text-sm text-[#64716e]">
                {language === "zh"
                  ? "客户点 WhatsApp、Messenger 这类链接跳出站点的次数，按渠道拆。这是询盘的上游意向信号 —— 链接跳出去后 UTM 就没了，所以它只能回答「哪个渠道在推动客户想联系你」，对应不到具体某一条询盘。"
                  : "Clicks on WhatsApp, Messenger and similar links that leave the site, split by channel. UTM does not survive the jump, so this answers which channel drives contact intent -- it cannot be tied to an individual inquiry."}
              </p>
            </div>
            <div className="px-4 pb-4 pt-3 md:px-5 md:pb-5 overflow-x-auto">
              <table className="w-full text-[13px] leading-6 md:text-[15px]">
                <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">
                  <tr>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "联系方式" : "Contact"}
                    </th>
                    <th className="px-2.5 py-4 md:px-4 text-left">
                      {language === "zh" ? "来源渠道" : "Channel"}
                    </th>
                    <th style={{ textAlign: "right" }} className="w-24 px-2.5 py-4 md:px-4 text-right">
                      {language === "zh" ? "点击" : "Clicks"}
                    </th>
                    <th style={{ textAlign: "right" }} className="w-24 px-3 py-4 md:px-6 text-right">
                      {language === "zh" ? "人数" : "Users"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e6e9e1]">
                  {snapshot.outboundClicks.map((row) => (
                    <tr
                      key={row.domain + "|" + row.channel}
                      className={
                        row.isContact ? "bg-[#f7ffe8] hover:bg-[#f1fbdd]" : "hover:bg-[#f8faf5]"
                      }
                    >
                      <td className="px-2.5 py-4 md:px-4">
                        <span className="font-semibold text-[#17211f]">
                          {getContactLabel(row.domain)}
                        </span>
                        {row.isContact && (
                          <span className="ml-2 rounded-full bg-[#c7ed7d] px-2 py-0.5 text-[10px] font-bold text-[#31523d]">
                            {language === "zh" ? "询盘入口" : "CONTACT"}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-4 md:px-4 text-[#41514d]">
                        {getChannelLabel(row.channel, language)}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-2.5 py-4 md:px-4 text-right font-black tabular-nums text-[#0f4c45]"
                      >
                        {row.events.toLocaleString()}
                      </td>
                      <td
                        style={{ textAlign: "right" }}
                        className="px-3 py-4 md:px-6 text-right font-semibold tabular-nums text-[#41514d]"
                      >
                        {row.users.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        )}
        <RealtimePanel key={selectedSite?.id} siteId={selectedSite?.id} language={language} />
      </section>
    </>
  );
}
