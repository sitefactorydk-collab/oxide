// Clicks that say where they land (Phase 47).
//
// In the Emberfall chats about 30 clicks meant for floor points landed on the HUD's orbs once the
// camera followed the hero, and a click meant for a skeleton drank a potion; the timeline said
// only "click at 1386,565". Before every mouse step the extension now finds the element at the
// point (the topmost one that takes pointer events, as a real click would) and the timeline
// names it: "on #orb-frame (inside #life-orb)", or "on div.orb-frame in #bottom-bar" for an
// element without an id. With `on` (a step's) or `click_on` (the call's) the step is skipped
// when the element isn't that one or inside it, so the model can pick another point.
//
// `hitAt` runs in the page (play.ts sends its source), so it must not use anything from
// outside the function. Vitest calls it with a fake document.

/** What a hit test found at a point. */
export interface Hit {
  /** The element's short name ("#orb-frame", "canvas", "div.slot"), or null for nothing. */
  name: string | null;
  /** Where it sits: "(inside #life-orb)" for an element with an id, "in #bar" otherwise. */
  where: string;
  /** With a selector: whether the element is it or inside it. */
  ok: boolean | null;
  /** The selector couldn't be used. */
  error?: string;
}

/** The parts of an element the hit test reads (a real DOM element has them all). */
export interface HitElement {
  id?: string;
  tagName: string;
  classList?: { length: number; [i: number]: string } | ArrayLike<string>;
  parentElement: HitElement | null;
  closest?(selector: string): unknown;
}

/** The parts of a document the hit test reads. */
export interface HitDocument {
  elementsFromPoint(x: number, y: number): HitElement[];
  defaultView?: { getComputedStyle(el: HitElement): { pointerEvents?: string } } | null;
}

/**
 * The element a real click at (x, y) page pixels would reach, its name and place, and, with
 * `on`, whether it is that element or inside it.
 */
export function hitAt(doc: HitDocument, x: number, y: number, on: string | null): Hit {
  const short = (el: HitElement): string => {
    if (el.id) return `#${el.id}`;
    const tag = String(el.tagName || "element").toLowerCase();
    const cls = el.classList && el.classList.length > 0 ? String(el.classList[0]) : "";
    return cls ? `${tag}.${cls}` : tag;
  };
  const ancestor = (el: HitElement, withClass: boolean): HitElement | null => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const tag = String(p.tagName || "").toLowerCase();
      if (tag === "body" || tag === "html") return null;
      if (p.id) return p;
      if (withClass && p.classList && p.classList.length > 0) return p;
    }
    return null;
  };
  let el: HitElement | null = null;
  const all = doc.elementsFromPoint(x, y) || [];
  for (const e of all) {
    let pe = "";
    try {
      pe = doc.defaultView?.getComputedStyle(e)?.pointerEvents ?? "";
    } catch {
      pe = "";
    }
    if (pe !== "none") {
      el = e;
      break;
    }
  }
  if (!el) return { name: null, where: "", ok: on ? false : null };
  const name = short(el);
  let where = "";
  if (el.id) {
    const a = ancestor(el, false);
    if (a) where = `(inside ${short(a)})`;
  } else {
    // An element without an id: its nearest ancestor with an id, else one with a class.
    const a = ancestor(el, false) ?? ancestor(el, true);
    if (a) where = `in ${short(a)}`;
  }
  let ok: boolean | null = null;
  if (on) {
    try {
      ok = typeof el.closest === "function" ? el.closest(on) !== null : false;
    } catch {
      return { name, where, ok: false, error: `“${on}” isn't a CSS selector` };
    }
  }
  return { name, where, ok };
}

/** Page code that runs `hitAt` at a point. */
export function hitCode(x: number, y: number, on: string | null): string {
  return `(${hitAt.toString()})(document, ${JSON.stringify(x)}, ${JSON.stringify(y)}, ${JSON.stringify(on)})`;
}

/** "#orb-frame (inside #life-orb)", "div.slot in #bar", or "nothing (outside the page)". */
export function hitLabel(h: Hit): string {
  if (!h.name) return "nothing (outside the page)";
  return h.where ? `${h.name} ${h.where}` : h.name;
}

/** The timeline's words for a step skipped by `on` / `click_on`. */
export function skippedText(h: Hit, on: string): string {
  if (h.error) return `skipped: ${h.error}`;
  return `skipped: the point is on ${hitLabel(h)}, not ${on}`;
}

/**
 * Counts expression-based clicks that landed on something other than the call's first
 * expression-based click (usually the canvas), for one summary line when no `on`/`click_on`
 * was set. `add` takes each such click's element name.
 */
export class LandingTally {
  private first: string | null = null;
  private others = new Map<string, number>();
  add(name: string) {
    if (this.first === null) {
      this.first = name;
      return;
    }
    if (name !== this.first) this.others.set(name, (this.others.get(name) ?? 0) + 1);
  }
  /** "3 clicks landed on something other than #game-canvas (#orb-frame ×3): …", or null. */
  summary(): string | null {
    if (this.first === null || this.others.size === 0) return null;
    let n = 0;
    for (const c of this.others.values()) n += c;
    const list = [...this.others.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, c]) => `${k} ×${c}`)
      .join(", ");
    return `${n} click${n === 1 ? "" : "s"} landed on something other than ${this.first} (${list}): set click_on to skip those.`;
  }
}
