import { NextResponse } from "next/server";
import { testProvider } from "@/lib/ai-provider-utils";
import { withTenant } from "@/lib/with-tenant";
export const runtime = "nodejs";
export const POST = withTenant(postHandler);
async function postHandler(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const protocol = String(body.protocol ?? "");
    const endpoint = String(body.endpoint ?? "").trim();
    const apiKey = String(body.apiKey ?? "").trim();
    const model = String(body.model ?? "").trim();
    if (!endpoint || !apiKey || !model) return NextResponse.json({ error: "Enter endpoint, API key and model first." }, { status: 400 });
    const result = await testProvider({ protocol: protocol as "responses" | "chat_completions" | "deepseek" | "gemini", endpoint, apiKey, model });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Connection test failed." }, { status: 502 });
  }
}
