import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  errorJson,
  generateAccessKey,
  getActiveSession,
  getStore,
  hashAccessKey,
  PROJECT_SESSION_COOKIE,
  PROJECT_SESSION_TTL_MS,
  safeEqualHex,
  setSessionCookie,
  toPublicProject,
} from "@/lib/server/store";

export async function GET(req: NextRequest) {
  const active = getActiveSession(req);
  if (!active) {
    return errorJson(401, "SESSION_EXPIRED", "Sign in to continue.");
  }
  return NextResponse.json({
    project: toPublicProject(active.project),
    expires_at: active.expiresAt,
  });
}

export async function POST(req: NextRequest) {
  let body: { project_id?: string; access_token?: string };
  try {
    body = (await req.json()) as { project_id?: string; access_token?: string };
  } catch {
    return errorJson(400, "INVALID_JSON", "Invalid JSON request body.");
  }

  const projectId = (body.project_id ?? "").trim();
  const accessToken = (body.access_token ?? "").trim();
  if (!projectId || !accessToken) {
    return errorJson(401, "AUTHENTICATION_REQUIRED", "Invalid project credentials.");
  }

  const store = getStore();
  const project = store.projects.get(projectId);
  if (!project || !safeEqualHex(hashAccessKey(accessToken), project.access_key_hash)) {
    return errorJson(401, "AUTHENTICATION_REQUIRED", "Invalid project credentials.");
  }

  const sessionId = generateAccessKey();
  const expiresAt = new Date(Date.now() + PROJECT_SESSION_TTL_MS).toISOString();
  store.sessions.set(hashAccessKey(sessionId), {
    token_hash: hashAccessKey(sessionId),
    project_id: project.id,
    project_access_key_hash: project.access_key_hash,
    expires_at: expiresAt,
  });

  const res = NextResponse.json({
    project: toPublicProject(project),
    expires_at: expiresAt,
  });
  setSessionCookie(res, req, sessionId);
  return res;
}

export async function DELETE(req: NextRequest) {
  const cookie = req.cookies.get(PROJECT_SESSION_COOKIE)?.value;
  if (cookie) {
    getStore().sessions.delete(hashAccessKey(cookie));
  }
  const res = new NextResponse(null, { status: 204 });
  clearSessionCookie(res, req);
  return res;
}
