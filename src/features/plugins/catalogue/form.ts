import type {
  RegistryField,
  RegistryFieldTarget,
  RegistryOption,
  RegistryOptionKind,
  RegistryServer,
} from "@/bindings";

/** The name a server's card shows: its title, else the last part of its registry name. */
export function displayName(s: RegistryServer): string {
  const t = s.title?.trim();
  if (t) return t;
  return s.name.split("/").pop() ?? s.name;
}

/** A connector name like the backend's: lower-case letters, digits and dashes. */
export function connectorName(s: RegistryServer, taken: readonly string[] = []): string {
  const base =
    displayName(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "connector";
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) {
    const n = `${base}-${i}`;
    if (!taken.includes(n)) return n;
  }
}

export const KIND_LABEL: Record<RegistryOptionKind, string> = {
  remote: "Hosted",
  npm: "npm",
  pypi: "PyPI",
  oci: "Docker",
  unsupported: "Other",
};

export const TARGET_LABEL: Record<RegistryFieldTarget, string> = {
  header: "Header",
  urlVariable: "Part of the address",
  env: "Environment variable",
  argument: "Command-line argument",
};

/** The way to add a server Oxide picks first: hosted, then npm, PyPI, Docker. */
export function defaultOption(options: readonly RegistryOption[]): RegistryOption | undefined {
  const order: RegistryOptionKind[] = ["remote", "npm", "pypi", "oci"];
  for (const k of order) {
    const o = options.find((x) => x.kind === k);
    if (o) return o;
  }
  return undefined;
}

/** Required fields still empty (a saved secret or a default counts as filled). */
export function missingFields(
  fields: readonly RegistryField[],
  values: Readonly<Record<string, string>>,
  savedSecrets: readonly string[] = [],
): RegistryField[] {
  return fields.filter(
    (f) =>
      f.required &&
      !(values[f.key] ?? "").trim() &&
      !(f.default ?? "").trim() &&
      !(f.secret && savedSecrets.includes(f.key)),
  );
}

/** The runtime a local option needs, for the form's note. */
export function runtimeNote(kind: RegistryOptionKind): string | null {
  switch (kind) {
    case "npm":
      return "Runs with npx, which comes with Node.js (nodejs.org).";
    case "pypi":
      return "Runs with uvx; Oxide uses its own uv when uv isn’t installed.";
    case "oci":
      return "Runs in Docker, which must be installed and running.";
    default:
      return null;
  }
}
