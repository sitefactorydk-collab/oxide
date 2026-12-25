import { Grid2x2, ImagePlus, Moon, PenTool, Plus, Sun, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ai } from "oxide";
import {
  Button,
  CodeView,
  CopyButton,
  EmptyState,
  Field,
  FileDrop,
  HistoryButton,
  IconButton,
  Notice,
  Options,
  SaveMenu,
  Segmented,
  Select,
  TextArea,
  TextInput,
  thumbnail,
  Toggle,
  ToolShell,
  useDraft,
  useHistory,
  useRun,
  type RunContext,
} from "oxide/ui";
import { SYSTEM, wishes, type Choices } from "./prompts";
import {
  checkSvg,
  dataUrl,
  fileNameOf,
  minify,
  sized,
  sizeOf,
  svgIn,
  toCss,
  toPng,
  toReact,
} from "./svg";

interface Version {
  svg: string;
  /** What was asked for. */
  request: string;
}

interface Drawing {
  /** The first description: names the files. */
  title: string;
  versions: Version[];
}

type Ground = "light" | "dark" | "check";

// The grounds a drawing is looked at on stay the same in Oxide's light and dark look.
const GROUND: Record<Ground, { background: string; ink: string }> = {
  light: { background: "#ffffff", ink: "#1e1d1b" },
  dark: { background: "#1b1a19", ink: "#f4f2ec" },
  check: {
    background: "repeating-conic-gradient(#dedcd6 0 25%, #f7f6f3 0 50%) 0 0 / 16px 16px",
    ink: "#1e1d1b",
  },
};

const PICTURES = ["image/png", "image/jpeg", "image/webp"];
const isSvgFile = (f: File) => f.type === "image/svg+xml" || f.name.toLowerCase().endsWith(".svg");

/** The drawing on a ground. An <img> runs nothing in it; animations still play. */
function Shown({
  svg,
  size,
  ground,
  label,
}: {
  svg: string;
  size: number;
  ground: Ground;
  label: string;
}) {
  const s = sizeOf(svg);
  const k = size / Math.max(s.width, s.height);
  const w = Math.max(1, Math.round(s.width * k));
  const h = Math.max(1, Math.round(s.height * k));
  return (
    <img
      src={dataUrl(sized(svg, w, h, GROUND[ground].ink))}
      alt={label}
      width={w}
      height={h}
      className="h-auto max-h-full max-w-full object-contain"
    />
  );
}

export default function App() {
  const [d, set] = useDraft({
    request: "",
    change: "",
    look: "line",
    stroke: "2",
    canvas: "icon",
    colors: "current",
    palette: "",
    animated: false,
    variations: "1",
    ground: "light" as Ground,
  } as Choices & { request: string; change: string; variations: string; ground: Ground });
  const run = useRun();
  const history = useHistory<Drawing>();
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [view, setView] = useState<"preview" | "code">("preview");
  const [picture, setPicture] = useState<{ file: File; thumb: string | null } | null>(null);
  /** The reference goes along with the next request, not with every one after it. */
  const [sendPicture, setSendPicture] = useState(false);
  /** Code being edited that isn't valid (yet). */
  const [typed, setTyped] = useState<{ code: string; error: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const now = useRef<{ drawing: Drawing | null; id: string | null }>({ drawing: null, id: null });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const strip = useRef<HTMLOListElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector(`[data-version="${at}"]`)
      ?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [at, drawing?.versions.length]);

  const show = (next: Drawing | null, version: number) => {
    now.current.drawing = next;
    setDrawing(next);
    setAt(version);
    setTyped(null);
  };
  const keep = async () => {
    const { drawing: x, id } = now.current;
    if (!x) return;
    if (id) history.update(id, x);
    else {
      now.current.id = await history.add({ title: x.title, data: x });
      setSaved(now.current.id);
    }
  };
  const push = async (v: Version, title: string) => {
    const old = now.current.drawing;
    const next = old
      ? { ...old, versions: [...old.versions, v] }
      : { title: title || "Drawing", versions: [v] };
    show(next, next.versions.length - 1);
    await keep();
  };

  const current = drawing?.versions[at];

  /** The answer's SVG, checked; a faulty one goes back to the model once. */
  const checked = async (answer: string, c: RunContext): Promise<string> => {
    const code = svgIn(answer);
    const first = code
      ? checkSvg(code)
      : ({ ok: false, error: "There is no SVG code in the answer." } as const);
    if (first.ok) return first.svg;
    c.step("Repairing the code");
    const r = await ai.text({
      system: SYSTEM,
      prompt: `This SVG has a mistake: ${first.error}\nWrite it again, correct and complete, with the same picture.\n\n${answer}`,
      signal: c.signal,
      onText: (_piece, all) => c.note(`${all.length.toLocaleString("en")} characters`),
    });
    const second = checkSvg(svgIn(r.text) ?? "");
    if (!second.ok) throw new Error(`The model's code didn't work. ${second.error}`);
    return second.svg;
  };

  const draw = () => {
    const request = d.request.trim();
    const count = Number(d.variations) || 1;
    const images = picture ? [picture.file] : undefined;
    void run.start(async (c) => {
      const earlier: string[] = [];
      for (let i = 0; i < count; i++) {
        c.step(count > 1 ? `Drawing ${i + 1} of ${count}` : "Drawing");
        const r = await ai.text({
          system: SYSTEM,
          prompt: [
            request
              ? `Draw: ${request}`
              : "Redraw the reference picture as a clean SVG, as close to it as you can.",
            images && request ? "The picture is a reference for it." : "",
            wishes(d),
            earlier.length
              ? `These were drawn already. Take a clearly different idea or composition:\n${earlier.join("\n")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
          images,
          signal: c.signal,
          onText: (_piece, all) => c.note(`${all.length.toLocaleString("en")} characters`),
        });
        if (r.truncated)
          throw new Error(
            "The drawing was cut off at the model's output limit. Ask for something simpler.",
          );
        const svg = await checked(r.text, c);
        earlier.push(svg.length < 4000 ? svg : `${svg.slice(0, 4000)}…`);
        await push(
          { svg, request: request || "From the reference" },
          request || picture?.file.name || "",
        );
        setSendPicture(false);
        setView("preview");
      }
    });
  };

  const refine = () => {
    if (!current) return;
    const request = d.change.trim();
    const from = current.svg;
    const images = picture && sendPicture ? [picture.file] : undefined;
    void run.start(async (c) => {
      c.step("Changing the drawing");
      const r = await ai.edit({
        path: "drawing.svg",
        content: from,
        request: `${request}\n\nChange only what this asks for; everything else stays exactly as it is.${
          d.animated && !/<animate|@keyframes/i.test(from) ? " It may be animated." : ""
        }${images ? " The picture is a reference." : ""}`,
        system: SYSTEM.replace(
          "- Answer with the SVG code alone: no Markdown, no explanations.\n",
          "",
        ),
        images,
        signal: c.signal,
        onStage: (stage) =>
          c.step(
            stage === "rewrite"
              ? "Drawing it again"
              : stage === "retry"
                ? "Trying the change once more"
                : "Changing the drawing",
          ),
      });
      if (!r.changed)
        throw new Error(
          "The model changed nothing. Say it another way, or name the part to change.",
        );
      const svg = await checked(r.content, c);
      await push({ svg, request }, request);
      setSendPicture(false);
      set({ change: "" });
      setView("preview");
    });
  };

  const takeFile = async (file: File) => {
    setProblem(null);
    if (!isSvgFile(file)) {
      setPicture({ file, thumb: await thumbnail(file, 96) });
      setSendPicture(true);
      return;
    }
    const code = checkSvg(await file.text());
    if (!code.ok) {
      setProblem(`${file.name}: ${code.error}`);
      return;
    }
    // Your own SVG is a version to go on from.
    await push({ svg: code.svg, request: file.name }, file.name.replace(/\.svg$/i, ""));
    setView("preview");
  };

  const editCode = (code: string) => {
    if (!current || !drawing) return;
    const r = checkSvg(code);
    if (!r.ok) {
      setTyped({ code, error: r.error });
      return;
    }
    const edited: Version = { svg: code, request: "Edited by hand" };
    // Typing goes on in one version; the one it started from stays.
    const versions =
      current.request === edited.request
        ? drawing.versions.map((v, i) => (i === at ? edited : v))
        : [...drawing.versions, edited];
    const next = { ...drawing, versions };
    const place = current.request === edited.request ? at : versions.length - 1;
    now.current.drawing = next;
    setDrawing(next);
    setAt(place);
    setTyped(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void keep(), 500);
  };

  const startOver = () => {
    run.clear();
    now.current.id = null;
    setSaved(null);
    show(null, 0);
    setPicture(null);
    setSendPicture(false);
    set({ request: "", change: "" });
  };

  // What is saved never has scripts in it, also when they were typed into the code.
  const clean = (() => {
    const r = current && checkSvg(current.svg);
    return r && r.ok ? r.svg : "";
  })();
  const name = fileNameOf(drawing?.title ?? "");
  const box = clean ? sizeOf(clean) : null;
  const summary = [
    { icon: "Icon", square: "Square", wide: "Wide", free: "" }[d.canvas],
    { line: "line", filled: "filled", duotone: "duotone", free: "" }[d.look],
    d.animated ? "animated" : "",
  ]
    .filter(Boolean)
    .join(", ");

  const options = (
    <Options title="Style" summary={summary} defaultOpen={!drawing}>
      <Field label="Canvas">
        <Select
          value={d.canvas}
          onChange={(e) => set({ canvas: e.target.value as Choices["canvas"] })}
          options={[
            { value: "icon", label: "Icon, 24 × 24" },
            { value: "square", label: "Square, 512 × 512" },
            { value: "wide", label: "Wide, 1200 × 630" },
            { value: "free", label: "Whatever fits" },
          ]}
        />
      </Field>
      <Field label="Look">
        <Select
          value={d.look}
          onChange={(e) => set({ look: e.target.value as Choices["look"] })}
          options={[
            { value: "line", label: "Line" },
            { value: "filled", label: "Filled" },
            { value: "duotone", label: "Duotone" },
            { value: "free", label: "As described" },
          ]}
        />
      </Field>
      {d.look === "line" && (
        <Field label="Line width">
          <Segmented
            fill
            label="Line width"
            value={d.stroke}
            onChange={(stroke) => set({ stroke })}
            options={["1", "1.5", "2", "2.5"].map((value) => ({ value, label: value }))}
          />
        </Field>
      )}
      <Field label="Colours">
        <Select
          value={d.colors}
          onChange={(e) => set({ colors: e.target.value as Choices["colors"] })}
          options={[
            { value: "current", label: "The page's text colour" },
            { value: "own", label: "These colours" },
            { value: "free", label: "As described" },
          ]}
        />
      </Field>
      {d.colors === "own" && (
        <Field label="Which colours">
          <TextInput
            placeholder="e.g. #0f766e, #f59e0b, white"
            value={d.palette}
            onChange={(e) => set({ palette: e.target.value })}
          />
        </Field>
      )}
      <Toggle label="Animated" checked={d.animated} onChange={(animated) => set({ animated })} />
      <Field label="Ideas at once">
        <Segmented
          fill
          label="Ideas at once"
          value={d.variations}
          onChange={(variations) => set({ variations })}
          options={["1", "2", "3", "4"].map((value) => ({ value, label: value }))}
        />
      </Field>
    </Options>
  );

  return (
    <ToolShell
      inputTitle={drawing ? "Change" : "Drawing"}
      inputActions={
        <div className="flex items-center">
          {drawing && (
            <Button kind="ghost" size="sm" disabled={run.busy} onClick={startOver}>
              <Plus /> New
            </Button>
          )}
          <HistoryButton
            history={history}
            current={saved}
            disabled={run.busy}
            onOpen={(data, id) => {
              run.clear();
              now.current.id = id;
              setSaved(id);
              show(data, data.versions.length - 1);
              setPicture(null);
              setView("preview");
            }}
          />
        </div>
      }
      needsVision={Boolean(picture)}
      run={run}
      runLabel={
        drawing ? "Change it" : Number(d.variations) > 1 ? `Draw ${d.variations} ideas` : "Draw"
      }
      canRun={drawing ? d.change.trim() !== "" : d.request.trim() !== "" || picture !== null}
      onRun={drawing ? refine : draw}
      input={
        <>
          {drawing ? (
            <Field
              label="What should change?"
              hint={
                drawing.versions.length > 1
                  ? `This goes on from version ${at + 1}. Every version is kept.`
                  : "The rest stays as it is, and every version is kept."
              }
            >
              <TextArea
                rows={4}
                placeholder="e.g. make the flame bigger and tilt the rocket to the right"
                value={d.change}
                onChange={(e) => set({ change: e.target.value })}
              />
            </Field>
          ) : (
            <Field label="What should it show?">
              <TextArea
                rows={4}
                placeholder="e.g. a rocket with a flame, taking off"
                value={d.request}
                onChange={(e) => set({ request: e.target.value })}
              />
            </Field>
          )}
          {picture ? (
            <div className="flex flex-col gap-2.5 rounded-[8px] border border-line bg-raised p-2">
              <div className="flex items-center gap-3">
                {picture.thumb && (
                  <img
                    src={picture.thumb}
                    alt=""
                    className="size-12 shrink-0 rounded-[6px] border border-line object-cover"
                  />
                )}
                <span className="min-w-0 flex-1 truncate text-[13px]">{picture.file.name}</span>
                <IconButton
                  label="Remove the reference"
                  disabled={run.busy}
                  onClick={() => setPicture(null)}
                >
                  <X />
                </IconButton>
              </div>
              {drawing && (
                <Toggle
                  label="Send it with this change"
                  checked={sendPicture}
                  onChange={setSendPicture}
                />
              )}
            </div>
          ) : (
            <FileDrop
              compact
              icon={<ImagePlus />}
              label="Add a reference"
              hint="Paste, drop or choose a picture, or your own SVG"
              accept={[...PICTURES, "image/svg+xml", ".svg"]}
              disabled={run.busy}
              onFiles={([file]) => file && void takeFile(file)}
            />
          )}
          {problem && (
            <Notice kind="error" onClose={() => setProblem(null)}>
              {problem}
            </Notice>
          )}
          {!drawing && options}
        </>
      }
      resultTabs={
        current && (
          <Segmented
            label="View"
            value={view}
            onChange={(v) => {
              setView(v);
              setTyped(null);
            }}
            options={[
              { value: "preview", label: "Preview" },
              { value: "code", label: "Code" },
            ]}
          />
        )
      }
      resultActions={
        current && (
          <>
            {view === "preview" && (
              <Segmented
                iconsOnly
                label="Background"
                value={d.ground}
                onChange={(ground) => set({ ground })}
                options={[
                  { value: "light", label: "Light", icon: <Sun /> },
                  { value: "dark", label: "Dark", icon: <Moon /> },
                  { value: "check", label: "Checkerboard", icon: <Grid2x2 /> },
                ]}
              />
            )}
            <SaveMenu
              disabled={!clean}
              onError={setProblem}
              options={[
                {
                  label: "SVG",
                  name: `${name}.svg`,
                  mediaType: "image/svg+xml",
                  data: () => clean,
                },
                {
                  label: "SVG, minified",
                  name: `${name}.min.svg`,
                  mediaType: "image/svg+xml",
                  data: () => minify(clean),
                },
                ...[64, 256, 512, 1024].map((side) => ({
                  label: `PNG, ${side} px`,
                  name: `${name}-${side}.png`,
                  mediaType: "image/png",
                  data: () => toPng(clean, side, GROUND[d.ground].ink),
                })),
                {
                  label: "React component",
                  name: `${name}.tsx`,
                  mediaType: "text/plain",
                  data: () => toReact(clean, name),
                },
                {
                  label: "CSS background",
                  name: `${name}.css`,
                  mediaType: "text/css",
                  data: () => toCss(clean),
                },
              ]}
            />
            <CopyButton label="Copy SVG" text={clean} disabled={!clean} />
          </>
        )
      }
      fill={Boolean(current)}
    >
      {!drawing || !current ? (
        <EmptyState icon={<PenTool />} title="Icons and graphics from a description">
          Say what it should show. Then change it step by step: every version is kept, and you can
          always go back.
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {view === "preview" ? (
            <div
              className="flex min-h-0 flex-1 flex-col"
              style={{ background: GROUND[d.ground].background }}
            >
              <div className="flex min-h-40 flex-1 items-center justify-center overflow-hidden p-6">
                <Shown svg={current.svg} size={360} ground={d.ground} label={drawing.title} />
              </div>
              <ul
                aria-label="In small sizes"
                className="flex shrink-0 items-end justify-center gap-7 px-4 pb-4"
                style={{ color: GROUND[d.ground].ink }}
              >
                {[16, 24, 32, 64].map((px) => (
                  <li key={px} className="flex flex-col items-center gap-1.5 text-[12px]">
                    <Shown svg={current.svg} size={px} ground={d.ground} label={`${px} pixels`} />
                    {px}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              {typed && (
                <div className="shrink-0 px-4 py-2.5">
                  <Notice kind="warning">
                    {typed.error} The preview shows the last version that works.
                  </Notice>
                </div>
              )}
              <CodeView
                name="drawing.svg"
                value={typed?.code ?? current.svg}
                onChange={run.busy ? undefined : editCode}
              />
            </>
          )}
          <div className="shrink-0 border-t border-line bg-app px-4 py-2.5">
            <ol ref={strip} aria-label="Versions" className="flex gap-2 overflow-x-auto p-0.5">
              {drawing.versions.map((v, i) => (
                <li key={i} data-version={i} className="shrink-0">
                  <button
                    type="button"
                    aria-label={`Version ${i + 1}: ${v.request}`}
                    aria-current={i === at || undefined}
                    title={v.request}
                    disabled={run.busy}
                    onClick={() => {
                      setAt(i);
                      setTyped(null);
                    }}
                    className={`relative flex size-14 items-center justify-center overflow-hidden rounded-[8px] border p-2 outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                      i === at ? "border-accent ring-1 ring-accent" : "border-line"
                    }`}
                    style={{ background: GROUND[d.ground].background }}
                  >
                    <Shown svg={v.svg} size={36} ground={d.ground} label="" />
                    <span
                      className="absolute right-1 bottom-0.5 text-[10px] leading-none"
                      style={{ color: GROUND[d.ground].ink }}
                    >
                      {i + 1}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="mt-1.5 truncate text-[12px] text-fg-muted" title={current.request}>
              Version {at + 1}: {current.request}
              {box && ` · ${box.width} × ${box.height}`}
              {clean && ` · ${(clean.length / 1024).toFixed(1)} KB`}
            </p>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
