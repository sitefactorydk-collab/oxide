import type {
  ContentBlock,
  Conversation,
  Effort,
  Message,
  ModelInfo,
  Project,
  ProviderConfig,
  ProviderModels,
  ThinkingStyle,
} from "@/bindings";

/** Seed data for tests (ported from Phase 1's mock store). */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function seedProjects(now: number): Project[] {
  return [
    {
      id: "p1",
      name: "Oxide",
      description: "A Rust remake of a desktop AI assistant.",
      instructions:
        "Answer as a senior Rust + TypeScript engineer. Prefer small, verifiable steps and keep crate boundaries from CLAUDE.md.",
      archived: false,
      pinOrder: null,
      createdAt: now - 30 * DAY,
      updatedAt: now - 20 * MIN,
    },
    {
      id: "p2",
      name: "Garden planner",
      description: "Planting calendar and soil notes for the allotment.",
      instructions: "Use metric units and Danish growing seasons.",
      archived: false,
      pinOrder: null,
      createdAt: now - 30 * DAY,
      updatedAt: now - 3 * DAY,
    },
  ];
}

function convo(
  id: string,
  title: string,
  model: string,
  updatedAgo: number,
  now: number,
  extra: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    title,
    projectId: null,
    model,
    pinOrder: null,
    archived: false,
    createdAt: now - updatedAgo - HOUR,
    updatedAt: now - updatedAgo,
    ...extra,
  };
}

export function seedConversations(now: number): Conversation[] {
  return [
    convo("c1", "Tauri custom title bar on Windows", "anthropic/claude-sonnet-5-5", 8 * MIN, now, {
      projectId: "p1",
      pinOrder: 0,
    }),
    convo("c2", "Design tokens for light and dark", "anthropic/claude-opus-5-5", 2 * HOUR, now, {
      projectId: "p1",
      pinOrder: 1,
    }),
    convo("c3", "When to sow broad beans", "openai/gpt", 5 * HOUR, now, { projectId: "p2" }),
    convo("c4", "Explain Rust lifetimes simply", "anthropic/claude-sonnet-5-5", 26 * HOUR, now),
    convo("c5", "SQLite FTS5 vs tantivy", "lmstudio/qwen/qwen3-14b", 3 * DAY, now),
  ];
}

function message(
  id: string,
  conversationId: string,
  parentId: string | null,
  role: Message["role"],
  createdAt: number,
  content: ContentBlock[],
): Message {
  return {
    id,
    conversationId,
    parentId,
    role,
    content,
    model: role === "assistant" ? "anthropic/claude-sonnet-5-5" : null,
    createdAt,
    stopReason: role === "assistant" ? "endTurn" : null,
    usage: null,
    feedback: null,
  };
}

const text = (t: string): ContentBlock => ({ type: "text", text: t });

export function seedMessages(now: number): Message[] {
  return [
    message("m1", "c1", null, "user", now - 10 * MIN, [
      text(
        "How do I draw my own title bar in Tauri v2 on Windows but keep native decorations on Linux?",
      ),
    ]),
    message("m2", "c1", "m1", "assistant", now - 9 * MIN, [
      {
        type: "thinking",
        text: "The user wants per-platform window chrome. Tauri merges platform config files over tauri.conf.json, so decorations can be turned off only on Windows.",
        signature: null,
        durationMs: 6000,
      },
      text(
        'Tauri merges a platform file such as tauri.windows.conf.json over the base config, so you can switch decorations off only where you draw your own bar:\n\n```json\n{ "app": { "windows": [{ "label": "main", "decorations": false }] } }\n```\n\nGrant core:window:allow-start-dragging and the control permissions in your capability file.',
      ),
    ]),
    message("m3", "c1", "m2", "user", now - 8 * MIN, [
      text("Does double-click to maximize still work?"),
    ]),
    message("m4", "c1", "m3", "assistant", now - 8 * MIN, [
      text(
        "Yes. Double-clicking a drag region toggles maximize, as long as the capability also allows core:window:allow-internal-toggle-maximize.",
      ),
    ]),
    message("m5", "c2", null, "user", now - 2 * HOUR, [
      text("Suggest a warm neutral palette with a rust accent."),
    ]),
    message("m6", "c2", "m5", "assistant", now - 2 * HOUR, [
      text(
        "Start from an off-white surface, a slightly darker sidebar, and an iron-oxide accent that holds contrast in both themes.",
      ),
    ]),
  ];
}

export function seedProviders(now: number): ProviderConfig[] {
  const p = (id: ProviderConfig["kind"], name: string, baseUrl: string): ProviderConfig => ({
    id,
    kind: id,
    name,
    baseUrl,
    enabled: true,
    keyHint: null,
    createdAt: now,
    updatedAt: now,
  });
  return [
    p("anthropic", "Anthropic", "https://api.anthropic.com/v1"),
    p("openai", "OpenAI", "https://api.openai.com/v1"),
    p("lmstudio", "LM Studio", "http://127.0.0.1:1234/v1"),
    p("strata", "Strata", "http://127.0.0.1:47831/v1"),
  ];
}

function model(
  providerId: string,
  name: string,
  label: string,
  tools = true,
  thinking: ThinkingStyle = "none",
  effort: Effort[] = [],
): ModelInfo {
  return {
    id: `${providerId}/${name}`,
    providerId,
    model: name,
    label,
    capabilities: {
      tools,
      thinking,
      thinkingOff: false,
      images: providerId === "anthropic",
      pdfs: providerId === "anthropic",
      effort,
      defaultEffort: effort.length ? (name.includes("opus-5-5") ? "medium" : "high") : null,
    },
    contextWindow: null,
    maxOutputTokens: null,
  };
}

/** What `listModels` answers: two endpoints with models, two with errors. */
export function seedModels(): ProviderModels[] {
  return [
    {
      providerId: "anthropic",
      providerName: "Anthropic",
      providerKind: "anthropic",
      models: [
        model("anthropic", "claude-opus-5-5", "Claude Opus 5.5", true, "adaptive", [
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
        ]),
        model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5", true, "budget", [
          "low",
          "medium",
          "high",
          "max",
        ]),
        model("anthropic", "claude-haiku-4-5", "Claude Haiku 4.5"),
      ],
      error: null,
    },
    {
      providerId: "openai",
      providerName: "OpenAI",
      providerKind: "openai",
      models: [],
      error: "No API key yet. Add one in Settings → Providers.",
    },
    {
      providerId: "lmstudio",
      providerName: "LM Studio",
      providerKind: "lmstudio",
      models: [
        model("lmstudio", "qwen/qwen3-14b", "qwen/qwen3-14b"),
        model("lmstudio", "gemma-3", "gemma-3", false),
      ],
      error: null,
    },
    {
      providerId: "strata",
      providerName: "Strata",
      providerKind: "strata",
      models: [],
      error:
        "couldn't reach http://127.0.0.1:47831/v1: connection refused or no route (is the server running?)",
    },
  ];
}
