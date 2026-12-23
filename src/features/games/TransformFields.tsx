import { useEffect, useRef, useState } from "react";
import type { SceneEntity } from "@/bindings";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useChangeScene } from "./queries";
import { number } from "./sceneTree";

const ROWS = [
  ["position", "Position", "m"],
  ["rotation", "Rotation", "°"],
  ["scale", "Scale", "×"],
] as const;
const AXES = ["x", "y", "z"] as const;
type Field = (typeof ROWS)[number][0];
type Typed = Record<Field, string[]>;
type Vector = [number, number, number];

const typed = (e: SceneEntity): Typed => ({
  position: e.position.map(number),
  rotation: e.rotation.map(number),
  scale: e.scale.map(number),
});

/** `1,5` counts as 1.5; anything that isn't a number is `null`. */
function read(text: string): number | null {
  const t = text.trim().replace(",", ".");
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? n : null;
}

const vector = (row: string[]): Vector | null => {
  const [x, y, z] = row.map(read);
  return x == null || y == null || z == null ? null : [x, y, z];
};

/**
 * Where an entity stands, as its scene file says. Typed numbers are saved with Enter or when
 * the fields are left, so changing all three makes one checkpoint.
 */
export function TransformFields({
  gameId,
  scene,
  entity,
  onChanged,
}: {
  gameId: string;
  scene: string;
  entity: SceneEntity;
  /** The file was saved: the game loads again. */
  onChanged: () => void;
}) {
  const saved = JSON.stringify(typed(entity));
  const [draft, setDraft] = useState<Typed>(() => typed(entity));
  const box = useRef<HTMLFieldSetElement>(null);
  const { mutate, isPending, error, reset } = useChangeScene(gameId, onChanged);
  // The file changed (the AI moved it, a restore): shown, unless the user is typing.
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) setDraft(JSON.parse(saved) as Typed);
  }, [saved]);

  const change = JSON.stringify(draft) !== saved;
  const position = vector(draft.position);
  const rotation = vector(draft.rotation);
  const scale = vector(draft.scale);
  const wrong = !position || !rotation || !scale;
  const save = () => {
    if (!change || isPending || !position || !rotation || !scale) return;
    mutate({
      path: scene,
      change: { kind: "transform", id: entity.id, position, rotation, scale },
    });
  };
  return (
    <fieldset
      ref={box}
      className="flex flex-col gap-1.5"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") save();
        if (e.key === "Escape") {
          setDraft(JSON.parse(saved) as Typed);
          reset();
        }
      }}
    >
      <legend className="sr-only">Where it stands</legend>
      <div aria-hidden className="flex items-center gap-1.5 text-center text-xs text-fg-subtle">
        <span className="w-16 shrink-0" />
        {AXES.map((axis) => (
          <span key={axis} className="min-w-0 flex-1">
            {axis}
          </span>
        ))}
        <span className="w-4 shrink-0" />
      </div>
      {ROWS.map(([field, label, unit]) => (
        <div key={field} className="flex items-center gap-1.5">
          <span className="w-16 shrink-0 text-sm text-fg-muted">{label}</span>
          {AXES.map((axis, i) => (
            <input
              key={axis}
              inputMode="decimal"
              aria-label={`${label} ${axis}`}
              aria-invalid={read(draft[field][i] ?? "") === null}
              value={draft[field][i] ?? ""}
              onChange={(e) => {
                reset();
                const value = e.target.value;
                setDraft((d) => ({ ...d, [field]: d[field].map((v, k) => (k === i ? value : v)) }));
              }}
              className={cn(
                "h-7 w-0 min-w-0 flex-1 rounded-md border border-line bg-raised px-1.5 text-sm text-fg outline-none focus:border-accent",
                read(draft[field][i] ?? "") === null && "border-danger",
              )}
            />
          ))}
          <span aria-hidden className="w-4 shrink-0 text-sm text-fg-subtle">
            {unit}
          </span>
        </div>
      ))}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(error)}
        </p>
      ) : (
        <p className="text-sm text-fg-subtle">
          {wrong
            ? "Each field needs a number."
            : isPending
              ? "Saving…"
              : change
                ? "Enter saves, Esc takes it back."
                : `Saved in ${scene}.`}
        </p>
      )}
    </fieldset>
  );
}
