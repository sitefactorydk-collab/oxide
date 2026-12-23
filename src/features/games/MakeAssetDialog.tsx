import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { commands, type Game, type GameAsset } from "@/bindings";
import { unwrap } from "@/lib/api";
import {
  assetFileName,
  assetFolder,
  designStyle,
  makeAssetMessage,
  type NewAsset,
} from "./assetText";
import { DialogButtons, FIELD, GameDialog, LABEL } from "./GameDialog";
import { gameKeys } from "./queries";

const DESIGN = "DESIGN.md";

/** Asks what a new model should be and prepares the message that has the AI make it. */
export function MakeAssetDialog({
  game,
  assets,
  hasScene,
  suggested,
  onMessage,
  onClose,
}: {
  game: Game;
  assets: GameAsset[];
  hasScene: boolean;
  /** A model the game names but doesn't have. */
  suggested?: string;
  onMessage: (text: string) => void;
  onClose: () => void;
}) {
  const design = useQuery({
    queryKey: gameKeys.file(game.id, DESIGN),
    // Most games have none before their first plan.
    queryFn: () => unwrap(commands.readGameFile(game.id, DESIGN)).catch(() => null),
    staleTime: 0,
  });
  const [asset, setAsset] = useState<Omit<NewAsset, "style">>({
    name: suggested ?? "",
    purpose: "",
    height: "",
  });
  /** `null`: as DESIGN.md says. */
  const [style, setStyle] = useState<string | null>(null);
  const says = style ?? designStyle(design.data?.text ?? "") ?? "";
  const file = assetFileName(asset.name);
  const path = `${assetFolder(assets)}/${file}.glb`;
  const taken = assets.some((a) => a.path.toLowerCase() === path.toLowerCase());
  const height = asset.height.trim().replace(",", ".");
  const wrongHeight = height !== "" && !(Number(height) > 0);
  const set = (change: Partial<typeof asset>) => setAsset((a) => ({ ...a, ...change }));
  return (
    <GameDialog title="Make an asset" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!file || taken || wrongHeight) return;
          onMessage(makeAssetMessage({ ...asset, style: says }, path, hasScene));
        }}
      >
        <label className={LABEL}>
          Name
          <input
            autoFocus
            value={asset.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="Barrel"
            className={FIELD}
          />
          {taken ? (
            <span role="alert" className="font-normal text-danger">
              There is a {path} already. Use “Change this one…” for it.
            </span>
          ) : (
            file && <span className="font-normal text-fg-subtle">{path}</span>
          )}
        </label>
        <label className={LABEL}>
          What it is for
          <input
            value={asset.purpose}
            onChange={(e) => set({ purpose: e.target.value })}
            placeholder="Stands in the cellars; breaks when hit"
            className={FIELD}
          />
        </label>
        <label className={LABEL}>
          Height in metres
          <input
            inputMode="decimal"
            value={asset.height}
            onChange={(e) => set({ height: e.target.value })}
            placeholder="1.1"
            aria-invalid={wrongHeight}
            className={FIELD}
          />
        </label>
        <label className={LABEL}>
          Style
          <textarea
            rows={3}
            value={says}
            onChange={(e) => setStyle(e.target.value)}
            placeholder="Low poly, warm colours, a little worn"
            className={`${FIELD} h-auto resize-y py-2`}
          />
        </label>
        <p className="text-sm text-fg-subtle">
          This writes a message in the chat. You can change it before you send it.
        </p>
        <DialogButtons
          submit="Write the message"
          disabled={!file || taken || wrongHeight}
          onClose={onClose}
        />
      </form>
    </GameDialog>
  );
}
