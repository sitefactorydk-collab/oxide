/** Keeps single line breaks as breaks (like remark-breaks), outside code blocks. */
export function withBreaks(md: string): string {
  let fence = false;
  const lines = md.split("\n");
  return lines
    .map((line, i) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fence = !fence;
        return line;
      }
      const next = lines[i + 1];
      if (fence || next === undefined || next.trim() === "" || line.trim() === "") return line;
      return line.endsWith("  ") ? line : `${line}  `;
    })
    .join("\n");
}

/** The translation as a Rich Text file (headings, bold, italics and bullets kept). */
export function toRtf(markdown: string): string {
  const escape = (s: string) =>
    Array.from(s)
      .map((ch) => {
        const code = ch.codePointAt(0) ?? 0;
        if (code > 0xffff) {
          // Outside the BMP: RTF wants the UTF-16 halves.
          return Array.from(ch.split(""), (u) => {
            const c = u.charCodeAt(0);
            return `\\u${c > 32767 ? c - 65536 : c}?`;
          }).join("");
        }
        if (code > 127) return `\\u${code > 32767 ? code - 65536 : code}?`;
        if (ch === "\\") return "\\\\";
        if (ch === "{") return "\\{";
        if (ch === "}") return "\\}";
        return ch;
      })
      .join("");
  let rtf =
    "{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0\\deflang1033{\\fonttbl{\\f0\\fnil\\fcharset0 Calibri;}}\n";
  rtf += "\\pard\\sa200\\sl276\\slmult1\\f0\\fs22\n";
  for (const raw of markdown.split("\n")) {
    let line = escape(raw);
    if (/^###\s+/.test(line)) line = `\\fs28\\b ${line.replace(/^###\s+/, "")}\\b0\\fs22`;
    else if (/^##\s+/.test(line)) line = `\\fs32\\b ${line.replace(/^##\s+/, "")}\\b0\\fs22`;
    else if (/^#\s+/.test(line)) line = `\\fs36\\b ${line.replace(/^#\s+/, "")}\\b0\\fs22`;
    line = line.replace(/\*\*(.*?)\*\*/g, "\\b $1\\b0 ");
    line = line.replace(/\*(.*?)\*/g, "\\i $1\\i0 ");
    if (/^[-*]\s+/.test(line)) line = `\\bullet  ${line.replace(/^[-*]\s+/, "")}`;
    rtf += `${line}\\par\n`;
  }
  return `${rtf}}`;
}
