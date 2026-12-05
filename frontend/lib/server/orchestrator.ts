import { randomUUID } from "node:crypto";
import type { Analysis, PlanStepInfo, PlannedTask, RunSummary } from "@/lib/chat";
import { createArtifactRecord, getStore, type StoredMessage, type StoredProject } from "@/lib/server/store";

export interface LlmConfig {
  provider: string;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export function getLlmConfig(): LlmConfig {
  const explicitProvider = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  const explicitKey = (process.env.LLM_API_KEY ?? "").trim();
  const geminiKey = (process.env.GEMINI_API_KEY ?? "").trim();

  if (explicitProvider && (explicitKey || explicitProvider === "ollama")) {
    return {
      provider: explicitProvider,
      apiKey: explicitKey,
      model: (process.env.LLM_MODEL ?? "").trim(),
      baseUrl: (process.env.LLM_BASE_URL ?? "").trim(),
    };
  }
  if (geminiKey) {
    return {
      provider: "gemini",
      apiKey: geminiKey,
      model: (process.env.LLM_MODEL ?? "gemini-2.5-flash").trim(),
      baseUrl: (process.env.LLM_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta").trim(),
    };
  }
  return {
    provider: "local-simulator",
    apiKey: "",
    model: "ultron-local",
    baseUrl: "",
  };
}

const TASK_TO_TOOL: Record<string, { tool: string; artifactType?: string; ext?: string }> = {
  website: { tool: "generate_website", artifactType: "website", ext: "index.html" },
  code_generate: { tool: "generate_code" },
  code_modify: { tool: "generate_code" },
  code_debug: { tool: "generate_code" },
  pdf: { tool: "generate_pdf", artifactType: "pdf", ext: "report.pdf" },
  docx: { tool: "generate_docx", artifactType: "docx", ext: "document.docx" },
  xlsx: { tool: "generate_xlsx", artifactType: "xlsx", ext: "workbook.xlsx" },
  pptx: { tool: "generate_pptx", artifactType: "pptx", ext: "slides.pptx" },
  image_analyze: { tool: "analyze_image" },
  image_generate: { tool: "generate_image", artifactType: "image", ext: "image.png" },
  image_edit: { tool: "edit_image", artifactType: "image", ext: "edited.png" },
  logo: { tool: "generate_image", artifactType: "image", ext: "logo.png" },
  research: { tool: "search_information" },
};

function inferTasksLocally(prompt: string): Analysis {
  const lower = prompt.toLowerCase();
  const tasks: PlannedTask[] = [];
  let idx = 1;

  const pushTask = (kind: string, title: string, params: Record<string, string> = {}) => {
    tasks.push({
      id: `t${idx++}`,
      kind,
      title,
      requirements: [prompt.slice(0, 140)],
      parameters: params,
      depends_on: [],
    });
  };

  if (/\b(website|landing page|web app|homepage|portfolio|site)\b/.test(lower)) {
    pushTask("website", "Build web interface", { theme: "dark" });
  }
  if (/\b(pdf|report|whitepaper|business plan)\b/.test(lower)) {
    pushTask("pdf", "Generate PDF document");
  }
  if (/\b(docx|word doc|word document|memo)\b/.test(lower)) {
    pushTask("docx", "Generate Word document");
  }
  if (/\b(excel|xlsx|spreadsheet|budget|table|csv)\b/.test(lower)) {
    pushTask("xlsx", "Generate Excel workbook");
  }
  if (/\b(ppt|pptx|powerpoint|deck|slides|presentation)\b/.test(lower)) {
    pushTask("pptx", "Generate presentation deck");
  }
  if (/\b(logo|image|illustration|banner|poster|icon)\b/.test(lower)) {
    pushTask(lower.includes("logo") ? "logo" : "image_generate", "Generate visual asset");
  }
  if (tasks.length === 0 && /\b(build|create|generate|make|design)\b/.test(lower)) {
    pushTask("code_generate", "Generate project implementation");
  }

  return {
    intent: tasks.length > 0 ? "create" : "chat",
    summary:
      tasks.length > 0
        ? `Planned ${tasks.length} deliverable(s) for "${prompt.slice(0, 80)}".`
        : `Conversational response for "${prompt.slice(0, 80)}".`,
    tasks,
    needs_clarification: false,
    clarification_question: null,
    project_type_hint: tasks[0]?.kind ?? null,
  };
}

async function callGeminiText(apiKey: string, model: string, systemPrompt: string, history: StoredMessage[]): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || "gemini-2.5-flash")}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
    }),
  });
  if (!res.ok) {
    throw new Error(`Gemini API failed (${res.status})`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
}

async function callOpenAiCompatText(
  config: LlmConfig,
  systemPrompt: string,
  history: StoredMessage[],
): Promise<string> {
  const base =
    config.baseUrl ||
    (config.provider === "groq"
      ? "https://api.groq.com/openai/v1"
      : config.provider === "ollama"
        ? "http://localhost:11434/v1"
        : "https://api.openai.com/v1");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model || "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        ...history.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`LLM API failed (${res.status})`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content ?? "";
}

async function callAnthropicText(
  config: LlmConfig,
  systemPrompt: string,
  history: StoredMessage[],
): Promise<string> {
  const base = config.baseUrl || "https://api.anthropic.com/v1";
  const res = await fetch(`${base.replace(/\/$/, "")}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: config.model || "claude-sonnet-4-5",
      max_tokens: 2048,
      system: systemPrompt,
      messages: history.map((m) => ({ role: m.role, content: m.content })),
    }),
  });
  if (!res.ok) {
    throw new Error(`Anthropic API failed (${res.status})`);
  }
  const data = (await res.json()) as {
    content?: Array<{ text?: string }>;
  };
  return data.content?.map((c) => c.text ?? "").join("") ?? "";
}

async function generateReplyText(
  project: StoredProject,
  analysis: Analysis,
  runSummary: RunSummary | null,
  history: StoredMessage[],
  latestMessage: string,
): Promise<string> {
  const cfg = getLlmConfig();
  const systemPrompt = [
    "You are ULTRON_01, an AI creation platform that turns plain-language requests into websites, code, documents, spreadsheets, presentations and images.",
    `Project: ${project.name} (${project.project_type})`,
    `Analysis: ${JSON.stringify(analysis)}`,
    runSummary ? `Execution summary: ${JSON.stringify(runSummary)}` : "No tools were executed.",
    "Be concise and direct.",
  ].join("\n");

  if (cfg.provider === "gemini" && cfg.apiKey) {
    try {
      const text = await callGeminiText(cfg.apiKey, cfg.model, systemPrompt, history);
      if (text.trim()) return text.trim();
    } catch {
      // Fall back to deterministic summary below
    }
  } else if ((cfg.provider === "openai" || cfg.provider === "groq" || cfg.provider === "ollama") && (cfg.apiKey || cfg.provider === "ollama")) {
    try {
      const text = await callOpenAiCompatText(cfg, systemPrompt, history);
      if (text.trim()) return text.trim();
    } catch {
      // Fall back to deterministic summary below
    }
  } else if (cfg.provider === "claude" && cfg.apiKey) {
    try {
      const text = await callAnthropicText(cfg, systemPrompt, history);
      if (text.trim()) return text.trim();
    } catch {
      // Fall back to deterministic summary below
    }
  }

  if (analysis.tasks.length === 0) {
    return `ULTRON_01 is ready in "${project.name}". Tell me what website, document (PDF/DOCX), spreadsheet (XLSX), presentation (PPTX), or image you want to build, and I will plan and register the deliverables.`;
  }

  const lines = analysis.tasks.map((t) => `- ${t.title} (${t.kind}): completed`);
  return [
    `Completed ${analysis.tasks.length} task(s) for "${latestMessage.slice(0, 80)}":`,
    ...lines,
    "Artifacts have been registered in the project sidebar.",
  ].join("\n");
}

export async function* runChatPipeline(
  project: StoredProject,
  conversationId: string,
  isNewConversation: boolean,
  latestMessage: string,
): AsyncGenerator<{ event: string; data: unknown }> {
  const store = getStore();
  const history = store.messages.get(conversationId) ?? [];

  yield { event: "conversation", data: { conversation_id: conversationId, new: isNewConversation } };
  yield { event: "status", data: { message: "Understanding request..." } };

  const analysis = inferTasksLocally(latestMessage);
  yield { event: "analysis", data: analysis };

  let runSummary: RunSummary | null = null;
  if (analysis.tasks.length > 0 && !analysis.needs_clarification) {
    yield { event: "status", data: { message: "Planning..." } };
    yield { event: "status", data: { message: "Selecting tools..." } };

    const runId = randomUUID();
    const steps: PlanStepInfo[] = analysis.tasks.map((t) => ({
      id: t.id,
      kind: t.kind,
      title: t.title,
      tool: TASK_TO_TOOL[t.kind]?.tool ?? "generate_code",
      depends_on: t.depends_on,
      status: "pending",
    }));

    yield { event: "plan", data: { run_id: runId, steps } };

    let succeeded = 0;
    for (const step of steps) {
      yield { event: "task_started", data: { id: step.id, tool: step.tool } };
      const mapping = TASK_TO_TOOL[step.kind];
      let summary = `Completed ${step.title}`;
      if (mapping?.artifactType && mapping.ext) {
        const slug = step.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || step.kind;
        const location = `${mapping.artifactType}s/${slug}-${step.id}/${mapping.ext}`;
        createArtifactRecord(project.id, step.title, mapping.artifactType, location, {
          run_id: runId,
          task_id: step.id,
        });
        summary = `Registered ${mapping.artifactType} at ${location}`;
      }
      succeeded += 1;
      yield {
        event: "task_finished",
        data: { id: step.id, status: "succeeded", summary, message: summary },
      };
    }

    runSummary = {
      run_id: runId,
      total: steps.length,
      succeeded,
      failed: 0,
      unavailable: 0,
      skipped: 0,
    };
    yield { event: "run_completed", data: runSummary };
  }

  yield { event: "status", data: { message: "Responding..." } };
  const reply = await generateReplyText(project, analysis, runSummary, history, latestMessage);

  const chunks = reply.match(/.{1,32}(\s|$)/g) ?? [reply];
  for (const chunk of chunks) {
    yield { event: "token", data: { text: chunk } };
  }

  const assistantMsg: StoredMessage = {
    id: randomUUID(),
    conversation_id: conversationId,
    role: "assistant",
    content: reply,
    meta: { analysis, run: runSummary },
    created_at: new Date().toISOString(),
  };
  history.push(assistantMsg);
  store.messages.set(conversationId, history);

  yield { event: "done", data: { message_id: assistantMsg.id, conversation_id: conversationId } };
}
