import { ChevronDown, ChevronUp, X } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cachedTokens, highlight, type Tokens } from "@/components/markdown/highlight";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import { findAll, indentOf, isHeavy, languageOf } from "./editorText";

/** Line height of the editor in px (the textarea and the highlighted copy must match). */
const LINE = 20;
const PAD = 12;
const HIGHLIGHT_DELAY_MS = 150;

/** Tokens for `code`; while typing, the last ones (lines that changed show plain). */
function useTokens(lang: string, code: string): Tokens | null {
  const cached = cachedTokens(lang, code);
  const [last, setLast] = useState<Tokens | null>(null);
  useEffect(() => {
    if (cached) return;
    let alive = true;
    const t = setTimeout(() => {
      void highlight(lang, code).then((tokens) => {
        if (alive && tokens) setLast(tokens);
      });
    }, HIGHLIGHT_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [lang, code, cached]);
  return cached ?? last;
}

function tokenStyle(color: string | undefined, fontStyle: number | undefined): CSSProperties {
  const s: CSSProperties = {};
  if (color) s.color = color;
  // Italic keeps the monospace advance; bold may not, so it isn't used here.
  if (fontStyle && fontStyle & 1) s.fontStyle = "italic";
  return s;
}

const layer =
  "pointer-events-none absolute left-0 top-0 m-0 whitespace-pre font-mono text-[13px] leading-[20px]";

/**
 * A code editor: a textarea over a syntax-highlighted copy of its text, with line numbers,
 * Tab indenting (Esc first: Tab then leaves the editor), Ctrl+S to save and Ctrl+F to find.
 */
export function CodeEditor({
  path,
  value: given,
  onChange,
  onSave,
  readOnly = false,
}: {
  path: string;
  value: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  // A textarea has plain line ends whatever it is given; the coloured copy must match it.
  const value = useMemo(() => given.replace(/\r\n?/g, "\n"), [given]);
  const findInput = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  /** After Esc, Tab moves on to the next control instead of indenting. */
  const leaving = useRef(false);
  const hint = useId();
  const heavy = useMemo(() => isHeavy(value), [value]);
  const tokens = useTokens(heavy ? "text" : languageOf(path), value);
  const indent = useMemo(() => indentOf(path, value), [path, value]);
  const tabSize = indent === "\t" ? 4 : indent.length;
  const textLines = useMemo(() => value.split("\n"), [value]);
  const lines = textLines.length;
  const matches = useMemo(() => (finding ? findAll(value, query) : []), [finding, value, query]);
  const at = matches.length ? Math.min(current, matches.length - 1) : -1;

  useEffect(() => {
    if (finding) findInput.current?.select();
  }, [finding]);

  // Scroll the current match into view.
  useEffect(() => {
    const el = area.current;
    const start = matches[at];
    if (!el || start === undefined) return;
    const line = value.slice(0, start).split("\n").length - 1;
    const y = PAD + line * LINE;
    if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - LINE * 2) {
      el.scrollTop = Math.max(0, y - el.clientHeight / 3);
    }
  }, [at, matches, value]);

  const step = (d: number) => {
    if (matches.length === 0) return;
    setCurrent((c) => (Math.min(c, matches.length - 1) + d + matches.length) % matches.length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onSave?.();
      return;
    }
    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      const el = e.currentTarget;
      const selected = el.value.slice(el.selectionStart, el.selectionEnd);
      if (selected && !selected.includes("\n")) setQuery(selected);
      setFinding(true);
      findInput.current?.select();
      return;
    }
    if (e.key === "Escape") {
      if (finding) setFinding(false);
      else leaving.current = true;
      return;
    }
    if (e.key !== "Tab") {
      if (e.key !== "Shift") leaving.current = false;
      return;
    }
    if (!leaving.current && !readOnly && !mod && !e.altKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: s, selectionEnd: end } = el;
      if (e.shiftKey || el.value.slice(s, end).includes("\n")) {
        // Whole lines: the current one, or all that are selected.
        const from = el.value.lastIndexOf("\n", s - 1) + 1;
        const lines = el.value.slice(from, end).split("\n");
        const moved = lines.map((line) => {
          if (!e.shiftKey) return line ? indent + line : line;
          if (line.startsWith("\t")) return line.slice(1);
          return line.slice(Math.min(indent.length, /^ */.exec(line)?.[0].length ?? 0));
        });
        const text = moved.join("\n");
        if (text === lines.join("\n")) return;
        onChange(el.value.slice(0, from) + text + el.value.slice(end));
        const first = (moved[0]?.length ?? 0) - (lines[0]?.length ?? 0);
        const last = end + text.length - (end - from);
        requestAnimationFrame(() => el.setSelectionRange(Math.max(from, s + first), last));
        return;
      }
      onChange(`${el.value.slice(0, s)}${indent}${el.value.slice(end)}`);
      const at = s + indent.length;
      requestAnimationFrame(() => el.setSelectionRange(at, at));
    }
  };

  const shift: CSSProperties = {
    transform: `translate(${-scroll.left}px, ${-scroll.top}px)`,
    padding: PAD,
    tabSize,
  };

  // Drawn again only when the text or its colours change, not while scrolling.
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join("\n"), [lines]);
  const body = useMemo(
    () =>
      heavy
        ? value
        : textLines.map((text, i) => {
            const line = tokens?.[i];
            const colored = line && line.map((t) => t.content).join("") === text;
            return (
              <span key={i}>
                {colored
                  ? line.map((t, j) => (
                      <span key={j} style={tokenStyle(t.color, t.fontStyle)}>
                        {t.content}
                      </span>
                    ))
                  : text}
                {i < textLines.length - 1 ? "\n" : null}
              </span>
            );
          }),
    [heavy, value, textLines, tokens],
  );

  // The match layer: transparent text with the matches marked.
  const marks = useMemo(() => {
    if (matches.length === 0) return null;
    const parts: ReactNode[] = [];
    let last = 0;
    matches.forEach((start, i) => {
      parts.push(value.slice(last, start));
      parts.push(
        <mark
          key={start}
          className={cn("rounded-sm text-transparent", i === at ? "bg-accent/50" : "bg-accent/20")}
        >
          {value.slice(start, start + query.length)}
        </mark>,
      );
      last = start + query.length;
    });
    parts.push(value.slice(last));
    return parts;
  }, [matches, at, value, query]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {finding && (
        <div
          role="search"
          aria-label="Find in file"
          className="absolute right-4 top-2 z-10 flex items-center gap-1 rounded-lg border border-line bg-raised p-1 shadow-md"
        >
          <input
            ref={findInput}
            value={query}
            aria-label="Find"
            placeholder="Find"
            onChange={(e) => {
              setQuery(e.target.value);
              setCurrent(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                setFinding(false);
                area.current?.focus();
              }
            }}
            className="h-7 w-44 rounded-md bg-transparent px-2 text-sm text-fg outline-none"
          />
          <span className="w-16 text-center text-xs text-fg-subtle" aria-live="polite">
            {query ? (matches.length ? `${at + 1} of ${matches.length}` : "No results") : ""}
          </span>
          <IconButton size="sm" label="Previous match" tooltip={false} onClick={() => step(-1)}>
            <ChevronUp className="size-4" />
          </IconButton>
          <IconButton size="sm" label="Next match" tooltip={false} onClick={() => step(1)}>
            <ChevronDown className="size-4" />
          </IconButton>
          <IconButton
            size="sm"
            label="Close find"
            tooltip={false}
            onClick={() => {
              setFinding(false);
              area.current?.focus();
            }}
          >
            <X className="size-4" />
          </IconButton>
        </div>
      )}
      <div className="flex min-h-0 flex-1 overflow-hidden bg-sunken">
        <div
          aria-hidden
          className="relative w-12 shrink-0 overflow-hidden border-r border-line text-right font-mono text-[12px] leading-[20px] text-fg-subtle select-none"
        >
          <div
            className="whitespace-pre"
            style={{ transform: `translateY(${-scroll.top}px)`, padding: `${PAD}px 8px` }}
          >
            {numbers}
          </div>
        </div>
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <pre aria-hidden className={cn(layer, "text-fg")} style={shift}>
            {body}
            {"\n"}
          </pre>
          {marks && (
            <pre aria-hidden className={cn(layer, "text-transparent")} style={shift}>
              {marks}
            </pre>
          )}
          <textarea
            ref={area}
            aria-label={path}
            aria-describedby={readOnly ? undefined : hint}
            value={value}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => {
              leaving.current = false;
            }}
            onScroll={(e) =>
              setScroll({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })
            }
            className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent font-mono text-[13px] leading-[20px] text-transparent caret-fg outline-none selection:bg-accent/25"
            style={{ padding: PAD, tabSize }}
          />
          <span id={hint} hidden>
            Tab indents. Press Esc, then Tab, to leave the editor.
          </span>
        </div>
      </div>
    </div>
  );
}
