"use client";

import { useEffect, useState } from "react";
import type { AiAnalysis, AiProvider } from "@/lib/types";

type Props = { siteId?: string; days: 7 | 28 | 90; language: "zh" | "en" };

export function AiAnalysisPanel({ siteId, days, language }: Props) {
  const zh = language === "zh";
  const copy = zh ? {
    eyebrow: "AI ANALYSIS",
    title: "\u4ece\u6570\u636e\u5230\u53ef\u6267\u884c\u7684\u589e\u957f\u5efa\u8bae",
    note: "\u57fa\u4e8e\u5f53\u524d\u7ad9\u70b9\u548c\u65f6\u95f4\u7a97\u53e3\u7684 GA4 \u4e0e Search Console \u771f\u5b9e\u6570\u636e\u3002\u6a21\u578b\u4e0d\u4f1a\u8bbf\u95ee\u4f60\u672a\u9009\u62e9\u7684\u7ad9\u70b9\u3002",
    analyze: "\u5f00\u59cb AI \u5206\u6790",
    analyzing: "\u6b63\u5728\u5206\u6790...",
    provider: "\u5206\u6790\u6a21\u578b",
    configure: "\u6a21\u578b\u63a5\u53e3\u914d\u7f6e",
    closeConfig: "\u6536\u8d77\u914d\u7f6e",
    noProvider: "\u8bf7\u5148\u6dfb\u52a0\u4e00\u4e2a\u6a21\u578b\u63a5\u53e3\u3002",
    configTitle: "\u6dfb\u52a0\u6a21\u578b\u63a5\u53e3",
    configNote: "API Key \u4ec5\u4fdd\u5b58\u5728\u6b64\u7535\u8111\u7684\u672c\u5730\u6570\u636e\u5e93\u4e2d\uff0c\u4e0d\u4f1a\u8fd4\u56de\u5230\u6d4f\u89c8\u5668\u6216\u663e\u793a\u5728\u9875\u9762\u4e0a\u3002",
    name: "\u540d\u79f0",
    protocol: "\u63a5\u53e3\u7c7b\u578b",
    endpoint: "\u63a5\u53e3\u5730\u5740",
    model: "\u6a21\u578b\u540d\u79f0",
    apiKey: "API Key",
    save: "\u4fdd\u5b58\u63a5\u53e3",
    saving: "\u4fdd\u5b58\u4e2d...",
    responses: "OpenAI Responses API",
    compatible: "OpenAI \u517c\u5bb9\u63a5\u53e3\uff08\u5176\u4ed6\uff09",
    deepseek: "DeepSeek",
    gemini: "Gemini",
    endpointHelp: "OpenAI \u8bf7\u4f7f\u7528 https://api.openai.com/v1/responses\u3002\u517c\u5bb9\u63a5\u53e3\u586b\u5199\u57fa\u7840 URL\uff08\u7cfb\u7edf\u4f1a\u81ea\u52a8\u8ffd\u52a0 /chat/completions\uff09\u3002",
    result: "\u5206\u6790\u7ed3\u679c",
    period: "\u5206\u6790\u7a97\u53e3",
    local: "\u672c\u5730\u4fdd\u5b58",
  } : {
    eyebrow: "AI ANALYSIS",
    title: "Turn data into actionable growth decisions",
    note: "Uses real GA4 and Search Console data from the selected site and date range only.",
    analyze: "Run AI analysis",
    analyzing: "Analyzing...",
    provider: "Analysis model",
    configure: "Configure model interfaces",
    closeConfig: "Close configuration",
    noProvider: "Add a model interface before running an analysis.",
    configTitle: "Add a model interface",
    configNote: "The API key is saved only in this computer's local database. It is never returned to the browser or displayed in this page.",
    name: "Name",
    protocol: "Protocol",
    endpoint: "Endpoint",
    model: "Model",
    apiKey: "API key",
    save: "Save interface",
    saving: "Saving...",
    responses: "OpenAI Responses API",
    compatible: "OpenAI-compatible (other)",
    deepseek: "DeepSeek",
    gemini: "Gemini",
    endpointHelp: "For OpenAI use https://api.openai.com/v1/responses. For compatible APIs enter the base URL; the app appends /chat/completions.",
    result: "Analysis result",
    period: "Analysis window",
    local: "LOCAL",
  };
  const [providers, setProviders] = useState<AiProvider[]>([]);
  const [providerId, setProviderId] = useState("");
  const [showConfig, setShowConfig] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [analysis, setAnalysis] = useState<AiAnalysis | null>(null);
  const [name, setName] = useState("OpenAI");
  const [protocol, setProtocol] = useState<"responses" | "chat_completions" | "deepseek" | "gemini">("responses");
  const [endpoint, setEndpoint] = useState("https://api.openai.com/v1/responses");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState("");

  const loadProviders = async () => {
    const response = await fetch("/api/ai/providers");
    const data = await response.json() as { providers?: AiProvider[] };
    const items = data.providers ?? [];
    setProviders(items);
    setProviderId((current) => current || items[0]?.id || "");
  };

  // 推到微任务里执行：直接在 effect 体内同步触发 setState 会造成级联渲染。
  useEffect(() => { queueMicrotask(() => { void loadProviders(); }); }, []);

  const changeProtocol = (next: "responses" | "chat_completions" | "deepseek" | "gemini") => {
    setProtocol(next);
    if (next === "responses") { setName("OpenAI"); setEndpoint("https://api.openai.com/v1/responses"); }
    else if (next === "deepseek") { setName("DeepSeek"); setEndpoint("https://api.deepseek.com"); }
    else if (next === "gemini") { setName("Gemini"); setEndpoint("https://generativelanguage.googleapis.com/v1beta"); }
    else { setName(""); setEndpoint(""); }
  };

  const saveProvider = async () => {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/ai/providers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, protocol, endpoint, model, apiKey }) });
      const data = await response.json() as { provider?: AiProvider; error?: string };
      if (!response.ok || !data.provider) throw new Error(data.error ?? "Could not save the provider.");
      setProviders((current) => [...current, data.provider!]);
      setProviderId(data.provider.id);
      setApiKey("");
      setShowConfig(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the provider.");
    } finally {
      setSaving(false);
    }
  };

  const loadModels = async () => {
    setLoadingModels(true); setError(""); setTestMessage("");
    try {
      const response = await fetch("/api/ai/models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ protocol, endpoint, apiKey }) });
      const data = await response.json() as { models?: string[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not load models.");
      setModelOptions(data.models ?? []);
      if (!model && data.models?.[0]) setModel(data.models[0]);
      setTestMessage((data.models?.length ?? 0) + (zh ? "\u4e2a\u53ef\u7528\u6a21\u578b\u5df2\u52a0\u8f7d" : " models loaded"));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load models."); } finally { setLoadingModels(false); }
  };

  const testConnection = async () => {
    setTesting(true); setError(""); setTestMessage("");
    try {
      const response = await fetch("/api/ai/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ protocol, endpoint, apiKey, model }) });
      const data = await response.json() as { message?: string; preview?: string; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Connection test failed.");
      setTestMessage((zh ? "\u6d4b\u8bd5\u901a\u8fc7" : "Connection test passed") + (data.preview ? ": " + data.preview : ""));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Connection test failed."); } finally { setTesting(false); }
  };

  const runAnalysis = async () => {
    if (!siteId || !providerId) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/ai/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ siteId, providerId, days, language }) });
      const data = await response.json() as { analysis?: AiAnalysis; error?: string };
      if (!response.ok || !data.analysis) throw new Error(data.error ?? "AI analysis failed.");
      setAnalysis(data.analysis);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "AI analysis failed.");
    } finally {
      setLoading(false);
    }
  };

  return <section className="space-y-5">
    <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
      <div><p className="text-sm font-bold text-[#0f4c45]">{copy.eyebrow}</p><h3 className="mt-2 text-2xl font-black">{copy.title}</h3><p className="mt-2 max-w-3xl text-sm leading-6 text-[#64716e]">{copy.note}</p></div>
      <div className="flex flex-wrap gap-2"><span className="rounded-xl bg-[#eef0ea] px-3 py-2 text-sm font-bold text-[#41514d]">{copy.period}: {days} {zh ? "\u5929" : "days"}</span><button onClick={() => setShowConfig((current) => !current)} className="rounded-xl border border-[#0f4c45] bg-white px-4 py-2 text-sm font-bold text-[#0f4c45]">{showConfig ? copy.closeConfig : copy.configure}</button></div>
    </div>

    {showConfig && <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5 md:p-6"><div className="flex items-start justify-between gap-4"><div><h4 className="font-bold">{copy.configTitle}</h4><p className="mt-1 max-w-2xl text-sm leading-6 text-[#64716e]">{copy.configNote}</p></div><span className="rounded-full bg-[#dcefbf] px-3 py-1 text-xs font-bold text-[#31523d]">{copy.local}</span></div><div className="mt-5 grid gap-3 md:grid-cols-2"><label className="block"><span className="mb-1.5 block text-xs font-bold text-[#64716e]">{copy.protocol}</span><select value={protocol} onChange={(event) => changeProtocol(event.target.value as "responses" | "chat_completions" | "deepseek" | "gemini")} className="w-full rounded-xl border border-[#d4dcd2] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#0f4c45]"><option value="responses">{copy.responses}</option><option value="deepseek">{copy.deepseek}</option><option value="gemini">{copy.gemini}</option><option value="chat_completions">{copy.compatible}</option></select></label><label className="block"><span className="mb-1.5 block text-xs font-bold text-[#64716e]">{copy.name}</span><input value={name} onChange={(event) => setName(event.target.value)} className="w-full rounded-xl border border-[#d4dcd2] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#0f4c45]" /></label><label className="block"><span className="mb-1.5 block text-xs font-bold text-[#64716e]">{copy.endpoint}</span><input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://..." className="w-full rounded-xl border border-[#d4dcd2] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#0f4c45]" /></label><label className="block"><span className="mb-1.5 block text-xs font-bold text-[#64716e]">{copy.model}</span><input value={model} list="ai-model-options" onChange={(event) => setModel(event.target.value)} placeholder={zh ? "\u4f8b\uff1agpt-4.1-mini" : "Example: gpt-4.1-mini"} className="w-full rounded-xl border border-[#d4dcd2] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#0f4c45]" /></label><label className="block md:col-span-2"><span className="mb-1.5 block text-xs font-bold text-[#64716e]">{copy.apiKey}</span><input type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="sk-..." className="w-full rounded-xl border border-[#d4dcd2] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#0f4c45]" /><span className="mt-2 block text-xs leading-5 text-[#7a8582]">{copy.endpointHelp}</span></label></div>{modelOptions.length>0&&<datalist id="ai-model-options">{modelOptions.map((item)=><option key={item} value={item}/>)}</datalist>}<div className="mt-5 flex flex-wrap items-center gap-3"><button disabled={loadingModels || !endpoint || !apiKey} onClick={loadModels} className="rounded-xl border border-[#0f4c45] bg-white px-4 py-2.5 text-sm font-bold text-[#0f4c45] disabled:opacity-50">{loadingModels ? (zh ? "\u83b7\u53d6\u4e2d..." : "Loading...") : (zh ? "\u6309 Key \u83b7\u53d6\u6a21\u578b" : "Load models by key")}</button><button disabled={testing || !endpoint || !apiKey || !model} onClick={testConnection} className="rounded-xl border border-[#cfd8cc] bg-white px-4 py-2.5 text-sm font-bold text-[#41514d] disabled:opacity-50">{testing ? (zh ? "\u6d4b\u8bd5\u4e2d..." : "Testing...") : (zh ? "\u6d4b\u8bd5\u63a5\u53e3" : "Test connection")}</button>{testMessage&&<span className="text-sm text-[#31523d]">{testMessage}</span>}</div><button disabled={saving} onClick={saveProvider} className="mt-5 rounded-xl bg-[#0f4c45] px-5 py-3 text-sm font-bold text-white disabled:opacity-60">{saving ? copy.saving : copy.save}</button></article>}

    {error && <div className="rounded-xl border border-[#ebc6bd] bg-[#fff3ef] px-4 py-3 text-sm text-[#8c3d2e]">{error}</div>}
    <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5 md:p-6"><div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"><div className="min-w-0"><h4 className="font-bold">{copy.provider}</h4>{providers.length ? <select value={providerId} onChange={(event) => setProviderId(event.target.value)} className="mt-3 w-full max-w-lg rounded-xl border border-[#d4dcd2] bg-white px-3 py-2.5 text-sm font-semibold text-[#17211f] outline-none focus:border-[#0f4c45]">{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name} / {provider.model}</option>)}</select> : <p className="mt-2 text-sm text-[#64716e]">{copy.noProvider}</p>}</div><button disabled={!siteId || !providerId || loading} onClick={runAnalysis} className="rounded-xl bg-[#0f4c45] px-5 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{loading ? copy.analyzing : copy.analyze}</button></div></article>

    {analysis && <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5 md:p-6"><div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#e6e9e1] pb-4"><h4 className="font-bold">{copy.result}</h4><p className="text-xs text-[#7a8582]">{analysis.provider} / {analysis.model} / {new Date(analysis.generatedAt).toLocaleString()}</p></div><div className="whitespace-pre-wrap pt-5 text-sm leading-7 text-[#263431]">{analysis.content}</div></article>}
  </section>;
}
