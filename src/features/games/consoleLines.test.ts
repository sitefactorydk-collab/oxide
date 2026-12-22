import { expect, it } from "vitest";
import { addLines, consoleText, EMPTY_CONSOLE, errorCount, errorsFirst } from "./consoleLines";

const log = (text: string) => ({ level: "log" as const, text });
const err = (text: string) => ({ level: "error" as const, text, at: "src/a.js:1:2" });

it("folds repeats: output next to itself, errors wherever they are", () => {
  let s = addLines(EMPTY_CONSOLE, [log("a"), log("a"), log("b"), log("a")], 0);
  expect(s.lines.map((l) => [l.text, l.count])).toEqual([
    ["a", 2],
    ["b", 1],
    ["a", 1],
  ]);
  s = addLines(s, [err("x"), log("c"), err("x")], 2);
  expect(errorCount(s)).toBe(1);
  expect(s.dropped).toBe(2);
  expect(errorsFirst(s)[0]?.text).toBe("x");
  expect(consoleText(s).split("\n")[0]).toBe("[error] x (src/a.js:1:2) ×2");
});

it("makes room by dropping old output before errors", () => {
  let s = addLines(EMPTY_CONSOLE, [err("first"), log("1"), log("2"), log("3")], 0, 3);
  expect(s.lines.map((l) => l.text)).toEqual(["first", "2", "3"]);
  expect(s.dropped).toBe(1);
  s = addLines(EMPTY_CONSOLE, [err("1"), err("2"), err("3")], 0, 2);
  expect(s.lines.map((l) => l.text)).toEqual(["2", "3"]);
});
