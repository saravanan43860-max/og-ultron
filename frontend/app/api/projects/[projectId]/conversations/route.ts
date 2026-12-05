import { NextRequest, NextResponse } from "next/server";
import { authorizeProjectRequest, errorJson, getStore } from "@/lib/server/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await context.params;
  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }
  const conversations = Array.from(getStore().conversations.values())
    .filter((c) => c.project_id === project.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return NextResponse.json(conversations);
}
