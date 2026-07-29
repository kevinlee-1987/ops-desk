import { NextResponse } from "next/server";
import { listProviderModels } from "@/lib/ai-provider-utils";
import { withTenant } from "@/lib/with-tenant";
export const runtime = "nodejs";
export const POST = withTenant(postHandler);
async function postHandler(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const protocol = String(body.protocol ?? "");
    const endpoint = String(body.endpoint ?? "").trim();
    const apiKey = String(body.apiKey ?? "").trim();
    if (!endpoint || !apiKey) return NextResponse.json({ error: "Enter an endpoint and API key first." }, { status: 400 });
    const models = await listProviderModels({ protocol: protocol as "responses" | "chat_completions" | "deepseek" | "gemini", endpoint, apiKey });
    return NextResponse.json({ models });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not list models." }, { status: 502 });
  }
}
