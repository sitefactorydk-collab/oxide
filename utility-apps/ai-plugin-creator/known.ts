/**
 * What Joomla, Drupal and WordPress themselves have, held against what a plugin uses: a class
 * that doesn't exist, or a property that is declared again with a type, stops the whole site.
 */
import { phpFiles } from "./common";
import { DRUPAL } from "./drupal-classes";
import { JOOMLA } from "./joomla-classes";
import { bare, tight, type PluginFile } from "./workbench";

interface Known {
  /** What the messages call it. */
  platform: string;
  classes: Set<string>;
  spaces: Set<string>;
  /** Namespaces that aren't written out: anything in them is taken as it is. */
  any: Set<string>;
  /** Whether the list says everything about this name; others have classes there too. */
  covers: (parts: string[], known: Known) => boolean;
}

/** Reads the lists that `scripts/known-classes.mjs` makes. */
function read(platform: string, text: string, covers: Known["covers"]): Known {
  const known: Known = {
    platform,
    classes: new Set(),
    spaces: new Set(),
    any: new Set(),
    covers,
  };
  const inside: string[] = [];
  for (const m of text.matchAll(/(\w+)(!?)(\{?)|[*}]/g)) {
    const space = inside.at(-1);
    if (m[0] === "}") inside.pop();
    else if (m[0] === "*") known.any.add(space ?? "");
    else {
      const full = space ? `${space}\\${m[1] ?? ""}` : (m[1] ?? "");
      // `A!{B}`: A is a class, and there is a namespace A as well.
      if (!m[3] || m[2]) known.classes.add(full);
      if (m[3]) {
        known.spaces.add(full);
        inside.push(full);
      }
    }
  }
  return known;
}

// Read when they are needed first: checking happens after each change.
let joomla: Known | undefined;
let drupal: Known | undefined;
export const joomlaKnown = () =>
  (joomla ??= read("Joomla", JOOMLA, ([top, second = "", third = ""], k) =>
    second === "Component"
      ? k.spaces.has(`Joomla\\Component\\${third}`)
      : // Extensions use these two for themselves. (The messages about the old
        // Joomla\CMS\Filesystem are in joomla.ts.)
        top === "Joomla" && second !== "Plugin" && second !== "Module",
  ));
export const drupalKnown = () =>
  (drupal ??= read("Drupal", DRUPAL, ([, second = ""], k) => k.spaces.has(`Drupal\\${second}`)));

const lastOf = (name: string) => name.split("\\").at(-1) ?? "";

export function exists(known: Known, name: string): boolean {
  if (known.classes.has(name) || known.spaces.has(name)) return true;
  const parts = name.split("\\");
  return parts.some((_, i) => known.any.has(parts.slice(0, i).join("\\")));
}

/** What was probably meant. */
function meant(known: Known, name: string): string | undefined {
  const mine = name.split("\\");
  const short = (mine.pop() ?? "").toLowerCase();
  const space = mine.join("\\");
  const all = [...known.classes];
  // Drupal\Core\Config\Factory: ConfigFactory, beside it.
  const folder = (mine.at(-1) ?? "").toLowerCase();
  const beside = all.find(
    (c) =>
      c.toLowerCase() === `${space}\\${folder}${short}`.toLowerCase() ||
      c.toLowerCase() === name.toLowerCase(),
  );
  if (beside) return beside;
  // The same name somewhere else: as near as possible, and first Date\Date.
  const far = (c: string) => {
    const parts = c.split("\\");
    const same = parts.findIndex((p, i) => p !== mine[i]);
    const own = parts.at(-2)?.toLowerCase() === short ? 2 : 0;
    return parts.length / 100 - (same < 0 ? parts.length : same) - own;
  };
  return all.filter((c) => lastOf(c).toLowerCase() === short).sort((a, b) => far(a) - far(b))[0];
}

/** The names a file imports with `use` (outside its classes) or writes in full. */
function namesIn(code: string): Set<string> {
  const names = new Set<string>();
  for (const m of code.matchAll(
    /^[ \t]*use\s+(?!function\b|const\b)\\?(\w+(?:\\\w+)+)(\\\{[^}]*\})?[^;]*;/gm,
  )) {
    const group = m[2]?.slice(2, -1).split(",");
    if (!group) names.add(m[1] ?? "");
    for (const g of group ?? []) {
      const part = g.trim().match(/^(?!function\s|const\s)[\w\\]+/)?.[0];
      if (part) names.add(`${m[1] ?? ""}\\${part}`);
    }
  }
  for (const m of code.matchAll(/(?<![\w\\])\\(\w+(?:\\\w+)+)(?!\\|\w)(?!\s*\()/g)) {
    names.add(m[1] ?? "");
  }
  for (const m of code.matchAll(/\bnew\s+\\(\w+(?:\\\w+)+)/g)) names.add(m[1] ?? "");
  return names;
}

/** Classes of the platform that a plugin uses, but that aren't there. */
export function unknownClasses(files: PluginFile[], known: Known): string[] {
  const php = phpFiles(files).map((f) => ({ path: f.path, code: tight(bare(f.content).code) }));
  // A plugin may bring some of its own under the platform's name.
  const own = new Set(
    php.flatMap(({ code }) => {
      const space = code.match(/\bnamespace\s+([\w\\]+)\s*[;{]/)?.[1];
      return space
        ? [...code.matchAll(/\b(?:class|interface|trait|enum)\s+(\w+)/g)].map(
            (m) => `${space}\\${m[1] ?? ""}`,
          )
        : [];
    }),
  );
  const found = new Map<string, string[]>();
  for (const { path, code } of php) {
    for (const name of namesIn(code)) {
      const parts = name.split("\\");
      if (parts[0] !== known.platform || !known.covers(parts, known)) continue;
      if (own.has(name) || exists(known, name)) continue;
      found.set(name, [...(found.get(name) ?? []), path]);
    }
  }
  return [...found].map(([name, paths]) => {
    const right = meant(known, name);
    return `${paths.join(", ")}: ${known.platform} has no class ${name}${
      right ? `; there is ${right}` : ""
    }.`;
  });
}

const FORM =
  "configFactory loggerFactory messenger redirectDestination requestStack routeMatch stringTranslation";
const PLUGIN = "configuration messenger pluginDefinition pluginId stringTranslation";
const FIELD =
  "class default description disabled element fieldname form group hidden hint id input label " +
  "layout multiple name onchange readonly required size type validate value";

/**
 * Properties that base classes have without a type (Joomla 6.2, Drupal 11.5, WordPress 7.2):
 * PHP stops when a class below them gives one a type or makes it readonly.
 */
const UNTYPED: Record<string, string> = {
  ControllerBase:
    "configFactory currentUser entityFormBuilder entityTypeManager formBuilder keyValue " +
    "languageManager loggerFactory messenger moduleHandler redirectDestination stateService " +
    "stringTranslation",
  FormBase: FORM,
  ConfigFormBase: FORM,
  ConfirmFormBase: FORM,
  EntityForm: `${FORM} entity entityTypeManager moduleHandler operation`,
  ContentEntityForm: `${FORM} entity entityTypeManager moduleHandler operation entityRepository entityTypeBundleInfo time`,
  BlockBase: `${PLUGIN} context inPreview transliteration`,
  PluginBase: PLUGIN,
  QueueWorkerBase: PLUGIN,
  FilterBase: `${PLUGIN} provider settings status weight`,
  FormatterBase: `${PLUGIN} fieldDefinition label settings thirdPartySettings viewMode`,
  WidgetBase: `${PLUGIN} fieldDefinition settings thirdPartySettings`,
  EntityListBuilder:
    "entityType entityTypeId limit messenger moduleHandler redirectDestination storage stringTranslation",
  CMSPlugin: "_name _type allowLegacyListeners autoloadLanguage params",
  FieldsPlugin: "_name _type allowLegacyListeners app autoloadLanguage params",
  AbstractModuleDispatcher: "app input module",
  FormField: FIELD,
  ListField: `${FIELD} header`,
  TextField: `${FIELD} maxLength`,
  WP_Widget:
    "alt_option_name control_options id id_base name number option_name updated widget_options",
  WP_REST_Controller: "namespace rest_base schema",
};

/** Properties a class declares with a type, though its parent has them without one. */
export function typedAgain(files: PluginFile[]): string[] {
  const problems = new Set<string>();
  for (const f of phpFiles(files)) {
    const code = tight(bare(f.content).code);
    // One class in a file: the usual case, and the only sure one.
    const classes = [...code.matchAll(/(?<![\w$>:\\-])class\s+\w+\s+extends\s+\\?([\w\\]+)/g)];
    const parent = lastOf(classes[0]?.[1] ?? "");
    const names = new Set((UNTYPED[parent] ?? "").split(" ").filter(Boolean));
    if (classes.length !== 1 || names.size === 0 || /\bnew\s+class\b/.test(code)) continue;
    for (const m of code.matchAll(
      /\b(?:public|protected|private|readonly)\s+(?:(?:static|readonly|public|protected|private)\s+)*(?!static\b|readonly\b|function\b)([\w\\|&?()]+)\s+\$(\w+)/g,
    )) {
      if (!names.has(m[2] ?? "")) continue;
      problems.add(
        `${f.path}: ${parent} already has $${m[2] ?? ""}, without a type, so PHP stops at “${m[1] ?? ""} $${m[2] ?? ""}”: use the parent's, or take another name.`,
      );
    }
  }
  return [...problems];
}
