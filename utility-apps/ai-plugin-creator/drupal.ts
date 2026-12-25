import {
  always,
  authorLine,
  changeRequest,
  classProblems,
  phpFiles,
  some,
  ucfirst,
  wanted,
} from "./common";
import {
  phpVersions,
  versionIn,
  type Kind,
  type PluginFile,
  type PluginMeta,
  type Settings,
} from "./workbench";

// Drupal modules: a folder with the module's machine name and `<machine_name>.info.yml`. What
// is said here fits Drupal 11.3 and newer (PHP 8.3) and Drupal 12 (PHP 8.5).

const MACHINE = /^[a-z][a-z0-9_]*$/;
/** Longer names don't fit in Drupal's list of extensions. */
const MOST = 50;
const CORE = "^11.3 || ^12";

const words = (slug: string) => slug.split("_").filter(Boolean);
const pascal = (slug: string) => words(slug).map(ucfirst).join("");
const camel = (slug: string) => pascal(slug).replace(/^./, (c) => c.toLowerCase());

/** A value at the top level of a YAML file, as it is written (quotes included). */
const rawValue = (yaml: string, key: string) =>
  yaml.match(new RegExp(`^${key}[ \\t]*:[ \\t]*(.*?)[ \\t]*$`, "m"))?.[1] ?? "";
function value(yaml: string, key: string): string {
  const raw = rawValue(yaml, key);
  const quoted = raw.match(/^(['"])(.*?)\1/);
  return (quoted ? (quoted[2] ?? "") : raw.replace(/\s+#.*$/, "")).trim();
}

const infoFiles = (files: PluginFile[]) =>
  files.filter((f) => f.content !== null && f.path.endsWith(".info.yml"));

/** The module's `.info.yml`, at the top of its folder. */
const infoOf = (files: PluginFile[]) =>
  infoFiles(files).find(
    (f) => !f.path.includes("/") && value(f.content ?? "", "type") === "module",
  );
const machineOf = (info: PluginFile) => info.path.slice(0, -".info.yml".length);

/** Classes of the module that its .yml files name but that have no file. */
function missingClasses(machine: string, files: PluginFile[]): string[] {
  const own = new RegExp(String.raw`\\?Drupal\\${machine}\\((?:\w+\\)*\w+)`, "g");
  return files
    .filter((f) => f.content !== null && !f.path.includes("/") && f.path.endsWith(".yml"))
    .flatMap((f) => {
      const text = (f.content ?? "").replace(/^\s*#.*$/gm, "").replace(/\\\\/g, "\\");
      const missing = [...new Set([...text.matchAll(own)].map((m) => m[1] ?? ""))]
        // `Drupal\events\` in front of a folder of classes isn't a class.
        .map((c) => `src/${c.replace(/\\/g, "/")}`)
        .filter((p) => !files.some((x) => x.path === `${p}.php` || x.path.startsWith(`${p}/`)));
      return missing.map((p) => `${f.path} names a class whose file ${p}.php is missing.`);
    });
}

/** Files of the module's libraries that aren't there. */
function missingAssets(machine: string, files: PluginFile[]): string[] {
  const list = files.find((f) => f.path === `${machine}.libraries.yml`);
  return [
    ...(list?.content ?? "").matchAll(/^[ \t]+['"]?(\w[\w./-]*\.(?:css|js|mjs))['"]?[ \t]*:/gm),
  ]
    .map((m) => m[1] ?? "")
    .filter((p) => !files.some((f) => f.path === p))
    .map((p) => `${list?.path} lists ${p}, which isn't in the folder.`);
}

const SYSTEM = (
  settings: Settings,
) => `You are an expert Drupal developer. You write custom modules for Drupal 11.3 or newer and Drupal 12 (Drupal 12 runs on PHP 8.5; Drupal 11 on PHP 8.3, so use no newer syntax than 8.3).

## The package (one module)
Machine name N (lower-case letters, digits and "_", e.g. "event_list"), Pascal name P ("EventList"). Paths are relative to the module's folder (N), which is unpacked in modules/custom:

- N.info.yml — name: 'Title', type: module, description: '…', package: Custom, core_version_requirement: ${CORE}, version: '1.0.0' (always in quotes), and when they apply dependencies: (- drupal:node), configure: <route of the settings form>.
- src/Hook/PHooks.php — namespace Drupal\\N\\Hook; one class whose methods implement hooks, each with the attribute #[Hook('hook_name_without_hook')] from Drupal\\Core\\Hook\\Attribute\\Hook, e.g. #[Hook('theme')], #[Hook('form_alter')], #[Hook('node_presave')], #[Hook('page_attachments')], #[Hook('preprocess_node')], #[Hook('cron')], #[Hook('help')]. Drupal registers the class as an autowired service itself: services come through the constructor, and it needs no entry in N.services.yml.
- N.install — only for hook_install(), hook_uninstall(), hook_schema() and hook_update_N(): these stay functions (N_install() …). Don't make a N.module file: it is deprecated since Drupal 11.5.
- N.routing.yml — path, defaults (_controller: '\\Drupal\\N\\Controller\\PController::page' or _form: '\\Drupal\\N\\Form\\SettingsForm', _title), requirements (_permission: '…'). Every route has a real requirement.
- N.permissions.yml, N.links.menu.yml, N.links.task.yml, N.links.action.yml, N.libraries.yml, N.services.yml — only when needed.
- config/install/N.settings.yml with the defaults, and config/schema/N.schema.yml that describes every key (N.settings: type: config_object, label, mapping:). A module with settings always has both; add constraints: FullyValidatable: ~ only when every key is validated.
- src/Controller, src/Form, src/Plugin/Block, src/Plugin/Field/…, src/EventSubscriber, src/Entity … — one class per file; the namespace follows the folders (src/Form/SettingsForm.php is Drupal\\N\\Form\\SettingsForm).
- templates/N-something.html.twig for each theme hook (declared in #[Hook('theme')] with 'variables' => […]), css/ and js/ through a library.
- No composer.json is needed for a module without PHP packages of its own.

## How to build things
- Plugins are found by PHP attributes, not annotations: #[Block(id: 'N_list', admin_label: new TranslatableMarkup('…'), category: new TranslatableMarkup('…'))] from Drupal\\Core\\Block\\Attribute\\Block, on a class that extends Drupal\\Core\\Block\\BlockBase with build(): array, and blockForm(), blockSubmit() and defaultConfiguration() for its settings. The same way: Drupal\\Core\\Field\\Attribute\\FieldType, FieldWidget and FieldFormatter, Drupal\\filter\\Attribute\\Filter.
- Dependency injection: controllers extend Drupal\\Core\\Controller\\ControllerBase and are autowired: name the services as typed arguments of the constructor (EntityTypeManagerInterface $entityTypeManager is there already as $this->entityTypeManager()). Blocks that need services implement Drupal\\Core\\Plugin\\ContainerFactoryPluginInterface with create(). \\Drupal::service() only in functions.
- Settings form: extends Drupal\\Core\\Form\\ConfigFormBase, use Drupal\\Core\\Form\\RedundantEditableConfigNamesTrait, getFormId() and buildForm(array $form, FormStateInterface $form_state): each element has '#config_target' => 'N.settings:key', then return parent::buildForm($form, $form_state). Then submitForm() isn't needed: Drupal validates and saves.
- Output is a render array ('#theme', '#type', '#markup'), never a string of HTML that is echoed. It has '#cache' with the tags, contexts and max-age that fit (e.g. 'tags' => ['node_list:event'], 'contexts' => ['user.permissions']), or the page shows old data.
- Entity queries: $storage->getQuery()->accessCheck(TRUE)-> … ->execute(); accessCheck() is required. Database: the injected Drupal\\Core\\Database\\Connection with placeholders.
- JavaScript: ((Drupal, once) => { Drupal.behaviors.camelName = { attach(context) { once('N', '.selector', context).forEach(…) } }; })(Drupal, once); its library has dependencies: core/drupal and core/once (core/drupalSettings when it reads settings). No jQuery, no code from other servers.
- Twig escapes by itself: don't use |raw. Text: {{ '…'|t }}, $this->t() with StringTranslationTrait, @placeholders for values.

## Rules
- Every PHP file with a class starts with <?php, declare(strict_types=1); and the namespace, and follows Drupal's coding standard: two spaces, TRUE/FALSE/NULL in upper case, a docblock on each class and method ({@inheritdoc} where it fits), full parameter and return types. No closing ?>.
- Keys, services, routes, permissions' functions, theme hooks, libraries and CSS classes start with N ("event_list.settings", "event-list__item").
- Only code of modules named in dependencies. Search, History and other modules that left Drupal core in version 12 aren't there.
- Forms are made with the Form API (it has the CSRF token); a route that changes something without a form has _csrf_token: 'TRUE'.
- Markup is accessible and responsive.
- Author: ${authorLine(settings)}.${always(settings)}`;

export const drupalModule: Kind = {
  id: "drupal",
  label: "Drupal module",
  installsIn: "Drupal",
  zipHelp:
    "Download as a ZIP. Unpack it in Drupal's folder modules/custom, then turn the module on.",
  slugify: (name) =>
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^[_0-9]+|_+$/g, "")
      .slice(0, MOST)
      .replace(/_+$/, ""),
  slugProblem: (slug) =>
    MACHINE.test(slug) && slug.length >= 2 && slug.length <= MOST
      ? null
      : "Use lower-case letters, digits and _, starting with a letter.",
  folderName: (slug) => slug,
  metaFiles: (paths) => paths.filter((p) => !p.includes("/") && p.endsWith(".info.yml")),
  describe(folderName, files): PluginMeta {
    const info = infoOf(files);
    const yaml = info?.content ?? "";
    return {
      name: value(yaml, "name") || folderName,
      version: value(yaml, "version").replace(/^VERSION$/, ""),
      description: value(yaml, "description"),
      slug: info ? machineOf(info) : folderName,
      recognized: info !== undefined,
    };
  },
  check(_meta, files) {
    const info = infoOf(files);
    if (!info?.content) {
      return ["No <machine_name>.info.yml with “type: module” at the top of the folder."];
    }
    const machine = machineOf(info);
    const yaml = info.content;
    const problems: string[] = [];
    if (!MACHINE.test(machine) || machine.length > MOST) {
      problems.push(
        `The machine name “${machine}” may only have lower-case letters, digits and _ (${MOST} at most).`,
      );
    }
    if (!value(yaml, "name")) problems.push(`${info.path} has no name.`);
    const core = value(yaml, "core_version_requirement");
    if (!core) problems.push(`${info.path} has no core_version_requirement (e.g. ${CORE}).`);
    // `>=10` includes them; `^10.3` doesn't.
    else if (!/>/.test(core) && !/(?<![.\d])1[12]\b/.test(core)) {
      problems.push(
        `${info.path}: core_version_requirement (${core}) leaves out Drupal 11 and 12, so the module can't be turned on there.`,
      );
    }
    if (/^\d+(\.\d+)?$/.test(rawValue(yaml, "version"))) {
      problems.push(
        `${info.path}: put the version in quotes (version: '${value(yaml, "version")}').`,
      );
    }
    const tabs = files.filter((f) => f.path.endsWith(".yml") && /^ *\t/m.test(f.content ?? ""));
    if (tabs.length > 0) {
      problems.push(`${some(tabs.map((f) => f.path))}: YAML can't be indented with tabs.`);
    }
    const settings = files.some((f) => /^config\/install\/[^/]+\.settings\.yml$/.test(f.path));
    if (settings && !files.some((f) => /^config\/schema\/[^/]+\.schema\.yml$/.test(f.path))) {
      problems.push(`The settings have no schema: config/schema/${machine}.schema.yml.`);
    }
    // Hooks as functions are read from the .module and .install files only.
    const hook = new RegExp(
      `^function ${machine}_(?:\\w+_alter|theme|help|cron|preprocess_\\w+)\\(`,
      "m",
    );
    const lost = phpFiles(files).filter(
      (f) => !/\.(module|install)$/.test(f.path) && hook.test(f.content),
    );
    if (lost.length > 0) {
      problems.push(
        `Drupal 12 doesn't find the hooks in ${some(lost.map((f) => f.path))}: put them in a class in src/Hook with #[Hook].`,
      );
    }
    return [
      ...problems,
      ...classProblems(files, `Drupal\\${machine}`, "Drupal"),
      ...missingClasses(machine, files),
      ...missingAssets(machine, files),
    ];
  },
  versions(meta, files) {
    // Submodules in the same folder usually have the same version.
    const places = infoFiles(files)
      .flatMap((f) => versionIn(f, /^version[ \t]*:[ \t]*['"]?/m))
      .filter((p) => {
        // `8.x-1.2` is a version of another kind.
        const text = files.find((f) => f.path === p.path)?.content ?? "";
        const whole = !/[\w.+-]/.test(text[p.at + p.value.length] ?? "");
        return whole && (!p.path.includes("/") || p.value === meta.version);
      });
    return [...places, ...phpVersions(files, meta.slug.toUpperCase(), meta.version)];
  },
  slugForms: (slug) => [slug, words(slug).join("-"), slug.toUpperCase(), pascal(slug), camel(slug)],
  system: SYSTEM,
  newPrompt: ({ name, slug, request }) => `Create a new Drupal module.

Title: ${name}
Machine name (N): ${slug}
Pascal name (P): ${pascal(slug)}
Namespace: Drupal\\${slug}
In CSS classes: ${words(slug).join("-")}
Module folder: ${slug}
Version: 1.0.0

What the module should do and look like:
${wanted(request)}`,
  changePrompt: (o) =>
    changeRequest(
      `Drupal module ("${o.meta.slug}")`,
      o,
      "Keep the machine name, the namespace, and the names of routes, permissions and settings, so saved data still fits. When the structure of saved settings or tables changes, add a hook_update_N().",
    ),
  zipRoot: (meta) => meta.slug,
  zipName: (meta) => `${meta.slug}-${meta.version || "1.0.0"}.zip`,
  importFolder(_top, files) {
    const info = infoOf(files);
    const machine = info ? machineOf(info) : "";
    return MACHINE.test(machine) ? machine : null;
  },
  mainFile: (files) =>
    files.find((f) => /^src\/(Hook|Plugin\/Block|Controller|Form)\//.test(f.path))?.path,
  ideas: [
    "A block with opening hours: a week from a settings form, today highlighted, and a line that says whether it is open now.",
    "A page and a block with the coming events: content of a chosen type, sorted by a chosen date field, with a setting for how many.",
    "A notice bar on every page with text, color and dates from a settings form; visitors can close it.",
    "A report for editors of content that nobody has changed for a chosen number of months, with links to edit.",
  ],
};
