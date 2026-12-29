import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { KnowledgeFile, Project, ProjectTemplate, TemplateChanges } from "@/bindings";
import { DiffView } from "@/features/extensions/SkillSavePreview";
import { fileDiffRows } from "@/features/github/lineDiff";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { FileTree } from "./FileTree";
import { formatSize } from "./knowledge";
import { DialogButtons, field, Modal } from "./ProjectDialogs";
import { useProjectKnowledge, useSaveTemplate, useTemplateChanges, useTemplates } from "./queries";
import { usePermissionNote } from "./usePermissionNote";

/** Notes that chats saved ("Save to project context") are mostly about one job. */
const FROM_CHATS = /^From chats\//;

/** Saves a project as a template, or updates a template from it. */
export function SaveTemplateDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="window"
      title="Save as template"
      description="New projects can start with a copy of what you choose here."
    >
      <SaveTemplateForm project={project} onDone={() => onOpenChange(false)} />
    </Modal>
  );
}

/** Each file's place in the tree: its name, made unique. A note has a title, not a path. */
function treePaths(files: KnowledgeFile[]): Map<string, KnowledgeFile> {
  const out = new Map<string, KnowledgeFile>();
  for (const f of files) {
    const name = f.kind === "note" ? f.name.replaceAll("/", "∕") : f.name;
    let path = name;
    for (let n = 2; out.has(path); n += 1) path = `${name} (${n})`;
    out.set(path, f);
  }
  return out;
}

function SaveTemplateForm({ project, onDone }: { project: Project; onDone: () => void }) {
  const templates = useTemplates();
  const knowledge = useProjectKnowledge(project.id);
  const permissions = usePermissionNote(project.id);
  /** The template to update; "" makes a new one. */
  const [target, setTarget] = useState("");
  const changes = useTemplateChanges(project.id, target || null);
  const error =
    templates.error ?? knowledge.error ?? permissions.error ?? (target ? changes.error : null);
  if (error) {
    return (
      <p role="alert" className="text-md text-danger">
        {errorMessage(error)}
      </p>
    );
  }
  if (templates.isPending || !knowledge.data || !permissions.known) {
    return <p className="text-md text-fg-muted">Loading…</p>;
  }
  const template = templates.data.find((t) => t.project.id === target);
  return (
    <div className="flex min-h-0 flex-col gap-4">
      {templates.data.length > 0 && (
        <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
          Save to
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className={`${field} h-10`}
          >
            <option value="">A new template</option>
            <optgroup label="Update an existing template">
              {templates.data.map((t) => (
                <option key={t.project.id} value={t.project.id}>
                  {t.project.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      )}
      {template && (!changes.data || changes.isFetching) ? (
        <p className="text-md text-fg-muted">Comparing with the template…</p>
      ) : (
        <Choices
          key={target}
          project={project}
          template={template}
          changes={template && changes.data}
          files={knowledge.data.files}
          permissionNote={permissions.set ? permissions.hint : ""}
          onDone={onDone}
        />
      )}
    </div>
  );
}

function Choices({
  project,
  template,
  changes,
  files,
  permissionNote,
  onDone,
}: {
  project: Project;
  /** The template to update; none makes a new one. */
  template?: ProjectTemplate;
  changes?: TemplateChanges;
  files: KnowledgeFile[];
  /** What the project's permissions are, "" when they are the defaults. */
  permissionNote: string;
  onDone: () => void;
}) {
  const save = useSaveTemplate();
  const navigate = useNavigate();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState("");
  const before = template?.project.instructions ?? "";
  const instructionsDiffer = project.instructions !== before;
  // An update can't empty the template's instructions by accident.
  const canInstructions = project.instructions !== "" && instructionsDiffer;
  const canPermissions = changes ? changes.permissions : permissionNote !== "";
  const [instructions, setInstructions] = useState(canInstructions);
  // An update offers them, but permissions are often raised for one job only.
  const [permissions, setPermissions] = useState(canPermissions && !template);
  const paths = useMemo(() => treePaths(files), [files]);
  const change = useMemo(() => new Map(changes?.files.map((f) => [f.id, f.change])), [changes]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        [...paths]
          .filter(([, f]) => (template ? change.get(f.id) === "updated" : !FROM_CHATS.test(f.name)))
          .map(([path]) => path),
      ),
  );
  const tree = useMemo(
    () =>
      [...paths]
        .filter(([, f]) => change.get(f.id) !== "unchanged")
        .map(([path, f]) => ({
          path,
          note: [
            { added: "New", updated: "Changed", unchanged: "" }[change.get(f.id) ?? "unchanged"],
            formatSize(f.chars),
          ]
            .filter(Boolean)
            .join(" · "),
        })),
    [paths, change],
  );
  const same = files.length - tree.length;
  const diff = useMemo(
    () =>
      template && canInstructions
        ? fileDiffRows(before, project.instructions)
            .map((r) =>
              r.kind === "hunk"
                ? `@@ ${r.text} @@`
                : `${r.kind === "add" ? "+" : r.kind === "remove" ? "-" : " "}${r.text}`,
            )
            .join("\n")
        : null,
    [template, canInstructions, before, project.instructions],
  );
  const nothing = !instructions && !permissions && chosen.size === 0;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          {
            projectId: project.id,
            templateId: template?.project.id ?? null,
            name,
            description,
            instructions,
            permissions,
            files: [...chosen].flatMap((path) => paths.get(path)?.id ?? []),
          },
          {
            onSuccess: (saved) => {
              onDone();
              toast(`${template ? "Updated" : "Saved"} the template “${saved.name}”`, "info", {
                label: "Open",
                run: () => navigate(`/template/${saved.id}`),
              });
            },
          },
        );
      }}
    >
      <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
        {!template && (
          <>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
              Name
              <input
                data-autofocus=""
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={`${field} h-10 shrink-0`}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
              What is it for? (optional)
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Turn a PDF into a Joomla site"
                className={`${field} h-10 shrink-0`}
              />
            </label>
          </>
        )}
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1.5 text-sm font-medium text-fg-muted">
            {template ? "What to update" : "What to keep"}
          </legend>
          <Choice
            label="Instructions"
            checked={instructions}
            disabled={!canInstructions}
            onChange={setInstructions}
            note={
              project.instructions === ""
                ? "The project has none"
                : template && !instructionsDiffer
                  ? "Same as in the template"
                  : project.instructions.split("\n", 1)[0]
            }
          />
          {diff && instructions && (
            <div className="mb-1 ml-6 max-h-60 overflow-auto">
              <DiffView diff={diff} label="Changes to the instructions" />
            </div>
          )}
          <Choice
            label="Permissions"
            checked={permissions}
            disabled={!canPermissions}
            onChange={setPermissions}
            note={
              template && !canPermissions
                ? "Same as in the template"
                : permissionNote || "The defaults"
            }
          />
        </fieldset>
        {files.length > 0 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-sm font-medium text-fg-muted">Files from Context</p>
            {tree.length > 0 && (
              <div className="rounded-xl border border-line p-1.5">
                <FileTree
                  label="Files to keep in the template"
                  files={tree}
                  chosen={chosen}
                  onChange={setChosen}
                />
              </div>
            )}
            {same > 0 && (
              <p className="text-sm text-fg-subtle">
                {same === 1 ? "1 file is" : `${same} files are`} the same in the template.
              </p>
            )}
          </div>
        )}
        <p className="text-sm text-fg-subtle">
          {template
            ? "Files that are only in the template stay there. Projects made from it before don’t change."
            : "Chats, memory, scheduled tasks and linked folders are not part of a template."}
        </p>
      </div>
      {save.error && (
        <p role="alert" className="text-base text-danger">
          {errorMessage(save.error)}
        </p>
      )}
      <DialogButtons
        onCancel={onDone}
        submitLabel={template ? "Update template" : "Save template"}
        disabled={(template ? nothing : !name.trim()) || save.isPending}
      />
    </form>
  );
}

function Choice({
  label,
  note,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  note: ReactNode;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={cn("flex h-8 items-center gap-2 text-md", disabled && "opacity-60")}>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="block size-4 shrink-0 accent-accent"
      />
      <span className="shrink-0 text-fg">{label}</span>
      <span className="min-w-0 truncate text-sm text-fg-muted">{note}</span>
    </label>
  );
}
