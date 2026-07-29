import Link from "next/link";
import { PRODUCT_BADGE, PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/product";
import { authMode } from "@/lib/auth";
import { safeReturnTo } from "@/lib/session";

export const dynamic = "force-dynamic";

/** 回调里那几个短码翻成人话。文案要能直接指向下一步动作,不要只说「失败」。 */
const ERRORS: Record<string, string> = {
  denied: "你在 ReachoAI 授权页选择了拒绝。要使用面板需要允许它读取你的账号信息。",
  missing_code: "授权回调缺少参数，请重新登录。",
  state_expired: "授权超时（超过 10 分钟），请重新登录。",
  state_mismatch: "授权校验失败，请重新登录。若反复出现，请检查浏览器是否拦截了 Cookie。",
  exchange_failed: "无法与 ReachoAI 完成授权，请稍后重试。若持续失败，请联系管理员查看服务端日志。",
  no_tenant: "该 ReachoAI 账号没有归属租户（平台管理员账号无法登录本面板），请改用租户账号。",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const next = safeReturnTo(params.next);
  const error = params.error ? (ERRORS[params.error] ?? "登录失败，请重新试一次。") : null;

  // single 模式下这个页面不该被看到 —— 给一条明确的出路,而不是一个点了没反应的按钮。
  if (authMode() !== "reacho") {
    return (
      <main className="flex min-h-screen items-center justify-center p-4 md:p-7">
        <section className="w-full max-w-md rounded-[28px] border border-[#dfe3da] bg-[#fffefa] p-7 md:p-9">
          <h1 className="text-xl font-black">当前为单人模式</h1>
          <p className="mt-3 text-sm leading-6 text-[#64716e]">
            面板未开启账号登录（<code>OPS_DESK_AUTH_MODE</code> 不是 <code>reacho</code>），
            访问控制由 Tailscale 在网络层完成。
          </p>
          <Link className="mt-5 inline-block text-sm font-bold text-[#0f4c45] underline underline-offset-4" href="/">
            返回面板
          </Link>
        </section>
      </main>
    );
  }

  // 配色跟面板保持一致（深青 #0f4c45 / 暖白 #fffefa）——登录页是第一眼看到的界面，
  // 用另一套颜色会让人以为跳到了别的系统。
  return (
    <main className="flex min-h-screen items-center justify-center p-4 md:p-7">
      <section className="w-full max-w-md rounded-[28px] border border-[#dfe3da] bg-[#fffefa] p-7 md:p-9">
        <div className="mb-8 flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-2xl bg-[#c7ed7d] font-black text-[#123f3a]">{PRODUCT_BADGE}</div>
          <div>
            <p className="text-xs font-bold text-[#0f4c45]">{PRODUCT_NAME_EN.toUpperCase()}</p>
            <h1 className="font-bold">{PRODUCT_NAME_ZH}</h1>
          </div>
        </div>

        <h2 className="text-2xl font-black tracking-tight">用 ReachoAI 账号登录</h2>
        <p className="mt-3 text-sm leading-6 text-[#64716e]">
          点下面的按钮会跳转到 ReachoAI 授权，登录后自动回到这里。
        </p>

        {error ? (
          <p className="mt-5 rounded-xl border border-[#e8bfae] bg-[#fdf5f2] px-4 py-3 text-sm leading-6 text-[#8a3b1c]">
            {error}
          </p>
        ) : null}

        <a
          className="mt-6 block rounded-xl bg-[#0f4c45] px-5 py-3 text-center text-sm font-bold text-white hover:bg-[#123f3a]"
          href={`/api/auth/login?next=${encodeURIComponent(next)}`}
        >
          用 ReachoAI 账号登录
        </a>
      </section>
    </main>
  );
}
