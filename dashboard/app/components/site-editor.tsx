"use client";
import { useState } from "react";
import type { Site } from "@/lib/types";
import { GoogleAccessGuide } from "@/app/components/google-access-guide";

type Language = "zh" | "en";
const t = (language: Language, zh: string, en: string) => language === "zh" ? zh : en;

const FIELDS = [
  { key: "name", zh: "站点名称", en: "Site name", hint: ["", ""] },
  { key: "domain", zh: "域名", en: "Domain", hint: ["不带 https://，例如 example.com", "Without https://, e.g. example.com"] },
  { key: "ga4PropertyId", zh: "GA4 Property ID", en: "GA4 Property ID", hint: ["纯数字媒体资源 ID，不是 G- 开头的衡量 ID", "The numeric property ID, not the G- measurement ID"] },
  { key: "gscSiteUrl", zh: "Search Console 资源", en: "Search Console property", hint: ["域名资源填 sc-domain:example.com", "Use sc-domain:example.com for a domain property"] },
  { key: "targetCountry", zh: "目标市场", en: "Target market", hint: ["可填国家或区域，多个用逗号分隔。国家名要和 GA4 一致（United States）；区域可写「北美」「欧洲」「东南亚」，按 GA4 的大洲/次大洲判断。", "Countries or regions, comma separated. Country names must match GA4 (United States); regions such as North America or Europe are matched on GA4 continent / sub-continent."] },
  { key: "currency", zh: "货币", en: "Currency", hint: ["三位代码，例如 USD", "Three-letter code, e.g. USD"] },
  { key: "timezone", zh: "时区", en: "Timezone", hint: ["填 GA4 属性里设的那个时区（IANA 名，如 America/Los_Angeles），不是你所在的时区。两边不一致会让统计窗口切错天。", "Must match the GA4 property timezone (IANA name, e.g. America/Los_Angeles), not your own. A mismatch cuts the reporting windows on the wrong days."] },
  { key: "language", zh: "语言", en: "Language", hint: ["例如 en", "e.g. en"] },
] as const;

export function SiteEditor({ site, language, onSaved, onDeleted, onClose }: {
  site: Site; language: Language;
  onSaved: (site: Site) => void; onDeleted: (siteId: string) => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirmDomain, setConfirmDomain] = useState("");
  const [showDelete, setShowDelete] = useState(false);

  const patch = async (body: Record<string, unknown>, message: string) => {
    setBusy(true);
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(site.id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { site?: Site; error?: string };
      if (!response.ok || !result.site) { setNotice(result.error ?? t(language, "保存失败。", "Save failed.")); return; }
      onSaved(result.site);
      setNotice(message);
    } catch {
      setNotice(t(language, "保存请求失败。", "Save request failed."));
    } finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(site.id) + "?confirm=" + encodeURIComponent(confirmDomain), { method: "DELETE" });
      const result = await response.json() as { message?: string; status?: string };
      if (result.status !== "deleted") { setNotice(result.message ?? t(language, "删除失败。", "Delete failed.")); return; }
      onDeleted(site.id);
    } catch {
      setNotice(t(language, "删除请求失败。", "Delete request failed."));
    } finally { setBusy(false); }
  };

  return <section className="mx-auto max-w-3xl rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6 md:p-8">
    <button onClick={onClose} className="mb-7 text-sm font-bold text-[#0f4c45] underline underline-offset-4">{t(language, "← 返回站点管理", "← Back to site management")}</button>
    <div className="border-b border-[#e6e9e1] pb-6">
      <p className="text-sm font-bold text-[#0f4c45]">{t(language, "站点设置", "SITE SETTINGS")}</p>
      <h3 className="mt-2 text-2xl font-black">{site.name}</h3>
      <p className="mt-2 text-sm text-[#64716e]">{site.domain}</p>
    </div>
    {notice && <div className="mt-5 rounded-xl border border-[#c7ed7d] bg-[#f7ffe8] px-4 py-3 text-sm text-[#31523d]">{notice}</div>}

    <form className="mt-7 grid gap-5 md:grid-cols-2" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const body: Record<string, unknown> = {};
      for (const field of FIELDS) body[field.key] = String(form.get(field.key) ?? "");
      body.responseSlaHours = Number(form.get("responseSlaHours") ?? 24);
      void patch(body, t(language, "站点设置已保存。", "Site settings saved."));
    }}>
      {FIELDS.map((field) => <label key={field.key} className="block">
        <span className="mb-2 block text-sm font-bold">{t(language, field.zh, field.en)}</span>
        <input name={field.key} defaultValue={String(site[field.key as keyof Site] ?? "")} className="w-full rounded-xl border border-[#d4dcd2] bg-white px-4 py-2.5 outline-none focus:border-[#0f4c45]" />
        {field.hint[0] && <span className="mt-1.5 block text-xs text-[#7a8582]">{t(language, field.hint[0], field.hint[1])}</span>}
      </label>)}
      <label className="block">
        <span className="mb-2 block text-sm font-bold">{t(language, "首次响应目标（小时）", "First-response target (hours)")}</span>
        <input name="responseSlaHours" type="number" min={1} defaultValue={site.responseSlaHours} className="w-full rounded-xl border border-[#d4dcd2] bg-white px-4 py-2.5 outline-none focus:border-[#0f4c45]" />
        <span className="mt-1.5 block text-xs text-[#7a8582]">{t(language, "超过这个时长仍未响应的询盘会进告警和周报待办。", "Leads unanswered past this target raise an alert and a report to-do.")}</span>
      </label>
      <div className="md:col-span-2"><button disabled={busy} type="submit" className="rounded-xl bg-[#0f4c45] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{t(language, "保存设置", "Save settings")}</button></div>
    </form>

    {/* 授权引导紧跟在属性 ID 后面：填 ID 和去 Google 授权是同一件事的两半，
        分开放的话必然有人只做了前一半，然后对着空数据找原因。 */}
    <GoogleAccessGuide language={language} />

    <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f3f5ef] p-4">
      <div>
        <p className="text-sm font-bold">{t(language, "监控开关", "Monitoring")}</p>
        <p className="mt-1 text-xs text-[#64716e]">{t(language, "停用后自动同步会跳过这个站点，历史数据保留。", "When off, automatic sync skips this site. Stored history is kept.")}</p>
      </div>
      <button disabled={busy} onClick={() => void patch({ enabled: !site.enabled }, site.enabled ? t(language, "已停用监控。", "Monitoring disabled.") : t(language, "已启用监控。", "Monitoring enabled."))}
        className={"rounded-xl px-4 py-2 text-sm font-bold " + (site.enabled ? "bg-[#dcefbf] text-[#31523d]" : "bg-[#e6e9e1] text-[#64716e]")}>
        {site.enabled ? t(language, "已启用 · 点击停用", "Enabled - click to disable") : t(language, "已停用 · 点击启用", "Disabled - click to enable")}
      </button>
    </div>

    <div className="mt-5 rounded-xl border border-[#e8bfae] bg-[#fdf5f2] p-4">
      <p className="text-sm font-bold text-[#8a3b1c]">{t(language, "删除站点", "Delete site")}</p>
      <p className="mt-1 text-xs leading-5 text-[#8a3b1c]">{t(language,
        "会连同这个站点的全部历史指标、关键词库、询盘和订单一起删除，不可恢复。只是暂时不想同步的话，用上面的停用开关。",
        "This removes every stored metric, keyword, lead and order for this site and cannot be undone. To pause syncing instead, use the toggle above.")}</p>
      {showDelete ? <div className="mt-3 flex flex-wrap items-center gap-2">
        <input value={confirmDomain} onChange={(event) => setConfirmDomain(event.target.value)} placeholder={site.domain}
          className="min-w-56 flex-1 rounded-lg border border-[#e8bfae] bg-white px-3 py-2 font-mono text-sm outline-none focus:border-[#8a3b1c]" />
        <button disabled={busy || confirmDomain.trim().toLowerCase() !== site.domain.toLowerCase()} onClick={() => void remove()}
          className="rounded-lg bg-[#8a3b1c] px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{t(language, "确认删除", "Delete permanently")}</button>
        <button onClick={() => { setShowDelete(false); setConfirmDomain(""); }} className="rounded-lg border border-[#cfd8cc] bg-white px-4 py-2 text-sm font-bold text-[#41514d]">{t(language, "取消", "Cancel")}</button>
        <span className="w-full text-xs text-[#8a3b1c]">{t(language, "输入域名 " + site.domain + " 以确认。", "Type " + site.domain + " to confirm.")}</span>
      </div> : <button onClick={() => setShowDelete(true)} className="mt-3 rounded-lg border border-[#8a3b1c] px-4 py-2 text-sm font-bold text-[#8a3b1c]">{t(language, "我要删除这个站点", "Delete this site")}</button>}
    </div>
  </section>;
}
