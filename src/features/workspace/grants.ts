/** A grant key as people read it. */
export function grantLabel(key: string): string {
  if (key.startsWith("builtin/run_command:")) {
    return `Command: ${key.slice("builtin/run_command:".length)}`;
  }
  if (key.startsWith("builtin/sandbox__")) {
    return `Sandbox files: ${key.slice("builtin/sandbox__".length).replace(/_/g, " ")}`;
  }
  if (key.startsWith("builtin/browser__")) {
    return `Browser: ${key.slice("builtin/browser__".length).replace(/_/g, " ")}`;
  }
  if (key.startsWith("builtin/chrome__")) {
    return `Chrome: ${key.slice("builtin/chrome__".length).replace(/_/g, " ")}`;
  }
  if (key === "builtin/computer") return "Control the computer";
  if (key.startsWith("computer-app/")) return `Computer: ${key.slice("computer-app/".length)}`;
  if (key.startsWith("builtin/")) return key.slice("builtin/".length).replace(/_/g, " ");
  if (key.endsWith("/*")) return `All ${key.slice(0, -2)} tools`;
  const [server, ...rest] = key.split("/");
  return `${rest.join("/")} · ${server}`;
}
