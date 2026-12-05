import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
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
  if (!projectId) {
    return errorJson(422, "VALIDATION_ERROR", "project_id is required.");
  }
  if (!message) {
    return errorJson(422, "VALIDATION_ERROR", "message must not be blank.");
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

  const userMsg: StoredMessage = {
    id: randomUUID(),
    conversation_id: convId,
    role: "user",
    content: message,
    meta: {},
    created_at: new Date().toISOString(),
  };
  const history = store.messages.get(convId) ?? [];
  history.push(userMsg);
  store.messages.set(convId, history);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const ev of runChatPipeline(project, convId, isNew, message)) {
          const payload = `event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        }
      } catch {
        const errPayload = `event: error\ndata: ${JSON.stringify({
          error_code: "INTERNAL_ERROR",
          message: "Something went wrong on the server.",
          retryable: true,
        })}\n\n`;
        controller.enqueue(encoder.encode(errPayload));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
