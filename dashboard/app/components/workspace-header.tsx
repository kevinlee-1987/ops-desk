"use client";
import { useSessionInfo } from "@/app/components/use-session";
import { PRODUCT_BADGE, PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/product";

type Language = "zh" | "en";


/**
 * 侧栏顶部：徽标 + 上位标签 + 产品名。
 *
 * 上位标签在多租户下显示租户名。原来写死的是 LOCAL WORKSPACE —— 面板还是单人本地
 * 工具时那句是对的，现在它是托管的多租户服务，租户看到「LOCAL」只会困惑。
 */
export function WorkspaceHeader({ language }: { language: Language }) {
  const info = useSessionInfo();
  const tenantName = info?.mode === "reacho" ? info.session?.tenantName : undefined;

  return <div className="mb-12 flex items-center gap-3">
    <div className="grid h-10 w-10 place-items-center rounded-2xl bg-[#c7ed7d] font-black text-[#123f3a]">{PRODUCT_BADGE}</div>
    <div className="min-w-0">
      <p className="truncate text-xs text-[#c7ed7d]">
        {tenantName ?? (language === "zh" ? "本机工作区" : "LOCAL WORKSPACE")}
      </p>
      <h1 className="font-bold">{language === "zh" ? PRODUCT_NAME_ZH : PRODUCT_NAME_EN}</h1>
    </div>
  </div>;
}
