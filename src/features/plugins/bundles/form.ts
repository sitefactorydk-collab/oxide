import type { BundleField, MarketplacePlugin } from "@/bindings";

/** The form's starting values: what was saved, else the defaults. */
export function initialValues(fields: readonly BundleField[]): Record<string, string> {
  const v: Record<string, string> = {};
  for (const f of fields) {
    if (f.sensitive) v[f.key] = "";
    else v[f.key] = f.value ?? f.default ?? "";
  }
  return v;
}

/** Required options still empty (a saved secret or a default counts as filled). */
export function missingBundleFields(
  fields: readonly BundleField[],
  values: Readonly<Record<string, string>>,
): BundleField[] {
  return fields.filter(
    (f) =>
      f.required &&
      !(values[f.key] ?? "").trim() &&
      !(f.default ?? "").trim() &&
      !(f.sensitive && f.saved),
  );
}

/** Matches a plugin against the search words (name, description, category, author). */
export function matchesPlugin(p: MarketplacePlugin, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [p.name, p.displayName, p.description, p.category ?? "", p.author ?? ""]
    .join("\n")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}
