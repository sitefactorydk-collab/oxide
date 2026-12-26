// Lists the classes Joomla and Drupal have, for the Plugin Creator: it tells a class that
// doesn't exist from one that does (`utility-apps/ai-plugin-creator/known.ts`). Run it for a
// newer version, with the folders of Joomla and Drupal unpacked from their ZIP files:
//   node scripts/known-classes.mjs <joomla folder> <drupal folder>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../utility-apps/ai-plugin-creator",
);
/** What extensions use of Joomla's components and of Drupal's own modules. */
const COMPONENTS =
  "Categories Contact Content Fields Finder Media Menus Modules Scheduler Tags Users".split(" ");
const MODULES = (
  "block block_content comment contact content_moderation datetime datetime_range editor field " +
  "file filter image language link media menu_link_content node options path path_alias system " +
  "taxonomy telephone text user views"
).split(" ");
/** Parts nobody's module uses: named with a “*”, so any class in them is taken as it is. */
const ANY =
  /^Drupal\\(?:Core\\(?:Command|DefaultContent|Installer|Recipe|Test|Update|Updater)|\w+\\Plugin\\migrate)(?=\\)/;

/** The full names of all classes, interfaces, traits and enums below these folders. */
function classes(folders) {
  const names = new Set();
  for (const folder of folders) {
    for (const f of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      const file = path.join(f.parentPath, f.name);
      if (!f.isFile() || !f.name.endsWith(".php") || /[\\/]tests?[\\/]/i.test(file)) continue;
      const php = readFileSync(file, "utf8");
      for (const m of php.matchAll(/\bclass_alias\(\s*[^,]+,\s*'\\?([\w\\]+)'/g)) names.add(m[1]);
      const space = php.match(/^namespace\s+([\w\\]+)\s*[;{]/m)?.[1];
      if (!space) continue;
      for (const m of php.matchAll(
        /^(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/gm,
      )) {
        names.add(`${space}\\${m[1]}`);
      }
    }
  }
  return [...names];
}

/** The names as a tree: `Joomla{CMS{Date{Date},Factory}}`. A class may have classes below it. */
function tree(names) {
  const root = new Map();
  for (const name of names) {
    let at = root;
    const any = name.match(ANY)?.[0];
    const parts = any ? [...any.split("\\"), "*"] : name.split("\\");
    // “!”: this name is a class.
    if (!any) parts.push("!");
    for (const p of parts) {
      if (!at.has(p)) at.set(p, new Map());
      at = at.get(p);
    }
  }
  const text = (node) =>
    [...node]
      .filter(([k]) => k !== "!")
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => {
        const below = [...v.keys()].filter((x) => x !== "!");
        return below.length === 0 ? k : `${k}${v.has("!") ? "!" : ""}{${text(v)}}`;
      })
      .join(",");
  return text(root);
}

/** Broken into lines after a comma or a brace. */
const lines = (s) => s.replace(/.{1,96}(?:[,{}]|$)/g, (l) => `${l}\n`).trimEnd();

function write(name, constant, what, names) {
  const file = path.join(APP, name);
  writeFileSync(
    file,
    `/**\n * ${what}: \`A{B{C}}\` is A\\B\\C, “*” stands for any.\n * Made by \`scripts/known-classes.mjs\`; don't change it by hand.\n */\nexport const ${constant} = \`\n${lines(tree(names))}\`;\n`,
  );
  console.log(`${path.basename(file)}: ${names.length} classes`);
}

const [joomla, drupal] = process.argv.slice(2);
if (!joomla || !drupal) {
  console.error("Usage: node scripts/known-classes.mjs <joomla folder> <drupal folder>");
  process.exit(1);
}
const version = (file, pattern) => readFileSync(file, "utf8").match(pattern)?.[1] ?? "?";
const inJoomla = (...p) => path.join(joomla, ...p);
write(
  "joomla-classes.ts",
  "JOOMLA",
  `The classes of Joomla ${version(inJoomla("administrator/manifests/files/joomla.xml"), /<version>([\d.]+)/)}`,
  classes([
    inJoomla("libraries/src"),
    inJoomla("libraries/vendor/joomla"),
    inJoomla("components"),
    inJoomla("administrator/components"),
  ]).filter((n) => {
    const [top, second, third] = n.split("\\");
    return top === "Joomla" && (second !== "Component" || COMPONENTS.includes(third));
  }),
);
write(
  "drupal-classes.ts",
  "DRUPAL",
  `The classes of Drupal ${version(path.join(drupal, "core/lib/Drupal.php"), /const VERSION = '([\d.]+)/)}`,
  classes([path.join(drupal, "core/lib"), path.join(drupal, "core/modules")]).filter((n) => {
    const [top, second] = n.split("\\");
    return top === "Drupal" && ["Core", "Component", ...MODULES].includes(second);
  }),
);
