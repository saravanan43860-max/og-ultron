import { NextRequest, NextResponse } from "next/server";
import { authorizeProjectRequest, createArtifactRecord, errorJson, getStore } from "@/lib/server/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }
  const list = Array.from(getStore().artifacts.values())
    .filter((a) => a.project_id === project.id)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return NextResponse.json(list);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }

  let body: { name?: string; artifact_type?: string; location?: string; metadata?: Record<string, unknown> };
  try {
    body = (await req.json()) as { name?: string; artifact_type?: string; location?: string; metadata?: Record<string, unknown> };
  } catch {
    return errorJson(400, "INVALID_JSON", "Invalid JSON request body.");
  }

  const name = (body.name ?? "").trim();
  const artifactType = (body.artifact_type ?? "").trim();
  const location = (body.location ?? "").trim();
  if (!name || !artifactType || !location) {
    return errorJson(422, "VALIDATION_ERROR", "name, artifact_type, and location are required.");
  }

  const artifact = createArtifactRecord(project.id, name, artifactType, location, body.metadata ?? {});
  return NextResponse.json(artifact, { status: 201 });
}
