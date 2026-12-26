/** The model's work: a plan, then the planned files one by one. */
import { ai, folder } from "oxide";
import type { RunContext } from "oxide/ui";
import { cleanPath, codeOf, dirOf, message, SKIPPED } from "./text";
import { plural, type PluginFile, type Settings } from "./types";

/**
 * The model's plan: what to write, before any file is written. Existing files are changed
 * with edit blocks ("edit": small, local changes) or written whole ("rewrite": most of the
 * file changes); new files are written whole.
 */
interface PlanAnswer {
  summary?: string;
  files?: Array<{ path?: unknown; action?: unknown; purpose?: unknown }>;
}

/** One file of the plan while it is carried out. */
export interface PlanStep {
  path: string;
  action: "create" | "edit" | "rewrite" | "delete";
  purpose: string;
  status: "pending" | "writing" | "done" | "failed";
  /** Characters written so far (streamed). */
  chars: number;
  /** While writing: what is happening (“edit blocks”, “retrying”, “rewriting”). */
  stage?: string;
  /** Once done: what was done (“edited (2 changes)”, “rewritten (fallback)”). */
  result?: string;
}

/** What a planned change did: the files written (in order), and why it stopped. */
export interface PlanRun {
  summary: string;
  /** The paths written (deletions as “path (deleted)”). */
  changed: string[];
  /** The same with what was done to each, for the log (“path (edited, 2 changes)”). */
  labels: string[];
  error: unknown;
}

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    files: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          action: { type: "string", enum: ["create", "edit", "rewrite", "delete"] },
          purpose: { type: "string" },
        },
        required: ["path", "action", "purpose"],
      },
    },
  },
  required: ["summary", "files"],
};

/** Most files one plan may touch. */
const MAX_PLAN_FILES = 40;
/** Files above this aren't sent to the model. */
export const MAX_PROMPT_FILE = 150_000;
/**
 * Output limits: each file is written in a request of its own. The plan is short, but local
 * models often think 5,000 tokens or more before they write it.
 */
const PLAN_TOKENS = 16000;
const FILE_TOKENS = 16000;

/**
 * The language for the summary. Small models that are left to find it out answer an English
 * request in Dutch or French now and then, so English is said outright.
 */
export const languageFor = (request: string) =>
  request.trim() === "" || /\b(?:the|and|with|that|when|should|make|add|from)\b/i.test(request)
    ? "English"
    : "the language of the request (English when you aren't sure)";

const PLAN_RULES = (fresh: boolean, request: string) => `## Step 1: the plan
Don't write any code yet. ${
  fresh
    ? "List every file the plugin needs, in the order they should be written (the manifest or main file first)."
    : "List only the files to create, update or delete for this change, in the order they should be written."
} For each file give "path" (relative to the plugin's folder), "action" and "purpose": what goes in the file (for a change: exactly what changes in it), naming what other files rely on (classes, functions, settings keys, CSS classes, language keys). Actions: "create" for a new file (written whole); for an existing file "edit" when only some parts change (they are changed with edit blocks and the rest stays as it is; prefer this) or "rewrite" when most of the file changes (written whole); "delete" to remove a file. The files are handled one by one afterwards, each from this plan, so make it precise. "summary" says in one to three sentences what you will do, in ${languageFor(request)}.
Answer with JSON only: {"summary": "…", "files": [{"path": "…", "action": "edit", "purpose": "…"}]}.`;

/** The request for one existing file, changed through `ai.edit`. */
const EDIT_REQUEST = (step: PlanStep) =>
  `Change ${step.path} as the plan says: ${step.purpose}. Keep it consistent with the plugin's other files and the files already changed in this step (the same names, keys and classes).`;

/** Asked once more, when the model says that a file it planned to change needs no change. */
const EDIT_AGAIN = (step: PlanStep) =>
  `${EDIT_REQUEST(step)} This was asked before, and the answer was that nothing has to change. Look at the file again: if what the plan says isn't in it yet, make that change now.`;

const FILE_RULES = (step: PlanStep) => `## Now write one file
Write the complete ${step.action === "rewrite" ? "new version of" : "content of"} ${step.path} (${step.purpose}). Follow the plan and the instructions, and keep it consistent with the plugin's other files and the files already written in this step (the same names, keys and classes). Answer with the file's content only: no Markdown code fences, no explanations before or after.`;

/**
 * A file the model wrote, without what some models add: the file's path on the first line, a
 * code fence, or a sentence.
 */
export function fileContent(text: string, path: string): string {
  const name = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const title = new RegExp(
    `^(?:-{3,}[ \\t]*)?(?:FILE:[ \\t]*)?[\`*]{0,2}(?:[\\w-]+/)?${name}[\`*]{0,2}:?(?:[ \\t]*-{3,})?[ \\t]*\\r?\\n`,
    "i",
  );
  const bareText = (s: string) => s.replace(/^\uFEFF/, "").trim();
  const t = bareText(bareText(text).replace(title, ""));
  const whole = t.match(/^```[^\n]*\n([\s\S]*?)\n?```$/);
  if (whole) return `${(whole[1] ?? "").replace(title, "")}\n`;
  const blocks = [...t.matchAll(/```[^\n]*\n([\s\S]*?)\n```/g)];
  // "Here is the file: ```…```": the one fenced block is the file.
  if (blocks.length === 1 && /^[A-Z][a-z]/.test(t)) return `${blocks[0]?.[1] ?? ""}\n`;
  return `${t}\n`;
}

/**
 * The files an edit of `path` should see in full (as they are now: written versions count,
 * new files included), and the names of the others: files in the same folder, top-level
 * files and the plan's other files are related. Large files are named only.
 */
function relatedFiles(
  path: string,
  before: PluginFile[],
  written: Map<string, string>,
  steps: PlanStep[],
): [PluginFile[], string[]] {
  const planned = new Set(steps.filter((s) => s.action !== "delete").map((s) => s.path));
  const now: PluginFile[] = before.map((b) => ({
    ...b,
    content: written.get(b.path) ?? b.content,
  }));
  for (const [p, c] of written) {
    if (!now.some((f) => f.path === p)) now.push({ path: p, content: c, size: c.length });
  }
  const related: PluginFile[] = [];
  const others: string[] = [];
  for (const f of now) {
    if (f.path === path) continue;
    const near = dirOf(f.path) === dirOf(path) || !f.path.includes("/") || planned.has(f.path);
    if (near && f.content !== null && f.content.length <= MAX_PROMPT_FILE) related.push(f);
    else others.push(f.path);
  }
  return [related, others];
}

/** The plan's files, cleaned: paths inside the plugin, actions that fit what exists. */
function planSteps(plan: PlanAnswer, folderName: string, before: PluginFile[]): PlanStep[] {
  if (!Array.isArray(plan.files)) throw new Error("The model's plan had no files. Try again.");
  const prefix = `${folderName}/`;
  const steps: PlanStep[] = [];
  for (const f of plan.files) {
    let path = typeof f?.path === "string" ? cleanPath(f.path) : "";
    // Paths are relative to the plugin's folder; a model may still put the folder first.
    if (path.startsWith(prefix)) path = path.slice(prefix.length);
    if (!path || SKIPPED.test(path) || steps.some((s) => s.path === path)) continue;
    const old = before.find((b) => b.path === path);
    // An existing file is edited unless the plan says rewrite ("update" from older plans
    // counts as edit); a missing one is created.
    const action: PlanStep["action"] =
      f.action === "delete"
        ? "delete"
        : !old
          ? "create"
          : f.action === "rewrite"
            ? "rewrite"
            : "edit";
    if (action === "delete" && !old) continue;
    // Binary files (images, fonts) are kept: the model writes text.
    if (old && old.content === null) continue;
    const purpose = typeof f.purpose === "string" ? f.purpose.trim() : "";
    steps.push({ path, action, purpose, status: "pending", chars: 0 });
    if (steps.length >= MAX_PLAN_FILES) break;
  }
  return steps;
}

export interface PlanOptions {
  c: RunContext;
  folderName: string;
  settings: Settings;
  system: string;
  /** The plugin's files when the request was made. */
  before: PluginFile[];
  base: string;
  /** What the user asked for, in their own words. */
  request: string;
  /**
   * The prompt for editing one existing file: the plugin's related files in full and the
   * others by name (a smaller request than `base`, which carries every file).
   */
  editBase?: (related: PluginFile[], others: string[]) => string;
  images: File[];
  label: string;
  /** A new plugin. */
  fresh: boolean;
  onSteps: (steps: PlanStep[]) => void;
  /** Asks whether the plan may be carried out; left out: it may. */
  approve?: (summary: string, steps: PlanStep[]) => Promise<boolean>;
  /** Right before the first file is written: makes the checkpoint, and gives the files as
   * they are at that moment. */
  begin: (summary: string) => Promise<PluginFile[]>;
  /** A file was written (null: deleted). */
  onWritten: (path: string, content: string | null) => Promise<void>;
}

/**
 * Plans a change, then writes the planned files one by one (a request each, answered as
 * plain text), deleting the planned deletions last. Files are written as they come, so a
 * stop keeps what was done (and Undo puts it back).
 */
export async function runPlan(o: PlanOptions): Promise<PlanRun> {
  const { c, system, settings } = o;
  const { signal } = c;
  const images = o.images.length ? o.images : undefined;
  const run: PlanRun = { summary: "", changed: [], labels: [], error: null };
  const stop = () => Object.assign(new Error("Stopped."), { code: "cancelled" });
  const goOn = () => {
    if (signal.aborted) throw stop();
  };
  c.step(o.label);
  c.note("planning");
  o.onSteps([]);
  try {
    const plan = await ai.json<PlanAnswer>({
      system,
      prompt: `${o.base}\n\n${PLAN_RULES(o.fresh, o.request)}`,
      images,
      schema: PLAN_SCHEMA,
      maxTokens: PLAN_TOKENS,
      // Settings → Thinking: false asks the model not to think first.
      thinking: settings.thinkPlan,
      signal,
    });
    run.summary = plan.summary?.trim() ?? "";
    let steps = planSteps(plan, o.folderName, o.before);
    if (steps.length === 0) {
      throw new Error("The model planned no changes. Try saying more about what to do.");
    }
    if (o.approve && settings.askPlan) {
      c.note("waiting for your answer");
      if (!(await o.approve(run.summary, steps))) {
        throw stop();
      }
    }
    const count = () =>
      c.note(
        `${steps.filter((s) => s.status === "done").length} of ${plural(steps.length, "file")}`,
      );
    const show = (i: number, patch: Partial<PlanStep>) => {
      steps = steps.map((s, j) => (j === i ? { ...s, ...patch } : s));
      o.onSteps(steps);
      count();
    };
    o.onSteps(steps);
    count();
    const before = await o.begin(run.summary);
    const planText = steps.map((s) => `- ${s.path} (${s.action}): ${s.purpose}`).join("\n");
    const written = new Map<string, string>();
    for (const [i, step] of steps.entries()) {
      if (step.action === "delete") continue;
      goOn();
      show(i, { status: "writing", chars: 0 });
      const sofar = [...written].map(([p, t]) => `--- FILE: ${p} ---\n${t}`).join("\n\n");
      const planned = `${o.base}\n\n## The plan\n${planText}${
        sofar ? `\n\n## Files already written in this step (these versions count)\n${sofar}` : ""
      }`;
      const old = before.find((b) => b.path === step.path);
      let content: string;
      let result: string;
      if (step.action === "create" || !old || old.content === null) {
        const r = await ai.text({
          system,
          prompt: `${planned}\n\n${FILE_RULES(step)}`,
          images,
          maxTokens: FILE_TOKENS,
          // Settings → Thinking (off by default: the plan did the thinking, and local
          // reasoning models otherwise think for minutes per file).
          thinking: settings.thinkFiles,
          signal,
          onText: (_delta, all) => show(i, { chars: all.length }),
        });
        content = fileContent(r.text, step.path);
        if (r.truncated || !content.trim()) {
          show(i, { status: "failed" });
          throw new Error(
            r.truncated
              ? `${step.path} was cut off at the model's output limit (${r.text.length} characters). Ask for it in smaller parts, or use a model with a larger context.`
              : `The model wrote nothing for ${step.path}.`,
          );
        }
        result = "written";
      } else {
        // An existing file: edit blocks (or written whole when the plan says rewrite, or
        // when the blocks don't apply). The request carries the files it relates to: those
        // in the same folder, the top-level files and the plan's other files (as they are
        // now); the rest are named.
        const current = written.get(step.path) ?? old.content;
        const context = o.editBase
          ? `${o.editBase(...relatedFiles(step.path, before, written, steps))}\n\n## The plan\n${planText}`
          : planned;
        let r: Awaited<ReturnType<typeof ai.edit>>;
        try {
          const edit = (request: string, thinking: boolean) =>
            ai.edit({
              system,
              path: step.path,
              content: current,
              context,
              request,
              images,
              mode: step.action === "rewrite" ? "rewrite" : "edit",
              maxTokens: FILE_TOKENS,
              thinking,
              signal,
              onStage: (stage) =>
                show(i, {
                  stage:
                    stage === "edits"
                      ? "edit blocks"
                      : stage === "retry"
                        ? "retrying"
                        : "rewriting",
                }),
              onText: (_delta, all) => show(i, { chars: all.length }),
            });
          r = await edit(EDIT_REQUEST(step), settings.thinkFiles);
          // Small models sometimes say so without looking: this time they think first.
          if (!r.changed) r = await edit(EDIT_AGAIN(step), true);
        } catch (e) {
          show(i, { status: "failed" });
          if (codeOf(e) === "cancelled" || codeOf(e) === "denied") throw e;
          throw new Error(`${step.path}: ${message(e)}`);
        }
        if (!r.changed) {
          show(i, { status: "done", result: "not changed" });
          run.labels.push(`${step.path} (not changed)`);
          continue;
        }
        content = r.content;
        const n = r.edits.length;
        result = r.rewritten
          ? step.action === "rewrite"
            ? "rewritten"
            : "rewritten (fallback)"
          : `edited (${plural(n, "change")})`;
      }
      await folder.write(`${o.folderName}/${step.path}`, content);
      written.set(step.path, content);
      run.changed.push(step.path);
      run.labels.push(
        result === "written" ? step.path : `${step.path} (${result.replace(/ \((.*)\)$/, ", $1")})`,
      );
      await o.onWritten(step.path, content);
      show(i, { status: "done", chars: content.length, result });
    }
    for (const [i, step] of steps.entries()) {
      if (step.action !== "delete") continue;
      goOn();
      await folder.delete(`${o.folderName}/${step.path}`);
      run.changed.push(`${step.path} (deleted)`);
      run.labels.push(`${step.path} (deleted)`);
      await o.onWritten(step.path, null);
      show(i, { status: "done" });
    }
  } catch (e) {
    run.error = e;
  } finally {
    o.onSteps([]);
  }
  return run;
}

/** Why a plan stopped, in the user's words; null when they stopped it themselves. */
export function planProblem(r: PlanRun): string | null {
  if (!r.error || codeOf(r.error) === "cancelled") return null;
  const done = r.changed.length;
  return done > 0 ? `Stopped after ${plural(done, "file")}: ${message(r.error)}` : message(r.error);
}
