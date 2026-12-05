import { NextRequest, NextResponse } from "next/server";
import { authorizeProjectRequest, errorJson, getStore, toPublicProject } from "@/lib/server/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }
  return NextResponse.json(toPublicProject(project));
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }
  getStore().projects.delete(projectId);
  return new NextResponse(null, { status: 204 });
}
