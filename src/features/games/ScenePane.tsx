import {
  Box,
  ChevronRight,
  Crosshair,
  EyeOff,
  Layers,
  MessageSquareText,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Game, GameScene } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import type { SceneObject } from "@/gameframe/protocol";
import { cn } from "@/lib/cn";
import { useGameScenes } from "./queries";
import { markedLine, metres, number, reference, treeRows, type TreeRow } from "./sceneTree";
import { TransformFields } from "./TransformFields";
import type { SceneView } from "./useSceneView";

/** Beside the running game: what is in its scene, and the object selected there. */
export function ScenePane({
  game,
  view,
  onChanged,
  onAsk,
  onFix,
}: {
  game: Game;
  view: SceneView;
  /** A scene file was changed here: the game loads again. */
  onChanged: () => void;
  /** Puts a reference to an object into the message box. */
  onAsk: (text: string) => void;
  /** Sends a request to the chat. */
  onFix: (message: string) => void;
}) {
  const { nodes, problem, selected, picking } = view;
  const [search, setSearch] = useState("");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const { data: scenes } = useGameScenes(game.id);
  const marked = useMemo(() => markedLine(nodes ?? [], selected), [nodes, selected]);
  /** Opened for the object selected last; the user may close it again. */
  const [reveal, setReveal] = useState<number | null>(null);
  useEffect(() => setReveal(marked), [marked]);
  const rows = useMemo(
    () => treeRows(nodes ?? [], toggled, reveal, search),
    [nodes, toggled, reveal, search],
  );
  const toggle = (row: TreeRow) => {
    setReveal(null);
    // What `reveal` held open stays open, so closing one line closes only that.
    const open = Object.fromEntries(rows.filter((r) => r.parent).map((r) => [r.key, r.open]));
    setToggled((t) => ({ ...t, ...open, [row.key]: !row.open }));
  };

  return (
    <aside
      aria-label="Scene"
      className="flex w-80 max-w-[50%] shrink-0 flex-col border-l border-line bg-app"
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
        <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line bg-raised px-2 focus-within:border-accent">
          <Search aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
          <input
            type="search"
            aria-label="Search the scene"
            placeholder="Search the scene"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-0 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none"
          />
        </label>
        <button
          type="button"
          aria-pressed={picking}
          title="Click something in the game to select it"
          onClick={() => view.setPicking(!picking)}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm [&_svg]:size-4",
            picking ? "bg-accent text-app" : "text-fg-muted hover:bg-hover hover:text-fg",
          )}
        >
          <Crosshair /> Pick
        </button>
      </div>
      <SceneProblems scenes={scenes ?? []} onFix={onFix} />
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {problem ? (
          <p className="p-4 text-sm text-fg-muted">{problem}</p>
        ) : nodes === null ? (
          <p className="p-4 text-sm text-fg-subtle">Waiting for the game…</p>
        ) : rows.length === 0 ? (
          <p className="p-4 text-sm text-fg-muted">Nothing in the scene is called that.</p>
        ) : (
          <ul aria-label="Objects in the scene">
            {rows.map((row) => (
              <Line
                key={row.key}
                row={row}
                selected={!row.node.group && row.node.id === marked}
                onToggle={() => toggle(row)}
                onSelect={() => (row.node.group ? toggle(row) : view.select(row.node.id))}
              />
            ))}
          </ul>
        )}
      </div>
      {selected && (
        <Details
          game={game}
          object={selected}
          scenes={scenes ?? []}
          view={view}
          onChanged={onChanged}
          onAsk={onAsk}
        />
      )}
    </aside>
  );
}

function Line({
  row,
  selected,
  onToggle,
  onSelect,
}: {
  row: TreeRow;
  selected: boolean;
  onToggle: () => void;
  onSelect: () => void;
}) {
  const { node, depth, parent, open } = row;
  const line = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) line.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const what = node.entity ? "In a scene file" : node.file;
  return (
    <li
      ref={line}
      aria-current={selected ? "true" : undefined}
      style={{ paddingLeft: 4 + Math.min(depth, 12) * 14 }}
      className={cn("flex h-7 items-center pr-2", selected ? "bg-active" : "hover:bg-hover")}
    >
      {parent ? (
        <button
          type="button"
          aria-label={`${open ? "Close" : "Open"} ${node.name}`}
          aria-expanded={open}
          onClick={onToggle}
          className="flex size-5 shrink-0 items-center justify-center text-fg-subtle hover:text-fg"
        >
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </button>
      ) : (
        <span className="w-5 shrink-0" />
      )}
      <button
        type="button"
        onClick={onSelect}
        title={what}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm",
          node.visible ? "text-fg" : "text-fg-subtle",
        )}
      >
        {node.group ? (
          <Layers aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
        ) : (
          (node.entity || node.file) && (
            <Box
              aria-hidden
              className={cn("size-3.5 shrink-0", node.entity ? "text-accent" : "text-fg-subtle")}
            />
          )
        )}
        <span className="truncate">{node.name}</span>
        {node.group && <span className="shrink-0 text-fg-subtle">×{node.group}</span>}
        {!node.visible && <EyeOff aria-label="Hidden" className="size-3 shrink-0" />}
        <span className="flex-1" />
        <span className="shrink-0 text-xs text-fg-subtle">
          {node.hidden ? `+${node.hidden}` : node.name === node.type ? "" : node.type}
        </span>
      </button>
    </li>
  );
}

/** What Oxide's check found in the scene files. */
function SceneProblems({
  scenes,
  onFix,
}: {
  scenes: GameScene[];
  onFix: (message: string) => void;
}) {
  const bad = scenes.filter((s) => s.problems.length > 0);
  if (bad.length === 0) return null;
  const list = bad.flatMap((s) => s.problems.map((p) => `${s.path}: ${p}`));
  return (
    <div role="alert" className="shrink-0 border-b border-line bg-sunken px-3 py-2 text-sm">
      <ul className="flex max-h-28 flex-col gap-1 overflow-y-auto text-fg">
        {list.slice(0, 20).map((p, i) => (
          <li key={i} className="flex gap-1.5">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-danger" />
            <span className="min-w-0 break-words">{p}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="mt-1.5 text-accent hover:underline"
        onClick={() =>
          onFix(
            `Oxide found problems in the game's scene files. Fix them:\n\n${list
              .slice(0, 40)
              .map((p) => `- ${p}`)
              .join("\n")}`,
          )
        }
      >
        Fix with AI
      </button>
    </div>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-1.5 text-sm">
      <dt className="w-16 shrink-0 text-fg-muted">{name}</dt>
      <dd className="min-w-0 flex-1 break-words text-fg">{children}</dd>
    </div>
  );
}

function Details({
  game,
  object: o,
  scenes,
  view,
  onChanged,
  onAsk,
}: {
  game: Game;
  object: SceneObject;
  scenes: GameScene[];
  view: SceneView;
  onChanged: () => void;
  onAsk: (text: string) => void;
}) {
  const scene = scenes.find((s) => s.path === o.entity?.scene);
  const entity = scene?.entities.find((e) => e.id === o.entity?.id);
  const whole = o.holder === undefined;
  return (
    <section
      aria-label="Selected object"
      className="flex max-h-[60%] shrink-0 flex-col gap-2.5 overflow-y-auto border-t border-line px-3 py-2.5"
    >
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-md font-medium text-fg">{o.name}</h2>
          <p className="flex flex-wrap items-center text-xs text-fg-subtle">
            {o.path.map((p) => (
              <span key={p.id} className="flex min-w-0 items-center">
                <button
                  type="button"
                  className="max-w-32 truncate hover:text-fg hover:underline"
                  onClick={() => view.select(p.id)}
                >
                  {p.name}
                </button>
                <ChevronRight aria-hidden className="size-3" />
              </span>
            ))}
            {o.type}
          </p>
        </div>
        <IconButton size="sm" label="Clear the selection" onClick={view.clear}>
          <X className="size-4" />
        </IconButton>
      </div>
      {entity && scene && whole ? (
        <TransformFields
          key={`${scene.path}:${entity.id}`}
          gameId={game.id}
          scene={scene.path}
          entity={entity}
          onChanged={onChanged}
        />
      ) : (
        <dl className="flex flex-col gap-1">
          <Fact name="Position">{o.position.map(number).join(", ")}</Fact>
          <Fact name="Rotation">{o.rotation.map((n) => `${number(n)}°`).join(", ")}</Fact>
          <Fact name="Scale">{o.scale.map(number).join(", ")}</Fact>
        </dl>
      )}
      <dl className="flex flex-col gap-1">
        {entity &&
          whole &&
          o.position.some((n, i) => number(n) !== number(entity.position[i] ?? 0)) && (
            <Fact name="Now at">{o.position.map(number).join(", ")}</Fact>
          )}
        <Fact name="Size">{o.size ? metres(o.size) : "Nothing to see"}</Fact>
        {o.triangles > 0 && <Fact name="Triangles">{o.triangles.toLocaleString("en")}</Fact>}
        {o.file && <Fact name="Model">{o.file}</Fact>}
        {o.materials.length > 0 && (
          <Fact name="Materials">
            <span className="flex flex-wrap gap-x-2.5 gap-y-1">
              {o.materials.map((m, i) => (
                <span key={i} className="inline-flex items-center gap-1">
                  {m.color && (
                    <span
                      aria-hidden
                      className="size-3 rounded-xs border border-line-strong"
                      style={{ background: m.color }}
                    />
                  )}
                  {m.name || m.color || m.type}
                </span>
              ))}
            </span>
          </Fact>
        )}
      </dl>
      {!whole && o.holder !== undefined ? (
        <p className="text-sm text-fg-muted">
          Part of{" "}
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => o.holder !== undefined && view.select(o.holder)}
          >
            {o.entity?.id}
          </button>
          , which has a place in {o.entity?.scene}.
        </p>
      ) : (
        !entity && (
          <p className="text-sm text-fg-muted">
            {o.entity
              ? `${o.entity.scene} has no “${o.entity.id}” any more.`
              : "The game's code makes this. Ask the AI to change it."}
          </p>
        )
      )}
      <button
        type="button"
        onClick={() => onAsk(reference(o))}
        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line text-sm text-fg hover:bg-hover"
      >
        <MessageSquareText className="size-4" /> Ask about this
      </button>
    </section>
  );
}
