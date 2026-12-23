import {
  Box,
  Columns2,
  FileQuestion,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { useMemo, useReducer, useState, type ReactNode } from "react";
import type { Game, GameAsset, GameAssets, GameAssetWarning, GameSession } from "@/bindings";
import type { SceneEntityRef } from "@/gameframe/protocol";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatBytes, formatRelative } from "@/lib/time";
import { AssetViewer } from "./AssetViewer";
import { assetUrl, smallPicture, versionUrl, type Shown } from "./assetView";
import { changeAssetMessage, fileOf } from "./assetText";
import { BlenderStrip } from "./BlenderStrip";
import { MakeAssetDialog } from "./MakeAssetDialog";
import { PlaceAssetDialog } from "./PlaceAssetDialog";
import {
  canMake,
  useAssetVersions,
  useBlender,
  useGameAssets,
  useGameScenes,
  useTurnModel,
} from "./queries";
import { metres } from "./sceneTree";

const keyOf = (game: Game, a: GameAsset) => `${game.id}|${a.path}|${a.modifiedAt}|${a.size}`;
const BUTTON =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2.5 text-sm text-fg hover:bg-hover disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4";

/** Only a model that can't be used is an error; the rest are remarks. */
const tone = (warnings: GameAssetWarning[]) =>
  warnings.some((w) => w.kind === "broken") ? "text-danger" : "text-fg-subtle";

/** The game's 3D models: how they look, what is wrong with them, and making more in Blender. */
export function AssetsPane({
  game,
  session,
  shown,
  onMessage,
  onChanged,
  onPlaced,
}: {
  game: Game;
  session: GameSession;
  /** The Assets view is showing. */
  shown: boolean;
  /** Puts a prepared message into the message box. */
  onMessage: (text: string) => void;
  onChanged: () => void;
  onPlaced: (entity: SceneEntityRef) => void;
}) {
  const { data, error } = useGameAssets(game.id, shown);
  const { data: scenes } = useGameScenes(game.id, shown);
  const { data: blender } = useBlender(shown);
  const [picked, setPicked] = useState<string | null>(null);
  /** The dialog for a new model; with the name of a missing one. */
  const [making, setMaking] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const turn = useTurnModel(game.id, onChanged);
  const assets = data?.assets ?? [];
  const asset = assets.find((a) => a.path === picked) ?? assets[0];
  const usable = (scenes ?? []).filter((s) => s.entities.length > 0 || s.problems.length === 0);
  const close = () => {
    setMaking(null);
    setPlacing(false);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-3 py-1.5">
        <BlenderStrip shown={shown} />
        <button
          type="button"
          className={BUTTON}
          disabled={!canMake(blender)}
          onClick={() => setMaking("")}
        >
          <Plus /> Make an asset…
        </button>
      </div>
      {error ? (
        <p role="alert" className="p-6 text-danger">
          {errorMessage(error)}
        </p>
      ) : !data ? (
        <div className="flex-1" aria-busy="true" />
      ) : assets.length === 0 && data.missing.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <Box aria-hidden className="size-6 text-fg-subtle" />
          <p className="text-md text-fg">This game has no 3D models yet.</p>
          <p className="max-w-md text-sm text-fg-muted">
            Models (.glb and .gltf files) in the game&apos;s folder show up here. The AI makes new
            ones in Blender.
          </p>
        </div>
      ) : (
        <Library
          game={game}
          session={session}
          data={data}
          asset={asset}
          onPick={setPicked}
          onMissing={canMake(blender) ? setMaking : undefined}
          actions={
            asset && (
              <>
                {usable.length > 0 && (
                  <button type="button" className={BUTTON} onClick={() => setPlacing(true)}>
                    <MapPin /> Place in scene…
                  </button>
                )}
                <button
                  type="button"
                  className={BUTTON}
                  disabled={turn.isPending || asset.warnings.some((w) => w.kind === "broken")}
                  title="Makes its back the front, in the file. The object in Blender stays as it is."
                  onClick={() => turn.mutate(asset.path)}
                >
                  <RotateCcw /> Turn around
                </button>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={!canMake(blender)}
                  onClick={() => onMessage(changeAssetMessage(asset))}
                >
                  <Pencil /> Change this one…
                </button>
                {turn.error && turn.variables === asset.path && (
                  <p role="alert" className="w-full text-sm text-danger">
                    {errorMessage(turn.error)}
                  </p>
                )}
              </>
            )
          }
        />
      )}
      {making !== null && (
        <MakeAssetDialog
          game={game}
          assets={assets}
          hasScene={usable.length > 0}
          suggested={making}
          onClose={close}
          onMessage={(text) => {
            close();
            onMessage(text);
          }}
        />
      )}
      {placing && asset && (
        <PlaceAssetDialog
          game={game}
          asset={asset}
          scenes={usable}
          onClose={close}
          onChanged={onChanged}
          onPlaced={(e) => {
            close();
            onPlaced(e);
          }}
        />
      )}
    </div>
  );
}

function Library({
  game,
  session,
  data,
  asset,
  onPick,
  onMissing,
  actions,
}: {
  game: Game;
  session: GameSession;
  data: GameAssets;
  asset: GameAsset | undefined;
  onPick: (path: string) => void;
  onMissing?: (name: string) => void;
  actions: ReactNode;
}) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const wanted = useMemo(
    () =>
      data.assets.map((a) => ({
        key: keyOf(game, a),
        model: assetUrl(session, a.path, a.modifiedAt),
      })),
    [data.assets, game, session],
  );
  const { data: versions } = useAssetVersions(game.id, asset);
  /** The version to compare with; belongs to one model. */
  const [compared, setCompared] = useState<{ path: string; hash: string } | null>(null);
  const old =
    compared && compared.path === asset?.path
      ? versions?.find((v) => v.hash === compared.hash)
      : undefined;
  const shown = useMemo<Shown[]>(() => {
    if (!asset) return [];
    const now = { model: assetUrl(session, asset.path, asset.modifiedAt) };
    if (!old) return [now];
    return [
      {
        model: versionUrl(session, asset.path, old.hash),
        label: `${old.checkpoint}, ${formatRelative(old.createdAt)}`,
      },
      { ...now, label: "Now" },
    ];
  }, [asset, old, session]);

  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="Models"
        className="flex w-64 max-w-[45%] shrink-0 flex-col overflow-y-auto border-r border-line py-1"
      >
        {data.missing.length > 0 && (
          <ul aria-label="Missing models" className="border-b border-line pb-1">
            {data.missing.map((m) => (
              <li key={m.name} className="flex items-start gap-2 px-3 py-1.5 text-sm">
                <FileQuestion aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
                <span className="min-w-0 flex-1">
                  <span className="block break-all text-fg">{m.name}</span>
                  <span className="block text-fg-muted">Missing: {m.usedIn} names it.</span>
                  {onMissing && (
                    <button
                      type="button"
                      className="text-accent hover:underline"
                      onClick={() => onMissing(fileOf(m.name).replace(/\.[^.]+$/, ""))}
                    >
                      Make it…
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {data.assets.map((a) => {
          const picture = smallPicture(keyOf(game, a));
          return (
            <button
              key={a.path}
              type="button"
              aria-current={a === asset ? "true" : undefined}
              title={a.path}
              onClick={() => onPick(a.path)}
              className={cn(
                "flex items-center gap-2 px-3 py-1.5 text-left",
                a === asset ? "bg-active" : "hover:bg-hover",
              )}
            >
              <span className="flex h-9 w-12 shrink-0 items-center justify-center rounded-md bg-sunken">
                {picture ? (
                  <img src={picture} alt="" className="size-full object-contain" />
                ) : (
                  <Box aria-hidden className="size-4 text-fg-subtle" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-fg">{fileOf(a.path)}</span>
                <span className="block truncate text-xs text-fg-subtle">
                  {a.triangles.toLocaleString("en")} triangles · {formatBytes(a.size)}
                </span>
              </span>
              {a.warnings.length > 0 && (
                <TriangleAlert
                  role="img"
                  aria-label={
                    a.warnings.length === 1 ? "1 warning" : `${a.warnings.length} warnings`
                  }
                  className={cn("size-4 shrink-0", tone(a.warnings))}
                />
              )}
            </button>
          );
        })}
        {data.more && (
          <p className="px-3 py-2 text-sm text-fg-subtle">
            There are more models than Oxide lists.
          </p>
        )}
      </nav>
      {asset ? (
        <section aria-label="Model" className="flex min-w-0 flex-1 flex-col">
          <AssetViewer session={session} shown={shown} wanted={wanted} onPicture={redraw} />
          <div className="flex max-h-[50%] shrink-0 flex-col gap-2.5 overflow-y-auto border-t border-line px-4 py-3">
            <div>
              <h2 className="break-all text-md font-medium text-fg">{asset.path}</h2>
              <p className="text-sm text-fg-muted">
                {[
                  asset.dimensions && `${metres(asset.dimensions)} (width × height × depth)`,
                  `${asset.triangles.toLocaleString("en")} triangles`,
                  formatBytes(asset.size),
                  asset.animations.length > 0 &&
                    `${asset.animations.length === 1 ? "Animation" : "Animations"}: ${asset.animations.join(", ")}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <p className="text-sm text-fg-subtle">
              The arrow shows the front in the game (+z, −Y in Blender). A character&apos;s face
              must point the same way, or it walks backwards: Turn around fixes that.
            </p>
            {asset.warnings.length > 0 && (
              <ul aria-label="Warnings" className="flex flex-col gap-1 text-sm text-fg">
                {asset.warnings.map((w) => (
                  <li key={w.kind} className="flex gap-1.5">
                    <TriangleAlert
                      aria-hidden
                      className={cn("mt-0.5 size-3.5 shrink-0", tone([w]))}
                    />
                    <span className="min-w-0">{w.text}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {actions}
              {(versions?.length ?? 0) > 0 && (
                <>
                  <button
                    type="button"
                    aria-pressed={old !== undefined}
                    className={cn(BUTTON, old && "bg-active")}
                    onClick={() =>
                      setCompared(
                        old ? null : { path: asset.path, hash: versions?.[0]?.hash ?? "" },
                      )
                    }
                  >
                    <Columns2 /> Compare
                  </button>
                  {old && (
                    <select
                      aria-label="Compare with"
                      value={old.hash}
                      onChange={(e) => setCompared({ path: asset.path, hash: e.target.value })}
                      className="h-8 min-w-0 max-w-64 rounded-lg border border-line bg-raised px-2 text-sm text-fg outline-none focus:border-accent"
                    >
                      {versions?.map((v) => (
                        <option key={v.hash} value={v.hash}>
                          {v.checkpoint} ({formatRelative(v.createdAt)})
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}
            </div>
            {old && (
              <p className="text-sm text-fg-subtle">
                To bring the old one back, restore its checkpoint (Checkpoints, above).
              </p>
            )}
          </div>
        </section>
      ) : (
        <div className="flex-1" />
      )}
    </div>
  );
}
