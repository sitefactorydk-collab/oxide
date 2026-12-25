import { FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  Dialog,
  Field,
  Notice,
  RunNotice,
  Select,
  TextArea,
  TextInput,
  Toggle,
  type Run,
} from "oxide/ui";
import type { FolderInfo } from "oxide";
import { nameOf, type Checkpoint, type Gone, type Preview } from "./checkpoints";
import type { PlanStep } from "./plan";
import { Shots } from "./Shots";
import { Steps, type Question } from "./Steps";
import { brief, message, when } from "./text";
import {
  capital,
  plural,
  type Item,
  type Kind,
  type Platform,
  type Settings,
  type VersionPlace,
} from "./types";
import { nextVersion, validVersion } from "./versions";

const mono = "font-[family-name:var(--ox-font-mono)] text-[12px]";

/** A question with its answers. */
export function Ask({
  title,
  children,
  actions,
  onClose,
  wide,
}: {
  title: string;
  children: ReactNode;
  /** The answers beside Cancel. */
  actions: ReactNode;
  onClose: () => void;
  /** For answers with long names. */
  wide?: boolean;
}) {
  return (
    <Dialog
      open
      wide={wide}
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {actions}
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] leading-relaxed text-fg-muted">
        {children}
      </div>
    </Dialog>
  );
}

/** A path inside the plugin, for a new file or another name. */
export function NameDialog({
  title,
  initial,
  placeholder,
  onClose,
  onDone,
}: {
  title: string;
  initial: string;
  placeholder: string;
  onClose: () => void;
  onDone: (v: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const id = useId();
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit" form={id} disabled={!value.trim()}>
            OK
          </Button>
        </>
      }
    >
      <form
        id={id}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onDone(value.trim());
        }}
      >
        <Field label="Path inside the plugin">
          <TextInput
            autoFocus
            className={mono}
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

type TextSetting = {
  [K in keyof Settings]: Settings[K] extends string ? K : never;
}[keyof Settings];

export function SettingsDialog({
  platform: P,
  settings,
  home,
  onClose,
  onChooseFolder,
  onSave,
}: {
  platform: Platform;
  settings: Settings;
  home: FolderInfo | null;
  onClose: () => void;
  onChooseFolder: () => void;
  onSave: (s: Settings) => void;
}) {
  const [s, setS] = useState(settings);
  const field = (key: TextSetting, label: string, placeholder: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <TextInput
        value={s[key]}
        placeholder={placeholder}
        onChange={(e) => setS({ ...s, [key]: e.target.value })}
      />
    </Field>
  );
  return (
    <Dialog
      wide
      open
      title="Settings"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={() => onSave(s)}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={`${capital(P.nounPlural)} folder`}
          hint={`Each ${P.noun} is a folder inside it. Changing it doesn't move anything.`}
        >
          <div className="flex items-center gap-2">
            <TextInput readOnly className={mono} value={home?.path ?? "No folder chosen"} />
            <Button onClick={onChooseFolder}>
              <FolderOpen /> {home ? "Change…" : "Choose…"}
            </Button>
          </div>
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {field("author", "Author", "Your name or company")}
          {field("authorEmail", "Author e-mail", "info@example.com")}
          {field("authorUrl", "Author website", "https://example.com")}
          {P.categoryLabel && field("category", P.categoryLabel, "", P.categoryHelp)}
          {P.vendorLabel && field("vendor", P.vendorLabel, "Acme", "PascalCase, e.g. C10 or Acme.")}
        </div>
        <Field label="Always tell the AI">
          <TextArea
            rows={3}
            value={s.instructions}
            placeholder="e.g. Write the labels in Danish. Use 4 spaces. Keep CSS in assets/css."
            onChange={(e) => setS({ ...s, instructions: e.target.value })}
          />
        </Field>
        <Toggle
          label="Show me the plan first"
          hint="The AI says which files it wants to write, and waits for your yes."
          checked={s.askPlan}
          onChange={(askPlan) => setS({ ...s, askPlan })}
        />
        <Toggle
          label="Think before planning a change"
          hint="Better plans for bigger changes; with a local model this can take minutes."
          checked={s.thinkPlan}
          onChange={(thinkPlan) => setS({ ...s, thinkPlan })}
        />
        <Toggle
          label="Think before writing or editing each file"
          hint="Usually not needed: the plan says what goes in each file. Much slower with a local model."
          checked={s.thinkFiles}
          onChange={(thinkFiles) => setS({ ...s, thinkFiles })}
        />
      </div>
    </Dialog>
  );
}

export interface NewPlugin {
  kind: Kind;
  name: string;
  slug: string;
  group?: string;
  request: string;
  images: File[];
}

export function NewDialog({
  platform: P,
  items,
  run,
  steps,
  question,
  onClose,
  onCreate,
}: {
  platform: Platform;
  items: Item[];
  run: Run;
  steps: PlanStep[];
  question: Question | null;
  onClose: () => void;
  onCreate: (o: NewPlugin) => void;
}) {
  const id = useId();
  const [kindId, setKind] = useState(P.kinds[0].id);
  const [groupId, setGroup] = useState<string | null>(null);
  const [name, setName] = useState("");
  /** Null: made from the name. */
  const [ownSlug, setSlug] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [images, setImages] = useState<File[]>([]);
  const kind = P.kinds.find((k) => k.id === kindId) ?? P.kinds[0];
  const slug = ownSlug ?? kind.slugify(name);
  const groups = kind.groups;
  const group = groups && (groupId ?? groups.options[0]?.value);
  const takeIdea = (idea: string) => {
    setRequest(idea);
    const own = groups?.options.find((o) => idea.toLowerCase().startsWith(`${o.value}:`));
    if (own) setGroup(own.value);
  };
  const folderName = kind.folderName(slug, group);
  const taken = items.some((i) => i.folderName === folderName);
  const problem = slug ? (taken ? "That name is taken." : kind.slugProblem(slug)) : null;
  const ready =
    name.trim() !== "" && slug !== "" && !problem && (request.trim() !== "" || images.length > 0);
  return (
    <Dialog
      wide
      open
      title={`New ${P.noun}`}
      onClose={() => !run.busy && onClose()}
      footer={
        !run.busy && (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button kind="primary" type="submit" form={id} disabled={!ready}>
              Generate {P.noun}
            </Button>
          </>
        )
      }
    >
      <form
        id={id}
        className="flex flex-col gap-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (ready && !run.busy)
            onCreate({ kind, name: name.trim(), slug, group, request: request.trim(), images });
        }}
      >
        {(P.kinds.length > 1 || groups) && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {P.kinds.length > 1 && (
              <Field label="Kind">
                <Select
                  value={kind.id}
                  disabled={run.busy}
                  onChange={(e) => setKind(e.target.value)}
                  options={P.kinds.map((k) => ({ value: k.id, label: k.label }))}
                />
              </Field>
            )}
            {groups && (
              <Field label={groups.label} hint={groups.hint}>
                <Select
                  value={group}
                  disabled={run.busy}
                  onChange={(e) => setGroup(e.target.value)}
                  options={groups.options}
                />
              </Field>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name">
            <TextInput
              autoFocus
              value={name}
              placeholder="e.g. C10 FAQ"
              disabled={run.busy}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field
            label="Machine name"
            error={problem}
            hint={slug ? `Folder: ${folderName}` : "Made from the name."}
          >
            <TextInput
              className={mono}
              value={slug}
              disabled={run.busy}
              onChange={(e) => setSlug(e.target.value)}
            />
          </Field>
        </div>
        <Field label="What should it do and look like?">
          <TextArea
            rows={6}
            value={request}
            disabled={run.busy}
            placeholder={kind.ideas[0] ?? ""}
            onChange={(e) => setRequest(e.target.value)}
          />
        </Field>
        {!request && !run.busy && (
          <div className="-mt-1 flex flex-wrap gap-1.5">
            {kind.ideas.map((idea) => (
              <Button key={idea} size="sm" title={idea} onClick={() => takeIdea(idea)}>
                {brief(idea, 48)}
              </Button>
            ))}
          </div>
        )}
        <Shots images={images} onChange={setImages} disabled={run.busy} />
        <RunNotice run={run} />
        {run.busy && <Steps run={run} steps={steps} question={question} />}
      </form>
    </Dialog>
  );
}

export function CloneDialog({
  item,
  items,
  onClose,
  onClone,
}: {
  item: Item;
  items: Item[];
  onClose: () => void;
  onClone: (name: string, slug: string) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(`${item.meta.name} copy`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slug = item.kind.slugify(name);
  const folderName = item.kind.folderName(slug, item.meta.group);
  const taken = items.some((i) => i.folderName === folderName);
  const problem = !slug
    ? "Give it a name."
    : taken
      ? "That name is taken."
      : item.kind.slugProblem(slug);
  return (
    <Dialog
      open
      title={`Clone ${item.meta.name}`}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" type="submit" form={id} disabled={problem !== null || busy}>
            Clone
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (problem || busy) return;
          setBusy(true);
          setError(null);
          onClone(name.trim(), slug)
            .catch((err: unknown) => setError(message(err)))
            .finally(() => setBusy(false));
        }}
      >
        <Field
          label="Name of the copy"
          error={problem}
          hint={`Folder: ${folderName} · ${item.meta.slug} becomes ${slug}`}
        >
          <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <p className="text-[12px] leading-snug text-fg-muted">
          The copy gets its own machine name, so both can be installed side by side: file names,
          class names, language keys and CSS prefixes that use “{item.meta.slug}” are renamed.
        </p>
        {error && <Notice kind="error">{error}</Notice>}
      </form>
    </Dialog>
  );
}

/** The version number in every place at once. */
export function VersionDialog({
  current,
  places,
  onClose,
  onSet,
}: {
  current: string;
  places: VersionPlace[];
  onClose: () => void;
  onSet: (to: string, download: boolean) => void;
}) {
  const id = useId();
  const now = current || places[0]?.value || "1.0.0";
  const [to, setTo] = useState(nextVersion(now, "patch"));
  const fine = validVersion(to.trim());
  return (
    <Dialog
      open
      title="Version"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button disabled={!fine || !places.length} onClick={() => onSet(to.trim(), true)}>
            Set and download ZIP
          </Button>
          <Button kind="primary" type="submit" form={id} disabled={!fine || !places.length}>
            Set everywhere
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (fine && places.length) onSet(to.trim(), false);
        }}
      >
        <Field label="New version" error={fine ? null : "Write it like 1.2.0."}>
          <TextInput autoFocus value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-1.5">
          {(["patch", "minor", "major"] as const).map((part) => (
            <Button key={part} size="sm" onClick={() => setTo(nextVersion(now, part))}>
              {nextVersion(now, part)}
            </Button>
          ))}
        </div>
        {places.length === 0 ? (
          <Notice kind="warning">No version number was found in the files.</Notice>
        ) : (
          <div className="text-[13px] text-fg-muted">
            <p>It is in {plural(places.length, "place")} now:</p>
            <ul aria-label="Where the version is" className="mt-1.5 flex flex-col gap-1">
              {places.map((p) => (
                <li key={`${p.path}-${p.at}`} className={`flex justify-between gap-3 ${mono}`}>
                  <span className="min-w-0 truncate">{p.path}</span>
                  <span className={p.value === now ? "" : "text-danger"}>{p.value}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Dialog>
  );
}

/** Every checkpoint of the open plugin. */
export function CheckpointsDialog({
  noun,
  points,
  onClose,
  onCompare,
  onRestore,
}: {
  noun: string;
  points: Checkpoint[];
  onClose: () => void;
  onCompare: (c: Checkpoint) => void;
  onRestore: (c: Checkpoint) => void;
}) {
  return (
    <Dialog wide open title="Checkpoints" onClose={onClose}>
      <p className="mb-3 text-[13px] leading-relaxed text-fg-muted">
        Oxide keeps the {noun} as it was before every AI change, Undo, restore, replacement and
        deletion: the last 30, in the folder .oxide-history beside your files. They are never in the
        ZIP.
      </p>
      {points.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-fg-muted">
          None yet. The first one is made before the first change.
        </p>
      ) : (
        <ul aria-label="Checkpoints" className="rounded-[12px] border border-line">
          {points.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 pr-2 pl-3 last:border-b-0"
            >
              <div className="min-w-[200px] flex-1">
                <p className="text-[13px] break-words">{nameOf(c)}</p>
                <p className="text-[12px] text-fg-muted">
                  {when(c.at)}
                  {c.version && ` · version ${c.version}`}
                </p>
              </div>
              <Button size="sm" kind="ghost" onClick={() => onCompare(c)}>
                Compare with now
              </Button>
              <Button size="sm" onClick={() => onRestore(c)}>
                Restore…
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Asks before a checkpoint is restored, and says what that changes. */
export function RestoreDialog({
  point,
  unsaved,
  look,
  onClose,
  onRestore,
}: {
  point: Checkpoint;
  /** The files with unsaved edits. */
  unsaved: string[];
  look: () => Promise<Preview>;
  onClose: () => void;
  onRestore: (edits: "save" | "discard") => void;
}) {
  const [found, setFound] = useState<Preview | string | null>(null);
  useEffect(() => {
    let alive = true;
    look().then(
      (p) => alive && setFound(p),
      (e: unknown) => alive && setFound(message(e)),
    );
    return () => {
      alive = false;
    };
    // Once: the plugin can't change while the dialog is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ready = found !== null && typeof found !== "string";
  const files = ready ? [...found.changes.map((c) => c.path), ...found.others] : [];
  const nothing = ready && files.length === 0 && unsaved.length === 0;
  return (
    <Ask
      title="Restore this checkpoint?"
      wide={unsaved.length > 0}
      onClose={onClose}
      actions={
        <>
          {unsaved.length > 0 && (
            <Button kind="danger" disabled={!ready} onClick={() => onRestore("discard")}>
              Discard my edits and restore
            </Button>
          )}
          <Button kind="primary" disabled={!ready || nothing} onClick={() => onRestore("save")}>
            {unsaved.length > 0 ? "Save my edits and restore" : "Restore"}
          </Button>
        </>
      }
    >
      <p>
        <span className="text-fg">{nameOf(point)}</span>, {when(point.at)}
      </p>
      {found === null ? (
        <p>Comparing…</p>
      ) : typeof found === "string" ? (
        <Notice kind="error">{found}</Notice>
      ) : nothing ? (
        <p>The files are the same now, so there is nothing to restore.</p>
      ) : (
        <>
          <p>
            {files.length === 0
              ? "The saved files are the same."
              : `This changes ${plural(files.length, "file")}:`}
          </p>
          {files.length > 0 && (
            <ul className={`max-h-40 overflow-y-auto pl-1 ${mono}`}>
              {files.map((f) => (
                <li key={f} className="break-words">
                  {f}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {unsaved.length > 0 && (
        <Notice kind="warning" title={`${plural(unsaved.length, "file")} with unsaved edits`}>
          {unsaved.join(", ")}. When they are saved first, they are in the checkpoint that is made
          now.
        </Notice>
      )}
      <p>How it is now becomes a checkpoint too, so you can go back again.</p>
    </Ask>
  );
}

/** Deleted plugins, to bring back or delete for good. */
export function GoneDialog({
  platform: P,
  gone,
  onClose,
  onRestore,
  onForget,
}: {
  platform: Platform;
  gone: Gone[];
  onClose: () => void;
  onRestore: (g: Gone) => void;
  onForget: (g: Gone) => void;
}) {
  const [sure, setSure] = useState<string | null>(null);
  return (
    <Dialog wide open title={`Deleted ${P.nounPlural}`} onClose={onClose}>
      <ul className="rounded-[12px] border border-line">
        {gone.map((g) => (
          <li
            key={g.folderName}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 pr-2 pl-3 last:border-b-0"
          >
            <div className="min-w-[200px] flex-1">
              <p className="text-[13px]">
                {g.newest.name || g.folderName}
                {g.newest.version && ` ${g.newest.version}`}
              </p>
              <p className="text-[12px] text-fg-muted">
                {nameOf(g.newest)}, {when(g.newest.at)}
              </p>
            </div>
            {sure === g.folderName ? (
              <>
                <span className="text-[12px] text-fg-muted">It can't be brought back then.</span>
                <Button size="sm" onClick={() => setSure(null)}>
                  Keep it
                </Button>
                <Button size="sm" kind="danger" onClick={() => onForget(g)}>
                  Delete for good
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" onClick={() => onRestore(g)}>
                  Restore
                </Button>
                <Button size="sm" kind="ghost" onClick={() => setSure(g.folderName)}>
                  <Trash2 /> Delete for good…
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {gone.length === 0 && (
        <p className="py-4 text-center text-[13px] text-fg-muted">Nothing here any more.</p>
      )}
    </Dialog>
  );
}
