export interface Style {
  id: string;
  name: string;
  /** The instruction the model gets. */
  description: string;
  /** The text is handled in one go (a summary), not passage by passage. */
  whole?: boolean;
}

export const DEFAULT_STYLES: Style[] = [
  {
    id: "standard",
    name: "Professional",
    description: "Accurate and natural, in the tone of the original.",
  },
  {
    id: "casual",
    name: "Casual",
    description: "Relaxed everyday language, with idioms where they fit.",
  },
  {
    id: "web",
    name: "Website",
    description:
      "Friendly and direct, as on a good website. Address the reader the way websites in that language do.",
  },
  {
    id: "technical",
    name: "Technical",
    description:
      "Precise technical language. Names of functions, variables, files and products stay as they are.",
  },
  {
    id: "summarized",
    name: "Summary",
    description: "Don't translate word for word: write a short summary of the content.",
    whole: true,
  },
];

/** Styles saved by an earlier version have no `whole`; its summary style needs it. */
export function readStyles(saved: unknown): Style[] {
  const list = (Array.isArray(saved) ? (saved as Style[]) : []).filter(
    (s) => s && typeof s.id === "string" && typeof s.name === "string",
  );
  return list.length
    ? list.map((s) => ({
        id: s.id,
        name: s.name,
        description: String(s.description ?? ""),
        whole: s.whole ?? s.id === "summarized",
      }))
    : DEFAULT_STYLES;
}
