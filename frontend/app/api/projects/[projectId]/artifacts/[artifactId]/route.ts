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
  const artifact = getStore().artifacts.get(artifactId);
  if (!artifact || artifact.project_id !== project.id) {
    return errorJson(404, "NOT_FOUND", "Artifact not found.");
  }
  return NextResponse.json(artifact);
}
