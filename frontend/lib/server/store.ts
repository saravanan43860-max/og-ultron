import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const PROJECT_SESSION_COOKIE = "ultron_project_session";
export const PROJECT_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const DEMO_PROJECT_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_PROJECT_TOKEN = "ultron-demo-token";

export interface StoredProject {
  id: string;
  name: string;
  project_type: string;
  access_key_hash: string;
  state: Record<string, unknown>;
  created_at: string;
}

export interface StoredSession {
  token_hash: string;
  project_id: string;
  project_access_key_hash: string;
  expires_at: string;
}

export interface StoredConversation {
  id: string;
  project_id: string;
  title: string;
  created_at: string;
}

export interface StoredMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface StoredArtifactVersion {
  id: string;
  artifact_id: string;
  version_number: number;
  location: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface StoredArtifact {
  id: string;
  project_id: string;
  name: string;
  artifact_type: string;
  location: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface InMemoryStore {
  projects: Map<string, StoredProject>;
  sessions: Map<string, StoredSession>;
  conversations: Map<string, StoredConversation>;
  messages: Map<string, StoredMessage[]>;
  artifacts: Map<string, StoredArtifact>;
  artifactVersions: Map<string, StoredArtifactVersion[]>;
}

const globalForStore = globalThis as typeof globalThis & { __ultronStore?: InMemoryStore };

export function hashAccessKey(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateAccessKey(): string {
  return randomBytes(24).toString("base64url");
}

export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function createInitialStore(): InMemoryStore {
  const now = new Date().toISOString();
  const projects = new Map<string, StoredProject>();
  projects.set(DEMO_PROJECT_ID, {
    id: DEMO_PROJECT_ID,
    name: "ULTRON Demo Workspace",
    project_type: "general",
    access_key_hash: hashAccessKey(DEMO_PROJECT_TOKEN),
    state: {},
    created_at: now,
  });

  return {
    projects,
    sessions: new Map(),
    conversations: new Map(),
    messages: new Map(),
    artifacts: new Map(),
    artifactVersions: new Map(),
  };
}

export function getStore(): InMemoryStore {
  if (!globalForStore.__ultronStore) {
    globalForStore.__ultronStore = createInitialStore();
  }
  return globalForStore.__ultronStore;
}

export function toPublicProject(p: StoredProject) {
  return {
    id: p.id,
    name: p.name,
    project_type: p.project_type,
    created_at: p.created_at,
  };
}

export function isHttpsRequest(req: NextRequest): boolean {
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return req.nextUrl.protocol === "https:";
}

export function setSessionCookie(res: NextResponse, req: NextRequest, sessionId: string): void {
  const https = isHttpsRequest(req);
  res.cookies.set(PROJECT_SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: https,
    sameSite: https ? "none" : "lax",
    path: "/api",
    maxAge: Math.floor(PROJECT_SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(res: NextResponse, req: NextRequest): void {
  const https = isHttpsRequest(req);
  res.cookies.set(PROJECT_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: https,
    sameSite: https ? "none" : "lax",
    path: "/api",
    maxAge: 0,
  });
}

export function getActiveSession(req: NextRequest): { project: StoredProject; expiresAt: string } | null {
  const cookie = req.cookies.get(PROJECT_SESSION_COOKIE)?.value;
  if (!cookie) return null;
  const store = getStore();
  const tokenHash = hashAccessKey(cookie);
  const sess = store.sessions.get(tokenHash);
  if (!sess) return null;
  if (Date.parse(sess.expires_at) <= Date.now()) {
    store.sessions.delete(tokenHash);
    return null;
  }
  const project = store.projects.get(sess.project_id);
  if (!project || !safeEqualHex(project.access_key_hash, sess.project_access_key_hash)) {
    return null;
  }
  return { project, expiresAt: sess.expires_at };
}

export function isProductionAuthEnabled(): boolean {
  return (process.env.APP_ENV ?? "").trim().toLowerCase() === "production";
}

export function authorizeProjectRequest(req: NextRequest, projectId: string): StoredProject | null {
  const store = getStore();
  const project = store.projects.get(projectId);
  if (!project) return null;
  if (!isProductionAuthEnabled()) {
    return project;
  }
  const auth = req.headers.get("authorization");
  if (auth) {
    const [scheme, ...rest] = auth.split(" ");
    const token = rest.join(" ").trim();
    if (scheme?.toLowerCase() === "bearer" && token) {
      const adminKey = process.env.API_ADMIN_KEY;
      if (adminKey && safeEqualHex(token, adminKey)) return project;
      if (safeEqualHex(hashAccessKey(token), project.access_key_hash)) return project;
    }
  }
  const active = getActiveSession(req);
  if (active && active.project.id === projectId) {
    return active.project;
  }
  return null;
}

export function errorJson(status: number, errorCode: string, message: string, retryable = false) {
  return NextResponse.json(
    { success: false, error_code: errorCode, message, retryable },
    { status },
  );
}

export function createArtifactRecord(
  projectId: string,
  name: string,
  artifactType: string,
  location: string,
  metadata: Record<string, unknown> = {},
): StoredArtifact {
  const store = getStore();
  const now = new Date().toISOString();
  const id = randomUUID();
  const artifact: StoredArtifact = {
    id,
    project_id: projectId,
    name: name.trim(),
    artifact_type: artifactType,
    location,
    metadata,
    created_at: now,
    updated_at: now,
  };
  store.artifacts.set(id, artifact);
  store.artifactVersions.set(id, [
    {
      id: randomUUID(),
      artifact_id: id,
      version_number: 1,
      location,
      metadata,
      created_at: now,
    },
  ]);
  return artifact;
}
