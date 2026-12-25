import type { Suggestion } from "./report";
import { findQuote, LONG_SENTENCE, sentencesOf } from "./text";

export interface Piece {
  text: string;
  /** The suggestion it belongs to. */
  suggestion: number | null;
  long: number | null;
}

/** The text cut where a marked passage or a long sentence starts or ends. */
export function piecesOf(text: string, suggestions: Suggestion[]): Piece[] {
  const spots = suggestions.flatMap((s, i) => {
    const at = findQuote(text, s.applied ? s.rewrite : s.quote);
    return at ? [{ ...at, i }] : [];
  });
  const long = sentencesOf(text).filter((s) => s.words >= LONG_SENTENCE);
  const cuts = [
    ...new Set([0, text.length, ...[...spots, ...long].flatMap((r) => [r.start, r.end])]),
  ].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((from, n) => {
    const to = cuts[n + 1] as number;
    const inside = (r: { start: number; end: number }) => r.start <= from && r.end >= to;
    return {
      text: text.slice(from, to),
      suggestion: spots.find(inside)?.i ?? null,
      long: long.find(inside)?.words ?? null,
    };
  });
}
