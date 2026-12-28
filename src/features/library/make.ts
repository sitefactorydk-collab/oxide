import {
  AppWindow,
  ChartColumn,
  Code,
  FileText,
  Gamepad2,
  Image as ImageIcon,
  LayoutGrid,
  Palette,
  Presentation,
  Table2,
  Workflow,
  type LucideIcon,
} from "lucide-react";

/** The tile's colours (`--ox-tile-*` in tokens.css). */
export type TileColour = "blue" | "orange" | "green" | "violet" | "red" | "pink" | "grey";

export const TILE_CLASS: Record<TileColour, string> = {
  blue: "bg-tile-blue text-tile-blue-fg",
  orange: "bg-tile-orange text-tile-orange-fg",
  green: "bg-tile-green text-tile-green-fg",
  violet: "bg-tile-violet text-tile-violet-fg",
  red: "bg-tile-red text-tile-red-fg",
  pink: "bg-tile-pink text-tile-pink-fg",
  grey: "bg-tile-grey text-tile-grey-fg",
};

export interface Makeable {
  id: string;
  label: string;
  icon: LucideIcon;
  /** The start of the message a new chat opens with; the user finishes it. */
  prompt: string;
}

// Prompts stay English: they're the start of a message to a model, not interface text. Each one
// names the kind of artifact, and what the frame can run (React, its icons and Tailwind).
export const TILES: Array<Makeable & { colour: TileColour }> = [
  {
    id: "document",
    label: "Document",
    icon: FileText,
    colour: "blue",
    prompt: "Write a document as a Markdown artifact about ",
  },
  {
    id: "slides",
    label: "Slides",
    icon: Presentation,
    colour: "orange",
    prompt:
      "Make a slide deck as one HTML artifact, one slide at a time, with buttons and the arrow keys to move between them, about ",
  },
  {
    id: "table",
    label: "Table",
    icon: Table2,
    colour: "green",
    prompt:
      "Make a table as a React artifact, with cells I can edit, rows I can add and sort, and totals, for ",
  },
  {
    id: "design",
    label: "Design",
    icon: Palette,
    colour: "violet",
    prompt: "Design a page as an HTML artifact for ",
  },
  {
    id: "data",
    label: "Data",
    icon: ChartColumn,
    colour: "red",
    prompt:
      "Make a dashboard as a React artifact, with key numbers and charts drawn in SVG, from this data: ",
  },
  {
    id: "diagram",
    label: "Diagram",
    icon: Workflow,
    colour: "pink",
    prompt: "Draw a diagram as a Mermaid artifact that shows ",
  },
  {
    id: "app",
    label: "Your own app",
    icon: AppWindow,
    colour: "grey",
    prompt: "Build a small app as a React artifact that ",
  },
];

/** Behind the "+" tile. */
export const MORE_ARTIFACTS: Makeable[] = [
  {
    id: "image",
    label: "Drawing (SVG)",
    icon: ImageIcon,
    prompt: "Draw a picture as an SVG artifact of ",
  },
  { id: "code", label: "Code file", icon: Code, prompt: "Write code as an artifact that " },
];

/** Things with a page of their own in Creative Studio. */
export const STUDIO_LINKS: Array<{ label: string; icon: LucideIcon; to: string }> = [
  { label: "Game", icon: Gamepad2, to: "/studio/games" },
  { label: "Utility app", icon: LayoutGrid, to: "/studio/apps" },
];

export const ATTENTION_PROMPT =
  "Look through the tools connected to this chat and tell me what needs my attention today: messages waiting for an answer, deadlines, and things that changed. Only read, don't change anything. Start with the most urgent.";

export const SUGGEST_TASKS_PROMPT =
  "Suggest five tasks that would be useful to run for me on a schedule. First look at which tools and connectors you have here, and ask me up to three questions if you need to. For each task give a name, when it should run, and the prompt to paste under Your library → Scheduled → New task.";
