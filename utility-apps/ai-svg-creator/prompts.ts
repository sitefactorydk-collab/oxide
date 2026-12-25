export type Look = "free" | "line" | "filled" | "duotone";

export interface Choices {
  look: Look;
  /** Stroke width of line icons, in units of a 24 grid. */
  stroke: string;
  /** The canvas: `icon` 24 × 24, `square` 512 × 512, `wide` 1200 × 630, `free`. */
  canvas: "icon" | "square" | "wide" | "free";
  colors: "current" | "own" | "free";
  /** Colours as the user wrote them. */
  palette: string;
  animated: boolean;
}

export const SYSTEM = `You are an expert SVG illustrator. You draw clean, balanced, well-proportioned graphics as SVG code.
- Answer with the SVG code alone: no Markdown, no explanations.
- Always give the <svg> element xmlns and a viewBox, and no fixed width or height.
- Plan the shapes on the grid first: centred, nothing cut off at the edges, the same margins all round, recognizable when small.
- Few, exact shapes. Whole or half coordinates where possible. Group and name parts with id when that helps later changes.
- Start with a <title> that says what it shows.
- No scripts, no <foreignObject>, no pictures or fonts from the web.`;

/** The choices as instructions. */
export function wishes(c: Choices): string {
  const canvas = {
    icon: 'An icon on a 24 × 24 grid: viewBox="0 0 24 24", drawn within 2 to 22.',
    square: 'viewBox="0 0 512 512".',
    wide: 'A wide graphic: viewBox="0 0 1200 630".',
    free: "",
  }[c.canvas];
  const scale = c.canvas === "icon" ? "" : " (as on a 24 grid; scale it to this viewBox)";
  const look = {
    free: "",
    line: `Line style: fill="none", every stroke ${c.stroke} wide${scale}, stroke-linecap="round" and stroke-linejoin="round".`,
    filled: "Filled style: solid shapes without outlines; use gaps for the details.",
    duotone: "Duotone: one colour, some parts solid and some at 30 % opacity.",
  }[c.look];
  const colors =
    c.colors === "current"
      ? "Use only currentColor for fills and strokes, so the page decides the colour."
      : c.colors === "own" && c.palette.trim()
        ? `Use only these colours: ${c.palette.trim()}.`
        : "";
  const motion = c.animated
    ? "Animated: smooth, calm motion that repeats without a jump, with CSS in a <style> inside the SVG or with SMIL. Set transform-box: fill-box and transform-origin where parts turn or grow. Stop it under prefers-reduced-motion."
    : "No animation.";
  return [canvas, look, colors, motion].filter(Boolean).join("\n");
}
