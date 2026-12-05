import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authorizeProjectRequest, errorJson, getStore } from "@/lib/server/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string; artifactId: string }> },
) {
  const { projectId, artifactId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }
  const store = getStore();
  const artifact = store.artifacts.get(artifactId);
  if (!artifact || artifact.project_id !== project.id) {
    return errorJson(404, "NOT_FOUND", "Artifact not found.");
  }
  return NextResponse.json(store.artifactVersions.get(artifact.id) ?? []);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string; artifactId: string }> },
) {
  const { projectId, artifactId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }
  const store = getStore();
  const artifact = store.artifacts.get(artifactId);
  if (!artifact || artifact.project_id !== project.id) {
    return errorJson(404, "NOT_FOUND", "Artifact not found.");
  }

  let body: { location?: string; metadata?: Record<string, unknown> };
  try {
    body = (await req.json()) as { location?: string; metadata?: Record<string, unknown> };
  } catch {
    return errorJson(400, "INVALID_JSON", "Invalid JSON request body.");
  }

  const versions = store.artifactVersions.get(artifact.id) ?? [];
  const nextNum = (versions[versions.length - 1]?.version_number ?? 0) + 1;
  const now = new Date().toISOString();
  const nextLocation = body.location?.trim() || artifact.location;
  const version = {
    id: randomUUID(),
    artifact_id: artifact.id,
    version_number: nextNum,
    location: nextLocation,
    metadata: body.metadata ?? {},
    created_at: now,
  };
  versions.push(version);
  store.artifactVersions.set(artifact.id, versions);
  artifact.location = nextLocation;
  artifact.updated_at = now;
  return NextResponse.json(version, { status: 201 });
}
