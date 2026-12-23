// Keys, mouse and wheel as they reach the page: written down with the step they came after, and
// sent again when a run is repeated.

/** One event. Short names, since there are many of them. */
export interface InputEvent {
  /** The event's type. */
  t: string;
  /** Where it went: "window", "document" or a CSS selector. */
  to: string;
  /** Its own fields. */
  f: Record<string, unknown>;
  /** It came from a script, not from a key or the mouse. */
  s?: 1;
}

const MODIFIERS = ["ctrlKey", "shiftKey", "altKey", "metaKey"];
const KEY = ["key", "code", "location", "repeat", ...MODIFIERS];
const MOUSE = ["clientX", "clientY", "screenX", "screenY", "movementX", "movementY", "button"];
const POINTER = [
  ...[...MOUSE, "buttons", "detail", "pointerId", "pointerType", "isPrimary", "pressure"],
  ...MODIFIERS,
];
const WHEEL = [...POINTER, "deltaX", "deltaY", "deltaZ", "deltaMode"];

const over = (kind: string) => ["over", "out", "enter", "leave"].map((x) => kind + x);
/** What is written down: type → the fields that count. */
export const TYPES: Record<string, string[]> = {
  keydown: KEY,
  keyup: KEY,
  wheel: WHEEL,
  blur: [],
  focus: [],
  ...Object.fromEntries(
    [
      ...["pointerdown", "pointerup", "pointermove", "pointercancel"],
      ...["mousedown", "mouseup", "mousemove", "click", "dblclick", "auxclick", "contextmenu"],
      ...over("pointer"),
      ...over("mouse"),
    ].map((t) => [t, POINTER]),
  ),
};
/** One press sends several events; these count it once. */
const PRESS = /^(keydown|pointerdown|wheel)$/;
export const isPress = (e: InputEvent) => PRESS.test(e.t);

/** A selector that finds this element again: from the nearest `id`, then child by child. */
export function selectorOf(target: EventTarget | null): string {
  if (target === document) return "document";
  if (!(target instanceof Element)) return "window";
  const parts: string[] = [];
  let e: Element | null = target;
  while (e) {
    if (e.id) {
      parts.unshift(`#${CSS.escape(e.id)}`);
      break;
    }
    const parent: Element | null = e.parentElement;
    if (!parent) {
      parts.unshift(":root");
      break;
    }
    parts.unshift(`:nth-child(${[...parent.children].indexOf(e) + 1})`);
    e = parent;
  }
  return parts.join(" > ");
}

const find = (to: string): EventTarget | null =>
  to === "window" ? window : to === "document" ? document : document.querySelector(to);

export function writeDown(e: Event): InputEvent {
  const from = e as unknown as Record<string, unknown>;
  const f: Record<string, unknown> = {};
  for (const k of TYPES[e.type] ?? []) {
    const v = from[k];
    // Most fields are 0, false or empty: those are what a new event has anyway.
    if (v !== undefined && v !== 0 && v !== false && v !== "") f[k] = v;
  }
  return { t: e.type, to: selectorOf(e.target), f, ...(e.isTrusted ? {} : { s: 1 as const }) };
}

/** Sends a written-down event again. False when what it went to isn't there. */
export function send(e: InputEvent): boolean {
  const target = find(e.to);
  if (!target) return false;
  const inside = /enter$|leave$/.test(e.t);
  const how = { bubbles: !inside, cancelable: !inside, composed: true, view: window, ...e.f };
  const Type = e.t.startsWith("key")
    ? KeyboardEvent
    : e.t === "wheel"
      ? WheelEvent
      : e.t === "blur" || e.t === "focus"
        ? FocusEvent
        : /^pointer|click$|contextmenu/.test(e.t) && typeof PointerEvent === "function"
          ? PointerEvent
          : MouseEvent;
  target.dispatchEvent(new Type(e.t, how));
  return true;
}

/** A sent pointer can't be captured: the browser only knows real ones, and would throw. */
export function allowCapture() {
  for (const name of ["setPointerCapture", "releasePointerCapture"] as const) {
    const original = Element.prototype[name];
    if (typeof original !== "function") continue;
    Element.prototype[name] = function (id: number) {
      try {
        original.call(this, id);
      } catch {
        // It goes to the element it was written down for anyway.
      }
    };
  }
}
