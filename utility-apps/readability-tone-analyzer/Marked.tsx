import { useMemo } from "react";
import type { Suggestion } from "./report";
import { piecesOf } from "./pieces";

/** The text with the suggestions' passages and the long sentences marked. */
export function Marked({
  text,
  suggestions,
  selected,
  onSelect,
}: {
  text: string;
  suggestions: Suggestion[];
  selected: number | null;
  onSelect: (i: number) => void;
}) {
  const pieces = useMemo(() => piecesOf(text, suggestions), [text, suggestions]);
  return (
    <div
      data-marked
      className="font-[inherit] text-[14px] leading-[1.75] break-words whitespace-pre-wrap text-fg select-text"
    >
      {pieces.map((p, i) => {
        const line = p.long
          ? "underline decoration-dotted decoration-from-font underline-offset-4 decoration-fg-subtle"
          : "";
        const s = p.suggestion === null ? undefined : suggestions[p.suggestion];
        if (!s || p.suggestion === null) {
          return p.long ? (
            <span key={i} className={line} title={`Long sentence: ${p.long} words`}>
              {p.text}
            </span>
          ) : (
            p.text
          );
        }
        const n = p.suggestion;
        return (
          <mark
            key={i}
            data-spot={n}
            role="button"
            tabIndex={0}
            title={s.applied ? "Applied" : s.problem}
            onClick={() => onSelect(n)}
            onKeyDown={(e) => e.key === "Enter" && !e.ctrlKey && onSelect(n)}
            className={`cursor-pointer rounded-[3px] text-fg outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${line} ${
              s.applied ? "bg-active" : "bg-accent-soft"
            } ${selected === n ? "ring-1 ring-accent" : ""}`}
          >
            {p.text}
          </mark>
        );
      })}
    </div>
  );
}
