import "server-only";

type Protocol = "responses" | "chat_completions" | "deepseek" | "gemini";
export type ProviderInput = { protocol: Protocol; endpoint: string; apiKey: string; model?: string };

function normalizedEndpoint(value: string) {
  return value.replace(/\/$/, "");
}

function chatEndpoint(value: string) {
  const endpoint = normalizedEndpoint(value);
  return endpoint.endsWith("/chat/completions") ? endpoint : endpoint + "/chat/completions";
}

function modelsEndpoint(input: ProviderInput) {
  const endpoint = normalizedEndpoint(input.endpoint);
  if (input.protocol === "gemini") return endpoint + "/models?pageSize=100";
  if (input.protocol === "responses") return endpoint.replace(/\/responses$/, "") + "/models";
  return endpoint.endsWith("/chat/completions") ? endpoint.replace(/\/chat\/completions$/, "") + "/models" : endpoint + "/models";
}

function headers(input: ProviderInput): Record<string, string> {
  return input.protocol === "gemini" ? { "x-goog-api-key": input.apiKey } : { Authorization: "Bearer " + input.apiKey };
}

function textFrom(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const value = data as Record<string, unknown>;
  if (typeof value.output_text === "string") return value.output_text;
  if (Array.isArray(value.choices)) {
    const first = value.choices[0];
    const message = first && typeof first === "object" ? (first as Record<string, unknown>).message : null;
    if (message && typeof message === "object") {
      const value = message as Record<string, unknown>;
      if (typeof value.content === "string" && value.content.trim()) return value.content;
      if (typeof value.reasoning_content === "string" && value.reasoning_content.trim()) return value.reasoning_content;
    }
  }
  if (Array.isArray(value.candidates)) {
    const candidate = value.candidates[0];
    const content = candidate && typeof candidate === "object" ? (candidate as Record<string, unknown>).content : null;
    const parts = content && typeof content === "object" ? (content as Record<string, unknown>).parts : null;
    if (Array.isArray(parts)) return parts.map((part) => part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string" ? (part as Record<string, unknown>).text as string : "").join("\n");
  }
  return "";
}

async function failure(response: Response) {
  const detail = (await response.text()).slice(0, 260).replace(/api[_ -]?key[^,} ]*/gi, "credential");
  throw new Error("Provider request failed (" + response.status + "): " + detail);
}

export async function listProviderModels(input: ProviderInput) {
  const response = await fetch(modelsEndpoint(input), { headers: headers(input), signal: AbortSignal.timeout(30_000) });
  if (!response.ok) await failure(response);
  const data = await response.json() as Record<string, unknown>;
  if (input.protocol === "gemini") {
    const rows = Array.isArray(data.models) ? data.models : [];
    return rows.filter((row) => {
      if (!row || typeof row !== "object") return false;
      const value = row as Record<string, unknown>;
      const methods = Array.isArray(value.supportedGenerationMethods) ? value.supportedGenerationMethods : Array.isArray(value.supportedActions) ? value.supportedActions : [];
      return methods.length === 0 || methods.includes("generateContent");
    }).map((row) => String((row as Record<string, unknown>).name ?? "").replace(/^models\//, "")).filter(Boolean).sort();
  }
  const rows = Array.isArray(data.data) ? data.data : [];
  return rows.map((row) => row && typeof row === "object" ? String((row as Record<string, unknown>).id ?? "") : "").filter(Boolean).sort();
}

export async function testProvider(input: Required<ProviderInput>) {
  const endpoint = input.protocol === "gemini" ? normalizedEndpoint(input.endpoint) + "/models/" + encodeURIComponent(input.model) + ":generateContent" : input.protocol === "responses" ? normalizedEndpoint(input.endpoint) : chatEndpoint(input.endpoint);
  const body = input.protocol === "gemini"
    ? { contents: [{ role: "user", parts: [{ text: "Reply exactly with OK." }] }] }
    : input.protocol === "responses"
      ? { model: input.model, input: "Reply exactly with OK.", store: false }
      : { model: input.model, messages: [{ role: "user", content: "Reply exactly with OK." }], max_tokens: 128 };
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", ...headers(input) }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) });
  if (!response.ok) await failure(response);
  const output = textFrom(await response.json());
  if (!output) throw new Error("The provider returned no readable result.");
  return { message: "Connection test passed.", preview: output.slice(0, 80) };
}
