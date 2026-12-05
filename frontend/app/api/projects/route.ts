import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  errorJson,
  generateAccessKey,
  getStore,
  hashAccessKey,
  isProductionAuthEnabled,
  safeEqualHex,
  toPublicProject,
} from "@/lib/server/store";

function requireAdminIfProduction(req: NextRequest): NextResponse | null {
  if (!isProductionAuthEnabled()) return null;
  const adminKey = (process.env.API_ADMIN_KEY ?? "").trim();
  if (!adminKey) {
    return errorJson(503, "AUTHENTICATION_NOT_CONFIGURED", "API_ADMIN_KEY must be configured when APP_ENV=production.");
  }
  const auth = req.headers.get("authorization") ?? "";
  const [scheme, ...rest] = auth.split(" ");
  const token = rest.join(" ").trim();
  if (scheme?.toLowerCase() !== "bearer" || !token || !safeEqualHex(token, adminKey)) {
    return errorJson(401, "AUTHENTICATION_REQUIRED", "A valid administrator bearer token is required.");
  }
  return null;
}

export async function GET(req: NextRequest) {
  const denied = requireAdminIfProduction(req);
  if (denied) return denied;
  const list = Array.from(getStore().projects.values()).map(toPublicProject);
  return NextResponse.json(list);
}

export async function POST(req: NextRequest) {
  const denied = requireAdminIfProduction(req);
  if (denied) return denied;

  let body: { name?: string; project_type?: string };
  try {
    body = (await req.json()) as { name?: string; project_type?: string };
  } catch {
    return errorJson(400, "INVALID_JSON", "Invalid JSON request body.");
  }

  const name = (body.name ?? "").trim();
  if (!name) {
    return errorJson(422, "VALIDATION_ERROR", "Project name is required.");
  }

  const accessToken = generateAccessKey();
  const project = {
    id: randomUUID(),
    name,
    project_type: (body.project_type ?? "general").trim() || "general",
    access_key_hash: hashAccessKey(accessToken),
    state: {},
    created_at: new Date().toISOString(),
  };
  getStore().projects.set(project.id, project);

  return NextResponse.json(
    {
      ...toPublicProject(project),
      access_token: accessToken,
    },
    { status: 201 },
  );
}
