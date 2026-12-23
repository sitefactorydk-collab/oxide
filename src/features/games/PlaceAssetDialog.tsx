import { useState } from "react";
import type { Game, GameAsset, GameScene } from "@/bindings";
import { errorMessage } from "@/lib/api";
import type { SceneEntityRef } from "@/gameframe/protocol";
import { fileOf, newEntityId, standingHeight } from "./assetText";
import { DialogButtons, FIELD, GameDialog, LABEL } from "./GameDialog";
import { useChangeScene } from "./queries";

/** Puts a copy of a model into a scene file. */
export function PlaceAssetDialog({
  game,
  asset,
  scenes,
  onPlaced,
  onChanged,
  onClose,
}: {
  game: Game;
  asset: GameAsset;
  scenes: GameScene[];
  onPlaced: (entity: SceneEntityRef) => void;
  /** The file was saved: the game loads again. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const place = useChangeScene(game.id, onChanged);
  const [path, setPath] = useState(scenes[0]?.path ?? "");
  const scene = scenes.find((s) => s.path === path);
  /** `null`: the suggested one. */
  const [ownId, setOwnId] = useState<string | null>(null);
  const id = (ownId ?? newEntityId(asset.path, scene)).trim();
  const [position, setPosition] = useState(["0", standingHeight(asset), "0"]);
  const [solid, setSolid] = useState(true);
  const [x, y, z] = position.map((p) => (p.trim() ? Number(p.replace(",", ".")) : NaN));
  const ready = id !== "" && [x, y, z].every(Number.isFinite);
  return (
    <GameDialog title={`Place ${fileOf(asset.path)}`} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || place.isPending) return;
          place.mutate(
            {
              path,
              change: {
                kind: "place",
                id,
                model: asset.path,
                position: [x ?? 0, y ?? 0, z ?? 0],
                solid,
              },
            },
            { onSuccess: () => onPlaced({ scene: path, id }) },
          );
        }}
      >
        {scenes.length > 1 && (
          <label className={LABEL}>
            Scene
            <select value={path} onChange={(e) => setPath(e.target.value)} className={FIELD}>
              {scenes.map((s) => (
                <option key={s.path}>{s.path}</option>
              ))}
            </select>
          </label>
        )}
        <label className={LABEL}>
          Id
          <input
            autoFocus
            value={ownId ?? id}
            onChange={(e) => setOwnId(e.target.value)}
            className={FIELD}
          />
        </label>
        <div role="group" aria-label="Position" className={LABEL}>
          Position in metres (y is up)
          <div className="flex gap-2">
            {(["x", "y", "z"] as const).map((axis, i) => (
              <div key={axis} className="flex min-w-0 flex-1 items-center gap-1.5">
                <span aria-hidden>{axis}</span>
                <input
                  inputMode="decimal"
                  aria-label={`Position ${axis}`}
                  value={position[i]}
                  onChange={(e) =>
                    setPosition((p) => p.map((v, k) => (k === i ? e.target.value : v)))
                  }
                  className={FIELD}
                />
              </div>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-fg">
          <input type="checkbox" checked={solid} onChange={(e) => setSolid(e.target.checked)} />
          Solid: characters stop at the box around it
        </label>
        {place.error && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(place.error)}
          </p>
        )}
        <DialogButtons
          submit="Place in scene"
          disabled={!ready || place.isPending}
          onClose={onClose}
        />
      </form>
    </GameDialog>
  );
}
