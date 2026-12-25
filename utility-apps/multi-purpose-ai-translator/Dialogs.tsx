import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Dialog, Field, IconButton, TextArea, TextInput, Toggle } from "oxide/ui";
import type { Term } from "./engine";
import { DEFAULT_STYLES, type Style } from "./styles";

/** The styles: change, add, delete, or bring the first ones back. */
export function StylesDialog({
  open,
  styles,
  onClose,
  onChange,
  onChoose,
}: {
  open: boolean;
  styles: Style[];
  onClose: () => void;
  onChange: (next: Style[]) => void;
  onChoose: (id: string) => void;
}) {
  const [edit, setEdit] = useState<Style | null>(null);
  useEffect(() => {
    if (!open) setEdit(null);
  }, [open]);
  const isNew = edit !== null && !styles.some((s) => s.id === edit.id);
  const missing = DEFAULT_STYLES.filter((d) => !styles.some((s) => s.id === d.id));
  const save = () => {
    if (!edit) return;
    const clean = { ...edit, name: edit.name.trim(), description: edit.description.trim() };
    onChange(isNew ? [...styles, clean] : styles.map((s) => (s.id === clean.id ? clean : s)));
    if (isNew) onChoose(clean.id);
    setEdit(null);
  };
  return (
    <Dialog
      title={edit ? (isNew ? "New style" : "Change the style") : "Styles"}
      open={open}
      onClose={onClose}
      footer={
        edit ? (
          <>
            <Button onClick={() => setEdit(null)}>Cancel</Button>
            <Button
              kind="primary"
              disabled={!edit.name.trim() || !edit.description.trim()}
              onClick={save}
            >
              Save
            </Button>
          </>
        ) : (
          <>
            <Button
              disabled={missing.length === 0}
              title={missing.length ? undefined : "All the original styles are here"}
              onClick={() => onChange([...styles, ...missing])}
            >
              Bring back the original styles
            </Button>
            <Button
              kind="primary"
              onClick={() =>
                setEdit({ id: Date.now().toString(36), name: "", description: "", whole: false })
              }
            >
              <Plus /> New style
            </Button>
          </>
        )
      }
    >
      {edit ? (
        <div className="flex flex-col gap-4">
          <Field label="Name">
            <TextInput
              autoFocus
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
          </Field>
          <Field label="Instruction" hint="What the model is told about the way to translate.">
            <TextArea
              rows={4}
              value={edit.description}
              onChange={(e) => setEdit({ ...edit, description: e.target.value })}
            />
          </Field>
          <Toggle
            label="For the text as a whole"
            hint="For summaries and free rewriting. Otherwise it goes passage by passage."
            checked={edit.whole === true}
            onChange={(whole) => setEdit({ ...edit, whole })}
          />
        </div>
      ) : (
        <ul className="flex flex-col">
          {styles.map((s) => (
            <li
              key={s.id}
              className="flex items-start gap-2 border-b border-line py-2.5 last:border-b-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{s.name}</span>
                <span className="block text-[12px] text-fg-muted">{s.description}</span>
              </span>
              <IconButton label={`Change ${s.name}`} onClick={() => setEdit(s)}>
                <Pencil />
              </IconButton>
              <IconButton
                label={`Delete ${s.name}`}
                disabled={styles.length < 2}
                onClick={() => onChange(styles.filter((x) => x.id !== s.id))}
              >
                <Trash2 />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Words with a fixed translation, or none. */
export function GlossaryDialog({
  open,
  terms,
  onClose,
  onChange,
}: {
  open: boolean;
  terms: Term[];
  onClose: () => void;
  onChange: (next: Term[]) => void;
}) {
  const rows = [...terms, { word: "", to: "" }];
  const set = (i: number, patch: Partial<Term>) =>
    onChange(
      rows
        .map((r, j) => (j === i ? { ...r, ...patch } : r))
        .filter((r, j) => j < terms.length || r.word !== "" || r.to !== ""),
    );
  return (
    <Dialog
      title="Glossary"
      open={open}
      onClose={() => {
        onChange(terms.filter((t) => t.word.trim()));
        onClose();
      }}
    >
      <p className="mb-3 text-[13px] text-fg-muted">
        Words that are always translated your way. Leave the second box empty for a word that stays
        as it is, such as a name.
      </p>
      <ul className="flex flex-col gap-2">
        {rows.map((t, i) => (
          <li key={i} className="flex items-center gap-2">
            <TextInput
              aria-label={`Word ${i + 1}`}
              placeholder="Word"
              value={t.word}
              onChange={(e) => set(i, { word: e.target.value })}
            />
            <TextInput
              aria-label={`Translation ${i + 1}`}
              placeholder="Stays as it is"
              value={t.to}
              onChange={(e) => set(i, { to: e.target.value })}
            />
            <IconButton
              label={`Delete word ${i + 1}`}
              disabled={i >= terms.length}
              onClick={() => onChange(terms.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </IconButton>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
