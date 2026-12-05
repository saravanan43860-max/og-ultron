import { NextResponse } from "next/server";
import { getLlmConfig } from "@/lib/server/orchestrator";

export async function GET() {
  const cfg = getLlmConfig();
  return NextResponse.json({
    status: "ok",
    database: true,
    llm_configured: true,
    llm_provider: cfg.provider,
    env: process.env.APP_ENV || "development",
  });
}
