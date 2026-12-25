/**
 * Chinese, Japanese and Korean characters where they don't belong: some models slip one into a
 * text in another language (“Faciliteter包括 servicebygninger”). Shared by the apps that let a
 * model write in a chosen language; `builtin.rs` puts this file into each of them.
 */

type Script = "han" | "kana" | "hangul" | "marks";

const SCRIPTS: Array<{ id: Script; name: string; find: RegExp }> = [
  { id: "han", name: "Chinese characters", find: /[\p{Script=Han}\p{Script=Bopomofo}]+/gu },
  { id: "kana", name: "Japanese characters", find: /[\p{Script=Hiragana}\p{Script=Katakana}]+/gu },
  { id: "hangul", name: "Korean characters", find: /\p{Script=Hangul}+/gu },
  { id: "marks", name: "Chinese punctuation", find: /[\u3001-\u3003\u3008-\u3011\uFF01-\uFF5E]+/g },
];

/** The languages written with them, by code or by name in some of the usual languages. */
const LANGUAGES: Array<{ find: RegExp; uses: Script[] }> = [
  {
    find: /^(?:zh|cn|yue|wuu|nan|hak)\b|chin|cines|kines|kitaj|китай|mandarin|canton|kanton|taiwan|hokkien|hakka/i,
    uses: ["han", "marks"],
  },
  { find: /^(?:ja|jp)\b|japan|japon|giappon|япон/i, uses: ["han", "kana", "marks"] },
  { find: /^(?:ko|kr)\b|korea|coré|core[ai]|корей/i, uses: ["han", "hangul", "marks"] },
];

/**
 * The characters in `text` of a script that neither the language nor one of the `sources` is
 * written with, or null. `language` is a name or a code.
 */
export function foreignCharacters(
  text: string,
  language: string,
  sources: string[],
): string | null {
  const name = language.trim();
  for (const s of SCRIPTS) {
    const found = text.match(s.find);
    if (!found) continue;
    // The name itself may be written in it (“日本語”).
    const own = SCRIPTS.slice(0, 3).some((x) => name.search(x.find) >= 0);
    if (own || LANGUAGES.some((l) => l.find.test(name) && l.uses.includes(s.id))) continue;
    if (sources.some((x) => x.search(s.find) >= 0)) continue;
    return `${s.name} that don't belong there: ${[...new Set(found)].slice(0, 3).join(", ")}`;
  }
  return null;
}
