import { NextRequest, NextResponse } from "next/server";
import { authorizeProjectRequest, errorJson, getStore } from "@/lib/server/store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ conversationId: string }> },
) {
  const { conversationId } = await context.params;
  const store = getStore();
  const conv = store.conversations.get(conversationId);
  if (!conv) {
    return errorJson(404, "NOT_FOUND", "Conversation not found.");
  }
  const project = authorizeProjectRequest(req, conv.project_id);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Conversation not found.");
  }
  const msgs = store.messages.get(conversationId) ?? [];
  return NextResponse.json(msgs);
}
