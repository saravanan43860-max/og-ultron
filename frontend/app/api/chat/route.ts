import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runChatPipeline } from "@/lib/server/orchestrator";
import { authorizeProjectRequest, errorJson, getStore, type StoredMessage } from "@/lib/server/store";

export async function POST(req: NextRequest) {
  let body: { project_id?: string; conversation_id?: string | null; message?: string };
  try {
    body = (await req.json()) as { project_id?: string; conversation_id?: string | null; message?: string };
  } catch {
    return errorJson(400, "INVALID_JSON", "Invalid JSON request body.");
  }

  const projectId = (body.project_id ?? "").trim();
  const message = (body.message ?? "").trim();
  if (!projectId || !message) {
    return errorJson(422, "VALIDATION_ERROR", "project_id and message are required.");
  }

  const project = authorizeProjectRequest(req, projectId);
  if (!project) {
    return errorJson(404, "NOT_FOUND", "Project not found.");
  }

  const store = getStore();
  const isNew = !body.conversation_id;
  let convId = body.conversation_id ?? "";
  if (isNew) {
    convId = randomUUID();
    store.conversations.set(convId, {
      id: convId,
      project_id: project.id,
      title: message.replace(/\n/g, " ").slice(0, 60),
      created_at: new Date().toISOString(),
    });
    store.messages.set(convId, []);
  } else {
    const existing = store.conversations.get(convId);
    if (!existing || existing.project_id !== project.id) {
      return errorJson(404, "NOT_FOUND", "Conversation not found.");
    }
  }

  const history = store.messages.get(convId) ?? [];
  history.push({
    id: randomUUID(),
    conversation_id: convId,
    role: "user",
    content: message,
    meta: {},
    created_at: new Date().toISOString(),
  });
  store.messages.set(convId, history);

  let analysis: unknown = null;
  let execution: unknown = null;
  let messageId = "";
  for await (const ev of runChatPipeline(project, convId, isNew, message)) {
    if (ev.event === "analysis") analysis = ev.data;
    if (ev.event === "run_completed") execution = ev.data;
    if (ev.event === "done") messageId = (ev.data as { message_id: string }).message_id;
  }

  const saved = (store.messages.get(convId) ?? []).find((m: StoredMessage) => m.id === messageId);
  return NextResponse.json({
    conversation_id: convId,
    message: saved,
    analysis,
    execution,
  });
}
