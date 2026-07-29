"use client";
import { useEffect, useState } from "react";
import type { SessionInfo } from "@/app/components/account-bar";

type Language = "zh" | "en";
const t = (language: Language, zh: string, en: string) => (language === "zh" ? zh : en);

/**
 * 「怎么让面板能读到我的 GA4 / Search Console」的引导。
 *
 * 这是租户接入时唯一真正会卡住的一步，而且卡住的样子很隐蔽:站点加好了、属性 ID 填了，
 * 同步却一直空着 —— 因为他还没在 Google 后台把我们的服务账号加成查看者。
 *
 * 所以邮箱要能一键复制。让人手抄一串 xxx@yyy.iam.gserviceaccount.com 是最容易出错的做法，
 * 抄错的结果又是「同步没数据」，跟没授权长得一模一样。
 */
export function GoogleAccessGuide({ language }: { language: Language }) {
  const [email, setEmail] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/session")
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => { if (!cancelled) setEmail((value as SessionInfo | null)?.googleServiceAccount ?? null); })
      .catch(() => { /* 引导拿不到邮箱时下面会显示兜底文案 */ });
    return () => { cancelled = true; };
  }, []);

  const copy = async () => {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 非 HTTPS 环境下 clipboard 不可用 —— 邮箱本身是可选中的文本，手动复制即可。
    }
  };

  return <div className="mt-5 rounded-xl border border-[#cfe0dd] bg-[#f2f8f7] p-4">
    <p className="text-sm font-bold text-[#0f4c45]">{t(language, "授权面板读取你的 Google 数据", "Grant the desk access to your Google data")}</p>
    <p className="mt-1 text-xs leading-5 text-[#41514d]">{t(language,
      "面板不会要求你的 Google 密码。它用一个服务账号读取数据，你只需要在自己的 Google 后台把这个账号加为「查看者」。",
      "The desk never asks for your Google password. It reads data through a service account — you only need to add that account as a viewer in your own Google admin.")}</p>

    {email ? <div className="mt-3 flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 select-all break-all rounded-lg border border-[#cfe0dd] bg-white px-3 py-2 font-mono text-xs text-[#0f4c45]">{email}</code>
      <button type="button" onClick={() => void copy()} className="rounded-lg bg-[#0f4c45] px-4 py-2 text-xs font-bold text-white">
        {copied ? t(language, "已复制", "Copied") : t(language, "复制邮箱", "Copy email")}
      </button>
    </div> : <p className="mt-3 rounded-lg border border-[#e8bfae] bg-[#fdf5f2] px-3 py-2 text-xs text-[#8a3b1c]">
      {t(language, "服务端尚未配置 Google 服务账号，请联系管理员。", "The server has no Google service account configured yet. Please contact the administrator.")}
    </p>}

    <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs leading-5 text-[#41514d]">
      <li>{t(language,
        "Google Analytics → 管理 → 媒体资源 → 属性访问管理 → 添加用户，粘贴上面的邮箱，角色选「查看者」。",
        "Google Analytics → Admin → Property → Property Access Management → add user, paste the email above, role: Viewer.")}</li>
      <li>{t(language,
        "Search Console → 设置 → 用户和权限 → 添加用户，粘贴同一个邮箱，权限选「受限」即可。",
        "Search Console → Settings → Users and permissions → add user, same email, permission: Restricted is enough.")}</li>
      <li>{t(language,
        "回到上面填好 GA4 媒体资源 ID 与 Search Console 资源地址，然后点同步。",
        "Fill in the GA4 property ID and Search Console property above, then run a sync.")}</li>
    </ol>

    <p className="mt-3 text-xs leading-5 text-[#7a8582]">{t(language,
      "两处都要加：GA4 管流量，Search Console 管搜索表现，权限是分开的。只加一处的话，同步会有一半是空的。",
      "Both are required: GA4 covers traffic, Search Console covers search performance, and their permissions are separate. Granting only one leaves half the sync empty.")}</p>
  </div>;
}
