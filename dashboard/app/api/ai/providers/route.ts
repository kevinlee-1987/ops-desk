import { NextResponse } from "next/server";
import { addAiProvider, getAiProviders } from "@/lib/ai-analysis";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";

export const GET = withTenant(getHandler);
async function getHandler() {
  return NextResponse.json({ providers: getAiProviders() });
}

export const POST = withTenant(postHandler);
async function postHandler(request: Request) {
  const body = await request.json() as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const protocol = String(body.protocol ?? "").trim();
  const endpoint = String(body.endpoint ?? "").trim();
  const apiKey = String(body.apiKey ?? "").trim();
  const model = String(body.model ?? "").trim();
  if (!name || !endpoint || !apiKey || !model) return NextResponse.json({ error: "Name, endpoint, API key and model are required." }, { status: 400 });
  if (protocol !== "responses" && protocol !== "chat_completions" && protocol !== "deepseek" && protocol !== "gemini") return NextResponse.json({ error: "Unsupported provider protocol." }, { status: 400 });
  try {
    new URL(endpoint);
  } catch {
    return NextResponse.json({ error: "Enter a valid HTTPS endpoint." }, { status: 400 });
  }
  if (!endpoint.startsWith("https://")) return NextResponse.json({ error: "Only HTTPS model endpoints are allowed." }, { status: 400 });
  return NextResponse.json({ provider: addAiProvider({ name, protocol, endpoint, apiKey, model }) }, { status: 201 });
}
