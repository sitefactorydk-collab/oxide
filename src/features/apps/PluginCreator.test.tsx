import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import {
  codeOf,
  edited,
  fakeSdk,
  inFolder,
  memoryFolder,
  mount,
  mountPluginCreator,
  plugins,
  press,
  sppbApp,
  sppbFiles,
  writesFiles,
} from "@/test/creatorApps";
import { drupalFiles, joomlaModuleFiles, joomlaPluginFiles, wpFiles } from "@/test/pluginFiles";
import { languageOf } from "@/features/builder/editorText";
import { drupalModule } from "../../../utility-apps/ai-plugin-creator/drupal";
import { joomlaModule, joomlaPlugin } from "../../../utility-apps/ai-plugin-creator/joomla";
import { drupalKnown, exists, joomlaKnown } from "../../../utility-apps/ai-plugin-creator/known";
import { wordpressPlugin } from "../../../utility-apps/ai-plugin-creator/wordpress";
import {
  checkpointsOf,
  MOST_CHECKPOINTS,
  snapshot,
} from "../../../utility-apps/_shared/workbench/checkpoints";
import { loadPlugin } from "../../../utility-apps/_shared/workbench/disk";
import { phpProblems, syntaxProblem } from "../../../utility-apps/_shared/workbench/php";
import { fileContent, languageFor } from "../../../utility-apps/_shared/workbench/plan";
import { isText, renamer } from "../../../utility-apps/_shared/workbench/text";
import {
  DEFAULT_SETTINGS,
  type Kind,
  type PluginFile,
} from "../../../utility-apps/_shared/workbench/types";
import { withVersion } from "../../../utility-apps/_shared/workbench/versions";

// Each test loads a whole app: that can take more than 5 s while the PC is busy.
vi.setConfig({ testTimeout: 15_000 });

const KINDS = [wordpressPlugin, joomlaPlugin, joomlaModule, drupalModule];
const asFiles = (files: Record<string, string | Uint8Array>): PluginFile[] =>
  Object.entries(files).map(([path, data]) => ({
    path,
    content: typeof data === "string" && isText(path, data.length) ? data : null,
    size: data.length,
  }));
const kindOf = (files: PluginFile[]) => KINDS.find((k) => k.describe("x", files).recognized)?.id;
const check = (kind: Kind, files: Record<string, string>) => {
  const list = asFiles(files);
  return kind.check(kind.describe("x", list), list);
};
/** A fixture with one file changed, added (from nothing) or taken out (null). */
const but = (
  files: Record<string, string>,
  path: string,
  change: ((text: string) => string) | null,
) => {
  const { [path]: old = "", ...rest } = files;
  return change ? { ...rest, [path]: change(old) } : rest;
};
const zipFile = async (name: string, files: Record<string, string | Uint8Array>) => {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(files)) zip.file(path, data);
  return new File([await zip.generateAsync({ type: "arraybuffer" })], name);
};

/** What each kind is called, and what it makes of its example. */
const EXAMPLES = [
  {
    kind: wordpressPlugin,
    files: wpFiles(),
    folder: "event-list",
    zip: "event-list-1.2.0.zip",
    name: "Event List",
    slug: "event-list",
    versions: [
      "event-list.php",
      "event-list.php",
      "readme.txt",
      "blocks/events/block.json",
      "blocks/events/editor.asset.php",
    ],
  },
  {
    kind: joomlaPlugin,
    files: joomlaPluginFiles(),
    folder: "plg_content_price",
    zip: "plg_content_price-v1.0.0.zip",
    name: "Price tag",
    slug: "price",
    versions: ["price.xml"],
  },
  {
    kind: joomlaModule,
    files: joomlaModuleFiles(),
    folder: "mod_hours",
    zip: "mod_hours-v2.0.0.zip",
    name: "Opening hours",
    slug: "hours",
    versions: ["mod_hours.xml"],
  },
  {
    kind: drupalModule,
    files: drupalFiles(),
    folder: "event_list",
    zip: "event_list-1.0.0.zip",
    name: "Event list",
    slug: "event_list",
    versions: ["event_list.info.yml"],
  },
];

describe("the Plugin Creator's kinds", () => {
  it.each(EXAMPLES)("$kind.label: names, checks, version, import and ZIP", (x) => {
    const list = asFiles(x.files);
    expect(kindOf(list)).toBe(x.kind.id);
    const meta = x.kind.describe(x.folder, list);
    expect(meta).toMatchObject({ name: x.name, slug: x.slug, recognized: true });
    expect(meta.description).not.toBe("");
    expect(x.kind.check(meta, list)).toEqual([]);
    // Only this kind takes it, whatever the ZIP's folder is called.
    expect(KINDS.map((k) => k.importFolder(x.folder, list)).filter(Boolean)).toEqual([x.folder]);
    expect(x.kind.folderName(x.slug, meta.group)).toBe(x.folder);
    expect(x.kind.zipRoot(meta, x.folder)).toBe(x.folder);
    expect(x.kind.zipName(meta, x.folder)).toBe(x.zip);

    const places = x.kind.versions(meta, list);
    expect(places.map((p) => p.path)).toEqual(x.versions);
    const next = withVersion(list, places, "3.1.0");
    const after = list.map((f) => ({ ...f, content: next.get(f.path) ?? f.content }));
    expect(x.kind.describe(x.folder, after).version).toBe("3.1.0");
    expect(x.kind.check(meta, after)).toEqual([]);

    // The files read for the browser are enough to know it.
    const read = x.kind.metaFiles(list.map((f) => f.path));
    const few = list.filter((f) => read.includes(f.path));
    expect(few.length).toBeLessThan(list.length);
    expect(x.kind.describe(x.folder, few)).toEqual(meta);
  });

  it("slugs from names", () => {
    expect(KINDS.map((k) => k.slugify("Mod Åbne tider 24/7!"))).toEqual([
      "mod-abne-tider-24-7",
      "modabnetider247",
      "abnetider247",
      "mod_abne_tider_24_7",
    ]);
    for (const k of KINDS) {
      expect(k.slugProblem(k.slugify("Event List"))).toBeNull();
      expect(k.slugProblem("Not good")).not.toBeNull();
      expect(k.slugify("42")).toBe("");
    }
  });

  it("each kind's instructions carry the settings and the names", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      author: "C10 Media",
      instructions: "Labels in Danish.",
    };
    for (const k of KINDS) {
      const system = k.system(settings);
      expect(system).toContain("Author: C10 Media");
      expect(system).toContain("The user always wants: Labels in Danish.");
      // Local models have little room.
      expect(system.length).toBeLessThan(12_500);
    }
    const o = { name: "Price", slug: "price", request: "Prices", settings };
    expect(joomlaPlugin.newPrompt({ ...o, group: "editors-xtd" })).toMatch(
      /C10Media\\Plugin\\EditorsXtd\\Price[\s\S]*PLG_EDITORS_XTD_PRICE/,
    );
    expect(joomlaModule.newPrompt(o)).toContain("C10Media\\Module\\Price");
    expect(drupalModule.newPrompt({ ...o, slug: "event_list" })).toContain("(P): EventList");
    expect(wordpressPlugin.newPrompt({ ...o, slug: "event-list" })).toContain("EVENT_LIST");
  });

  it("an Elementor widget is a WordPress plugin, an SP Page Builder addon a Joomla plugin", () => {
    const widget = asFiles({
      "team.php":
        "<?php /* Plugin Name: Team */\nif ( ! defined( 'ABSPATH' ) ) exit;\n// Version: 1\n",
    });
    expect(kindOf(widget)).toBe("wordpress");
    const addon = asFiles(sppbFiles());
    expect(kindOf(addon)).toBe("joomla-plugin");
    expect(joomlaPlugin.importFolder(null, addon)).toBe("plg_sppagebuilder_c10faq");
    // Neither a component nor a Drupal theme is one of them.
    expect(kindOf(asFiles({ "x.xml": '<extension type="component"></extension>' }))).toBe(
      undefined,
    );
    expect(kindOf(asFiles({ "x.info.yml": "name: X\ntype: theme\n" }))).toBe(undefined);
  });

  it("WordPress: finds what would go wrong", () => {
    const files = wpFiles();
    const main = "event-list.php";
    expect(check(wordpressPlugin, but(files, main, null))[0]).toContain("No main file");
    expect(
      check(
        wordpressPlugin,
        but(files, main, (t) => t.replace(/.*Version: .*\n/, "")),
      ),
    ).toEqual(["event-list.php has no Version header."]);
    expect(
      check(wordpressPlugin, but(files, "includes/class-event-list-shortcode.php", null)),
    ).toEqual([
      "event-list.php loads includes/class-event-list-shortcode.php, which isn't in the folder.",
    ]);
    expect(check(wordpressPlugin, but(files, "blocks/events/editor.js", null))).toEqual([
      "blocks/events/block.json names editor.js, which isn't beside it.",
    ]);
    expect(
      check(
        wordpressPlugin,
        but(files, "more.php", () => "<?php\nadd_action( 'x', 'y' );"),
      ),
    ).toEqual(["Anyone can open these files directly: more.php. Add the ABSPATH guard."]);
    expect(
      check(
        wordpressPlugin,
        but(files, main, (t) => `\n${t}`),
      )[0],
    ).toContain("before “<?php”");
    // WordPress's own files, and paths made of variables, aren't the plugin's.
    expect(
      check(
        wordpressPlugin,
        but(
          files,
          main,
          (t) =>
            `${t}require_once ABSPATH . 'wp-admin/includes/upgrade.php';\nrequire EVENT_LIST_DIR . "views/$x.php";\n`,
        ),
      ),
    ).toEqual([]);
  });

  it("Joomla: finds what would go wrong", () => {
    const files = joomlaPluginFiles();
    const xml = "price.xml";
    const problems = (path: string, change: ((t: string) => string) | null) =>
      check(joomlaPlugin, but(files, path, change));
    expect(problems(xml, null)[0]).toContain("No manifest");
    expect(problems(xml, (t) => t.replace(' plugin="price"', ""))[0]).toContain('no plugin="…"');
    expect(problems(xml, (t) => t.replace(/.*<folder>src.*\n/, ""))).toEqual([
      "price.xml doesn't list src in <files>, so Joomla doesn't install it.",
    ]);
    expect(
      problems(xml, (t) => t.replace("<folder>src", "<folder>forms</folder><folder>src")),
    ).toEqual(["price.xml lists forms, which isn't in the folder."]);
    expect(problems("media/css/style.css", null)).toEqual([
      "price.xml lists media/css, which isn't in the folder.",
    ]);
    expect(problems("services/provider.php", null)).toContain(
      "The manifest declares a namespace but services/provider.php is missing.",
    );
    expect(
      problems("src/Extension/Price.php", (t) => t.replace("Content\\Price", "Content\\Prices")),
    ).toEqual([
      "src/Extension/Price.php: the namespace is Acme\\Plugin\\Content\\Prices\\Extension, but Joomla looks for Acme\\Plugin\\Content\\Price\\Extension.",
    ]);
    // One folder too many in the manifest: said there, not for the two files that are right.
    expect(
      problems(xml, (t) => t.replace("Content\\Price<", "Content\\Price\\Extension<")),
    ).toEqual([
      "price.xml: the namespace should be Acme\\Plugin\\Content\\Price, not Acme\\Plugin\\Content\\Price\\Extension.",
    ]);
    // PHP that Joomla stops at, or that gives the wrong rows.
    const withCode = (code: string) =>
      problems("src/Extension/Price.php", (t) => t.replace(/\}\s*$/, `${code}\n}\n`));
    expect(withCode("function a($v) { return $this->escape($v); }")).toEqual([
      "src/Extension/Price.php calls $this->escape(), which a plugin doesn't have: use htmlspecialchars().",
    ]);
    for (const value of ["1", "(int) $id", "'x'", "true"]) {
      expect(
        withCode(`function a($q, $id) { $q->bind(':id', ${value}, ParameterType::INTEGER); }`),
      ).toEqual([
        "src/Extension/Price.php: bind() has a value that isn't a variable, which stops with an error: put it in a variable first.",
      ]);
    }
    expect(
      withCode(
        "function a($q, $ids) { foreach ($ids as $i => $id) { $q->bind(':id' . $i, $id); } }",
      ),
    ).toEqual([
      "src/Extension/Price.php: bind() in a loop gives every value the last one of the loop: use $query->whereIn($db->quoteName('…'), $ids).",
    ]);
    for (const fine of [
      "function a($q, $id) { $q->bind(':id', $id, ParameterType::INTEGER); }",
      "function a($q, $ids) { foreach ($ids as $i => &$id) { $q->bind(':id' . $i, $id); } }",
      "function a($db, $ids) { foreach ($ids as $id) { $q = $db->getQuery(true)->bind(':id', $id); $db->setQuery($q)->execute(); } }",
    ]) {
      expect(withCode(fine)).toEqual([]);
    }
    expect(
      withCode("function a($db) { return $db->quoteName(['a.id', 'c.title AS cat']); }"),
    ).toEqual([
      "src/Extension/Price.php: quoteName() has “… AS …” inside one name, which breaks the query: quoteName('a.title', 'alias').",
    ]);
    // A type of setting Joomla doesn't have, unless the extension brings its own.
    const field = (type: string, more = "") =>
      problems(xml, (t) =>
        t.replace(
          "</extension>",
          `<config><fields name="params"${more}><field name="cats" type="${type}" /></fields></config></extension>`,
        ),
      );
    expect(field("categories")).toEqual([
      "price.xml: the setting “cats” has the type “categories”, which Joomla doesn't have, so it becomes a plain text box. The type is called category.",
    ]);
    expect(field("category")).toEqual([]);
    expect(field("Prices", ' addfieldprefix="Acme\\Field"')).toEqual([]);
    const { [xml]: manifest = "", ...rest } = files;
    expect(check(joomlaPlugin, { ...rest, "manifest.xml": manifest })).toEqual([
      "manifest.xml should be named price.xml, or Joomla doesn't find its settings.",
    ]);

    // In a module the classes are under “Site”, though the manifest doesn't say so.
    const module = joomlaModuleFiles();
    expect(
      check(
        joomlaModule,
        but(module, "src/Helper/HoursHelper.php", (t) => t.replace("\\Site\\", "\\")),
      ),
    ).toEqual([
      "src/Helper/HoursHelper.php: the namespace is Acme\\Module\\Hours\\Helper, but Joomla looks for Acme\\Module\\Hours\\Site\\Helper.",
    ]);
    expect(check(joomlaModule, but(module, "src/Dispatcher/Dispatcher.php", null))).toEqual([
      "Nothing shows the module: src/Dispatcher/Dispatcher.php is missing.",
    ]);
  });

  it("Drupal: finds code that stops when a page is opened", () => {
    const files = drupalFiles();
    const problems = (more: Record<string, string>) =>
      check(drupalModule, { ...files, ...more }).filter((p) => !p.includes("which isn't"));
    const php = (space: string, body: string) =>
      `<?php\nnamespace Drupal\\event_list\\${space};\n${body}`;
    expect(
      problems({
        "event_list.services.yml":
          "services:\n  event_list.events:\n    class: Drupal\\event_list\\Form\\SettingsForm\n    public: FALSE\n",
        "src/A/A.php": php(
          "A",
          "class A { function b($c) { return $c->get('event_list.events'); } }",
        ),
      }),
    ).toEqual([
      "src/A/A.php asks for the service event_list.events, which is “public: false”: leave that line out of the .services.yml.",
    ]);
    expect(
      problems({
        "src/Plugin/Block/B.php": php(
          "Plugin\\Block",
          "#[Block(\n  id: 'b',\n  description: 'x',\n)]\nclass B {}",
        ),
      }),
    ).toEqual(["src/Plugin/Block/B.php: #[Block] has no description."]);
    expect(
      problems({
        "src/Form/F.php": php(
          "Form",
          "class F extends ConfigFormBase { function __construct($c) { parent::__construct($c, 'x'); } }",
        ),
      })[0],
    ).toContain("also needs the TypedConfigManagerInterface");
    expect(
      problems({
        "src/A/A.php": php(
          "A",
          "class A { function b($m) { return $m->getStorage('field_storage_config')->loadByProperties(['bundle' => 'x']); } }",
        ),
      })[0],
    ).toContain("field_storage_config has no bundle");
  });

  it("Drupal: finds what stopped a module that was installed for real", () => {
    const files = drupalFiles();
    const problems = (more: Record<string, string>) =>
      check(drupalModule, { ...files, ...more }).filter((p) => !p.includes("which isn't"));
    const php = (space: string, body: string) =>
      `<?php\nnamespace Drupal\\event_list\\${space};\n${body}`;
    // The page asks for the service by its class, and Drupal only knows the other name.
    const page = (services: string, param = "protected readonly Events $events") =>
      problems({
        "event_list.services.yml": `services:\n${services}`,
        "src/Service/Events.php": php("Service", "class Events {}"),
        "src/Controller/Page.php": php(
          "Controller",
          `use Drupal\\event_list\\Service\\Events;\nclass Page { public function __construct(${param}) {} }`,
        ),
      });
    const entry = "    class: Drupal\\event_list\\Service\\Events\n    autowire: true\n";
    expect(page(`  event_list.events:\n${entry}`)).toEqual([
      "src/Controller/Page.php asks for Drupal\\event_list\\Service\\Events, but no service has that name: name the service in the .services.yml after its class (“Drupal\\event_list\\Service\\Events:” with “autowire: true”).",
    ]);
    expect(page("  Drupal\\event_list\\Service\\Events:\n    autowire: true\n")).toEqual([]);
    expect(
      page(
        `  event_list.events:\n${entry}  Drupal\\event_list\\Service\\Events: '@event_list.events'\n`,
      ),
    ).toEqual([]);
    expect(
      page(
        `  event_list.events:\n${entry}`,
        "#[Autowire(service: 'event_list.events')] protected readonly Events $events",
      ),
    ).toEqual([]);

    // The settings form: a list of constraints, though inside another constraint it is fine.
    const schema = (rest: string) =>
      problems({
        "config/schema/event_list.schema.yml": `event_list.settings:\n  type: config_object\n  mapping:\n    a:\n      type: string\n${rest}`,
      });
    expect(schema("      constraints:\n        - NotBlank: ~\n")[0]).toContain(
      "constraints written as a list",
    );
    expect(schema("      constraints:\n        NotBlank: {}\n")).toEqual([]);
    expect(
      schema(
        "      constraints:\n        Sequentially:\n          constraints:\n            - NotBlank: {}\n",
      ),
    ).toEqual([]);

    // The #ajax callback: a new element has no name in the form.
    const form = (body: string) =>
      problems({
        "src/Form/F.php": php(
          "Form",
          `class F { function buildForm() { return ['#ajax' => ['callback' => [$this, 'again']]]; }\nfunction again(array $form) { ${body} } }`,
        ),
      });
    expect(form("return ['field' => ['#type' => 'select']];")[0]).toContain(
      "#ajax callback again()",
    );
    expect(form("return $form['field'];")).toEqual([]);
  });

  it("knows the classes of Joomla and Drupal", () => {
    for (const name of [
      "Joomla\\CMS\\Date\\Date",
      "Joomla\\CMS\\Factory",
      "Joomla\\CMS\\Event\\Model\\AfterSaveEvent",
      "Joomla\\DI\\ServiceProviderInterface",
      "Joomla\\Component\\Content\\Site\\Helper\\RouteHelper",
    ]) {
      expect(joomlaKnown().classes.has(name), name).toBe(true);
    }
    for (const name of [
      "Drupal\\Core\\Form\\ConfigFormBase",
      "Drupal\\Core\\Config\\ConfigFactoryInterface",
      "Drupal\\Component\\Datetime\\TimeInterface",
      "Drupal\\node\\NodeInterface",
    ]) {
      expect(drupalKnown().classes.has(name), name).toBe(true);
    }
    // Left out of the list on purpose.
    expect(exists(drupalKnown(), "Drupal\\Core\\Recipe\\Anything")).toBe(true);
    expect(exists(drupalKnown(), "Drupal\\Core\\Anything")).toBe(false);
    // What the instructions name has to be there.
    for (const [known, kinds] of [
      [joomlaKnown(), [joomlaPlugin, joomlaModule]],
      [drupalKnown(), [drupalModule]],
    ] as const) {
      for (const kind of kinds) {
        const names = [
          ...kind.system(DEFAULT_SETTINGS).matchAll(/(?<![\w\\])(?:Joomla|Drupal)(?:\\\w+){2,}/g),
        ].map((m) => m[0]);
        expect(names.length).toBeGreaterThan(10);
        expect(
          names.filter(
            // `Drupal\N\…` is the module's own, and one is named because it is gone.
            (n) => !/^Drupal\\N\\|^Joomla\\CMS\\Filesystem$/.test(n) && !exists(known, n),
          ),
        ).toEqual([]);
      }
    }
  });

  it("Joomla: a class that isn't there, and what the parent already has", () => {
    const files = joomlaPluginFiles();
    const main = "src/Extension/Price.php";
    const problems = (change: (t: string) => string) =>
      check(joomlaPlugin, but(files, main, change));
    const using = (line: string) => problems((t) => t.replace(/^use /m, `${line}\nuse `));
    expect(using("use Joomla\\Date\\Date;")).toEqual([
      `${main}: Joomla has no class Joomla\\Date\\Date; there is Joomla\\CMS\\Date\\Date.`,
    ]);
    expect(using("use Joomla\\CMS\\Input\\{Input, Cookie as C};")).toEqual([
      `${main}: Joomla has no class Joomla\\CMS\\Input\\Input; there is Joomla\\Input\\Input.`,
      `${main}: Joomla has no class Joomla\\CMS\\Input\\Cookie; there is Joomla\\Input\\Cookie.`,
    ]);
    // Namespaces, other extensions, functions, comments and texts.
    expect(
      using(
        "use Joomla\\CMS\\Event\\Model;\nuse Joomla\\Component\\Shop\\Site\\Cart;\nuse Joomla\\Plugin\\System\\Mine\\A;\nuse function Joomla\\Nothing\\here;\n// Joomla\\Date\\Date\n$a = '\\\\Joomla\\\\Date\\\\Date';",
      ),
    ).toEqual([]);
    expect(
      problems((t) =>
        t.replace(/\}\s*$/, "function a() { return new \\Joomla\\Nope\\Thing(); }\n}\n"),
      ),
    ).toEqual([`${main}: Joomla has no class Joomla\\Nope\\Thing.`]);
    const has = (line: string) => problems((t) => t.replace(/\}\s*$/, `${line}\n}\n`));
    expect(has("protected bool $autoloadLanguage = true;")).toEqual([
      `${main}: CMSPlugin already has $autoloadLanguage, without a type, so PHP stops at “bool $autoloadLanguage”: use the parent's, or take another name.`,
    ]);
    expect(has("protected $autoloadLanguage = true;\nprivate ?string $mine = null;")).toEqual([]);
  });

  it("Joomla: a setting that starts with a language key", () => {
    const field = (more: string) =>
      check(
        joomlaPlugin,
        but(joomlaPluginFiles(), "price.xml", (t) =>
          t.replace(
            "</extension>",
            `<config><fields name="params"><fieldset name="basic"><field name="text" type="text" default="PLG_CONTENT_PRICE_TEXT" ${more}/></fieldset></fields></config></extension>`,
          ),
        ),
      );
    expect(field("")).toEqual([
      'price.xml: the setting “text” starts with PLG_CONTENT_PRICE_TEXT as its text: add translate_default="true".',
    ]);
    expect(field('translate_default="true" ')).toEqual([]);
  });

  it("Drupal: finds what stopped the second module that was installed for real", () => {
    const files = drupalFiles();
    const problems = (more: Record<string, string>) =>
      check(drupalModule, { ...files, ...more }).filter((p) => !p.includes("which isn't"));
    const php = (space: string, body: string) =>
      `<?php\nnamespace Drupal\\event_list\\${space};\n${body}`;
    // A class that isn't there, and a property the form has already.
    expect(
      problems({
        "src/Form/SettingsForm.php": php(
          "Form",
          "use Drupal\\Core\\Config\\Factory as ConfigFactory;\nuse Drupal\\Core\\Form\\ConfigFormBase;\nclass SettingsForm extends ConfigFormBase { protected ConfigFactory $configFactory; }",
        ),
      }),
    ).toEqual([
      "src/Form/SettingsForm.php: Drupal has no class Drupal\\Core\\Config\\Factory; there is Drupal\\Core\\Config\\ConfigFactory.",
      "src/Form/SettingsForm.php: ConfigFormBase already has $configFactory, without a type, so PHP stops at “ConfigFactory $configFactory”: use the parent's, or take another name.",
    ]);
    // A service that Drupal knows by its interface, asked for by an autowired one.
    const service = (services: string, type: string) =>
      problems({
        "event_list.services.yml": `services:\n${services}`,
        "src/Service/Events.php": php(
          "Service",
          `use Drupal\\Core\\Datetime\\${type};\nclass Events { public function __construct(protected readonly ${type} $dates) {} }`,
        ),
      });
    const wired = "  Drupal\\event_list\\Service\\Events:\n    autowire: true\n";
    expect(service(wired, "DateFormatter")).toEqual([
      "src/Service/Events.php asks for Drupal\\Core\\Datetime\\DateFormatter, but Drupal's service is known by its interface: Drupal\\Core\\Datetime\\DateFormatterInterface.",
    ]);
    expect(service(wired, "DateFormatterInterface")).toEqual([]);
    expect(
      service(
        "  Drupal\\event_list\\Service\\Events:\n    arguments: ['@date.formatter']\n",
        "DateFormatter",
      ),
    ).toEqual([]);
    // Help on every page.
    const help = (args: string, body: string) =>
      problems({
        "src/Hook/EventListHooks.php": php(
          "Hook",
          `use Drupal\\Core\\Hook\\Attribute\\Hook;\nclass EventListHooks { #[Hook('help')]\n public function help(${args}): ?array { ${body} } }`,
        ),
      });
    expect(help("", "return ['#markup' => 'a'];")[0]).toContain("shows its help on every page");
    expect(
      help(
        "string $route_name",
        "return $route_name === 'help.page.event_list' ? ['#markup' => 'a'] : NULL;",
      ),
    ).toEqual([]);
    // Drupal's date isn't one of PHP's.
    const date = (test: string) =>
      problems({
        "src/Service/Dates.php": php(
          "Service",
          `class Dates { function a($node) { $d = $node->get('x')->date; return ${test}; } }`,
        ),
      });
    expect(date("$d instanceof \\DateTimeInterface")[0]).toContain("is a DrupalDateTime");
    expect(date("$d !== NULL")).toEqual([]);
  });

  it("Drupal: finds what would go wrong", () => {
    const files = drupalFiles();
    const info = "event_list.info.yml";
    const problems = (path: string, change: ((t: string) => string) | null) =>
      check(drupalModule, but(files, path, change));
    expect(problems(info, null)[0]).toContain("info.yml");
    expect(problems(info, (t) => t.replace(/core_version.*\n/, ""))[0]).toContain(
      "no core_version_requirement",
    );
    expect(problems(info, (t) => t.replace("^11.3 || ^12", "^9.5 || ^10.3"))[0]).toContain(
      "leaves out Drupal 11 and 12",
    );
    for (const fine of ["^11", ">=10.3", "^10 || ^11 || ^12"]) {
      expect(problems(info, (t) => t.replace("^11.3 || ^12", fine))).toEqual([]);
    }
    expect(problems(info, (t) => t.replace("'1.0.0'", "1.0"))).toEqual([
      "event_list.info.yml: put the version in quotes (version: '1.0').",
    ]);
    expect(problems("src/Form/SettingsForm.php", null)).toEqual([
      "event_list.routing.yml names a class whose file src/Form/SettingsForm.php is missing.",
    ]);
    expect(problems("css/event-list.css", null)).toEqual([
      "event_list.libraries.yml lists css/event-list.css, which isn't in the folder.",
    ]);
    expect(problems("config/schema/event_list.schema.yml", null)).toEqual([
      "The settings have no schema: config/schema/event_list.schema.yml.",
    ]);
    expect(
      problems("event_list.inc", () => "<?php\nfunction event_list_form_alter(&$form) {}\n")[0],
    ).toContain("Drupal 12 doesn't find the hooks in event_list.inc");
    // A version of drupal.org's old kind isn't cut in half.
    const old = asFiles(but(files, info, (t) => t.replace("1.0.0", "8.x-1.2")));
    const meta = drupalModule.describe("event_list", old);
    expect(meta.version).toBe("8.x-1.2");
    expect(drupalModule.versions(meta, old)).toEqual([]);
  });

  it("Drupal's PHP files are text, and in colour", () => {
    for (const name of ["x.module", "x.install", "x.theme", "x.profile", "x.inc"]) {
      expect(isText(name, 10)).toBe(true);
      expect(languageOf(name)).toBe("php");
    }
  });
});

describe("renaming a copy", () => {
  const rename = (kind: Kind, from: string, to: string, oldName: string, newName: string) =>
    renamer(kind.slugForms(from), kind.slugForms(to), oldName, newName);

  it("a slug of one word stays valid PHP when the copy has two", () => {
    const r = rename(wordpressPlugin, "faq", "faq-copy", "FAQ", "FAQ copy");
    const php = (text: string) => r(text, "faq.php");
    expect(php(" * Plugin Name: FAQ")).toBe(" * Plugin Name: FAQ copy");
    expect(php(" * Text Domain: faq")).toBe(" * Text Domain: faq-copy");
    expect(php("define( 'FAQ_VERSION', '1.0' );")).toBe("define( 'FAQ_COPY_VERSION', '1.0' );");
    expect(php("function faq_init() { $faq = faq(); }")).toBe(
      "function faq_copy_init() { $faq_copy = faq_copy(); }",
    );
    expect(php("class Faq extends Base {}")).toBe("class Faq_Copy extends Base {}");
    expect(php("esc_html__( 'FAQ', 'faq' )")).toBe("esc_html__( 'FAQ copy', 'faq-copy' )");
    expect(php("plugins_url( 'css/faq.css' )")).toBe("plugins_url( 'css/faq-copy.css' )");
    expect(r("css/faq.css")).toBe("css/faq-copy.css");
    // The same in the markup and in the style sheet.
    expect(php(`echo '<div class="faq faq__item faq-x">';`)).toContain(
      `class="faq-copy faq_copy__item faq-copy-x"`,
    );
    expect(r(".faq .faq__item .faq-x {}", "faq.css")).toBe(
      ".faq-copy .faq_copy__item .faq-copy-x {}",
    );
    expect(r("const faq = {}; faq.open('.faq');", "faq.js")).toBe(
      "const faq_copy = {}; faq_copy.open('.faq-copy');",
    );
  });

  it("Joomla's class names come from the manifest, and other words stay", () => {
    const meta = { name: "", version: "", description: "", recognized: true };
    const old = joomlaPlugin.slugForms("emailcloak", {
      ...meta,
      slug: "",
      className: "EmailCloak",
    });
    const r = renamer(old, joomlaPlugin.slugForms("mailhider"), "Email Cloaking", "Mail Hider");
    expect(r("Joomla\\Plugin\\Content\\EmailCloak\\Extension\\EmailCloak")).toBe(
      "Joomla\\Plugin\\Content\\Mailhider\\Extension\\Mailhider",
    );
    expect(r('PLG_CONTENT_EMAILCLOAK="Content - Email Cloaking"')).toBe(
      'PLG_CONTENT_MAILHIDER="Content - Mail Hider"',
    );
  });

  it("Drupal: every form of the machine name", () => {
    const r = rename(drupalModule, "event_list", "team_page", "Event list", "Team page");
    expect(r("namespace Drupal\\event_list\\Hook;\nfinal class EventListHooks {", "a.php")).toBe(
      "namespace Drupal\\team_page\\Hook;\nfinal class TeamPageHooks {",
    );
    expect(r("Drupal.behaviors.eventList = once('event_list', '.event-list__item');", "a.js")).toBe(
      "Drupal.behaviors.teamPage = once('team_page', '.team-page__item');",
    );
    expect(r("name: 'Event list'")).toBe("name: 'Team page'");
  });
});

describe("the plan's summary", () => {
  it("is in English for an English request, else in the request's language", () => {
    for (const r of [
      "Add a heading",
      "a block and the shortcode",
      "Fix what would cause trouble when installing",
      "",
    ]) {
      expect(languageFor(r)).toBe("English");
    }
    for (const r of ["Tilføj en overskrift over tabellen", "Gør knappen blå og større"]) {
      expect(languageFor(r)).toContain("language of the request");
    }
  });
});

describe("a file the model wrote", () => {
  it("comes without its name, a fence or a sentence around it", () => {
    const path = "src/Plugin/Block/A.php";
    const php = "<?php\nclass A {}\n";
    for (const answer of [
      php,
      `${path}\n${php}`,
      `event_list/${path}\n\n${php}`,
      `--- FILE: ${path} ---\n${php}`,
      `**${path}**\n\`\`\`php\n${php}\`\`\``,
      `\`\`\`php\n${path}\n${php}\`\`\``,
      `Here is the file:\n\`\`\`php\n${php}\`\`\``,
    ]) {
      expect(fileContent(answer, path), answer).toBe(php);
    }
    // A comment with the name is the file's own.
    expect(fileContent("/* css/a.css */\na {}\n", "css/a.css")).toBe("/* css/a.css */\na {}\n");
  });
});

describe("PHP that can't run (found without PHP)", () => {
  const line = (code: string) => {
    const p = syntaxProblem(`<?php\n${code}\n`);
    return p && `${p.line}: ${p.what}`;
  };

  it("brackets, texts, values and “;”", () => {
    expect(line("declare(strict_types=);")).toBe("2: something is missing after “=”");
    expect(line("function a() {\n  return [1, 2;\n}")).toContain("“}” doesn't fit “[” from line 3");
    expect(line("if ($a) {\n  b();")).toBe("2: “{” is never closed");
    expect(line("}")).toBe("2: “}” closes nothing");
    expect(line("$a = 'it's';")).not.toBeNull();
    expect(line("/* no end")).toBe("2: a comment starts here and never ends");
    expect(line("$a = b()\n$c = 1;")).toBe("2: a “;” or an operator is missing after “)”");
    expect(line("$a = $b\nreturn $a;")).toBe("2: a “;” or an operator is missing after “$b”");
    expect(line("if ($a) {\n  return 1\n}")).toBe("3: a “;” is missing at the end");
    expect(line("use A\\B\nuse C\\D;")).toBe("2: a “;” is missing after this “use”");
  });

  it("says nothing about code that runs", () => {
    for (const fine of [
      '$a = "{$b["x"]} it\'s"; # it\'s',
      "$a = <<<EOT\n  it's { ( \"\n  EOT;",
      "if ($a) return $b; else $c = (int) $d;",
      "foreach ($a as $b) echo $b ?><p>it's {</p><?php ;",
      "$a = match (true) { $b => 1, default => 2 };",
      "$f = strlen(...); $a?->b(); fn (?A $x): B|C => $x;",
      "#[Attr(1)]\nfinal class A { public function b(#[C] $d) {} }",
      "return new class ($a) extends B implements C {};",
      "while ($a): $b++; endwhile;",
    ]) {
      expect(line(fine), fine).toBeNull();
    }
  });

  it("names that are used but not imported", () => {
    const b = { path: "src/B.php", content: "<?php\nnamespace X\\Y;\nclass B {}\n" };
    const a = (code: string) =>
      phpProblems([b, { path: "src/A.php", content: `<?php\nnamespace X\\Y;\n${code}` }]);
    expect(
      a(
        "use P\\{Q, R as S};\nuse T\\U;\nclass A extends B implements Q {\n  use U;\n  public function __construct(protected readonly V $v, ?S $s, int|string $n = 1) {}\n  function w(): static { return new W(\\DateTime::ATOM, self::Z, B::class); }\n}\n",
      ),
    ).toEqual(["src/A.php uses W, V without importing them: a “use …;” line is missing."]);
    // Without a namespace every class can be named as it is.
    expect(phpProblems([{ path: "a.php", content: "<?php\nnew WP_Query();\n" }])).toEqual([]);
    // Other people's code isn't checked.
    expect(phpProblems([{ path: "vendor/a.php", content: "<?php }" }])).toEqual([]);
  });

  it("functions a class calls on itself but doesn't have", () => {
    const a = (code: string) =>
      phpProblems([{ path: "src/A.php", content: `<?php\nnamespace X;\n${code}` }]);
    expect(
      a("class A { function b() { return $this->t('a') . $this->c(); } function c() {} }"),
    ).toEqual([
      "src/A.php calls $this->t(), which the class A doesn't have. In Drupal it comes with use StringTranslationTrait; in the class.",
    ]);
    for (const fine of [
      "use Y\\T;\nclass A {\n  use T;\n  function b() { $this->t(); }\n}",
      "use Y\\S;\nuse Y\\T;\nclass A {\n  use S;\n  use T;\n  function b() { $this->t(); }\n}",
      "trait T { function t() {} }\nclass A { use T; function b() { $this->t(); } }",
      "use Y\\P;\nclass A extends P { function b() { $this->t(); } }",
      "abstract class A { function b() { $this->t(); } }",
      "class A { function b() { $this->t(); } function __call($n, $a) {} }",
      "class A { function b() { ($this->t)(); $this->d->e(); $this->B(); } }",
    ]) {
      expect(a(fine), fine).toEqual([]);
    }
  });

  it("something in front of “<?php”", () => {
    const a = (content: string) => phpProblems([{ path: "src/A.php", content }]);
    expect(a("src/A.php\n<?php\nnamespace X;\nclass A {}\n")).toEqual([
      "src/A.php: PHP stops here: “src/A.php” stands before “<?php”.",
    ]);
    expect(a("\n<?php\ndeclare(strict_types=1);\n")).toEqual([
      "src/A.php: PHP stops here: there is an empty line before “<?php”.",
    ]);
    // A page may start with HTML.
    expect(a("<p>a</p>\n<?php echo 1;\n")).toEqual([]);
  });

  it("long texts don't slow it down", () => {
    const text = "a word ".repeat(3000);
    const started = performance.now();
    expect(
      phpProblems([
        {
          path: "src/A.php",
          content: `<?php\nnamespace X;\nclass A {\n  function b($c = '${text}', $d = '${text}') {}\n  public $e = '${text}';\n  /* ${text} */\n}\n`,
        },
      ]),
    ).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("is quiet about every example", () => {
    for (const x of EXAMPLES) expect(phpProblems(asFiles(x.files)), x.name).toEqual([]);
  });

  it("is shown in the editor", async () => {
    const files = wpFiles();
    const main = files["event-list.php"] ?? "";
    const { api } = memoryFolder(
      inFolder("event-list", {
        ...files,
        "event-list.php": `${main}\nadd_action( 'init', 'x' )\n$a = 1;\n`,
      }),
    );
    fakeSdk(api);
    mountPluginCreator();
    await screen.findByText("Event List");
    press("Edit Event List");
    expect(await screen.findByText(/PHP stops here: a “;”/)).toBeInTheDocument();
  });
});

describe("the Plugin Creator", () => {
  const generate = async (dialog: HTMLElement, name: string, request: string) => {
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: name } });
    fireEvent.change(within(dialog).getByLabelText("What should it do and look like?"), {
      target: { value: request },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Generate plugin" }));
  };
  const savedZip = async (sdk: ReturnType<typeof fakeSdk>) => {
    press("Download ZIP");
    await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
    const [name, bytes] = sdk.files.save.mock.calls[0] as [string, Uint8Array];
    return { name, zip: await JSZip.loadAsync(bytes) };
  };

  it("what went wrong with a new plugin isn't shown in another one", async () => {
    const { api } = memoryFolder(inFolder("event-list", wpFiles()));
    const sdk = fakeSdk(api);
    sdk.ai.json.mockRejectedValue(new Error("The model's answer was cut off."));
    mountPluginCreator();
    await screen.findByText("Event List");
    press("New plugin");
    const dialog = screen.getByRole("dialog", { name: "New plugin" });
    await generate(dialog, "Price", "A price");
    expect(await within(dialog).findByText(/cut off/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    press("Edit Event List");
    expect(await screen.findByLabelText("What to change")).toBeInTheDocument();
    expect(screen.queryByText(/cut off/)).toBeNull();
  });

  it("asks once more when the model says a planned file needs no change, and says so when it stays", async () => {
    const { api, fs } = memoryFolder(inFolder("event-list", wpFiles()));
    const sdk = fakeSdk(api);
    sdk.ai.json.mockResolvedValue({
      summary: "Changed both.",
      files: ["event-list.php", "readme.txt"].map((path) => ({
        path,
        action: "edit",
        purpose: "a heading",
      })),
    });
    const main = wpFiles()["event-list.php"] ?? "";
    const same = { ...edited(""), changed: false, edits: [] };
    sdk.ai.edit
      .mockResolvedValueOnce(same)
      .mockResolvedValueOnce(edited(`${main}\n// heading\n`))
      .mockResolvedValue(same);
    mountPluginCreator();
    await screen.findByText("Event List");
    press("Edit Event List");
    fireEvent.change(await screen.findByLabelText("What to change"), {
      target: { value: "Add a heading" },
    });
    press("Apply changes");
    expect(
      await screen.findByText("event-list.php (edited, 1 change), readme.txt (not changed)"),
    ).toBeInTheDocument();
    expect([...fs.entries()].find(([p]) => p.endsWith("event-list/event-list.php"))?.[1]).toContain(
      "// heading",
    );
    const asked = sdk.ai.edit.mock.calls.map((c) => c[0] as { request: string; thinking: boolean });
    expect(asked.map((c) => c.thinking)).toEqual([false, true, false, true]);
    expect(asked[1]?.request).toContain("nothing has to change");
  });

  it("makes a Joomla plugin of a group, and nothing it writes leaves the folder", async () => {
    const { api, fs } = memoryFolder();
    const sdk = fakeSdk(api);
    const files = joomlaPluginFiles("system", "price");
    sdk.ai.json.mockResolvedValue({
      summary: "Made it.",
      files: [...Object.keys(files), "../../evil/readme.txt"].map((path) => ({
        path,
        action: "create",
        purpose: "x",
      })),
    });
    sdk.ai.text.mockImplementation(writesFiles((path) => files[path] ?? "notes"));
    mountPluginCreator();
    expect(await screen.findByText(/No plugins in addons yet/)).toBeInTheDocument();
    press("New plugin");
    const dialog = screen.getByRole("dialog", { name: "New plugin" });
    // WordPress has no groups.
    expect(within(dialog).queryByLabelText("Plugin group")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "joomla-plugin" } });
    fireEvent.change(within(dialog).getByLabelText("Plugin group"), {
      target: { value: "system" },
    });
    await generate(dialog, "Price", "A price in every page");
    // The class is opened, not the first file with code.
    expect(await codeOf(/Extension\/Price\.php$/)).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1, name: "Price tag" })).toBeInTheDocument();

    const ask = sdk.ai.json.mock.calls[0]?.[0] as { system: string; prompt: string };
    expect(ask.system).toContain("You write Joomla plugins");
    expect(ask.prompt).toContain("Group (G): system");
    expect(
      [...fs.keys()].filter((p) => !/^(\.oxide-history\/)?plg_system_price\//.test(p)),
    ).toEqual([]);
    expect(fs.get("plg_system_price/evil/readme.txt")).toBe("notes\n");
    // It isn't listed in the manifest, and the app says so.
    expect(screen.getByText(/price\.xml doesn't list evil/)).toBeInTheDocument();

    const { name, zip } = await savedZip(sdk);
    expect(name).toBe("plg_system_price-v1.0.0.zip");
    expect(Object.values(zip.files).every((f) => f.name.startsWith("plg_system_price/"))).toBe(
      true,
    );
    expect(zip.file("plg_system_price/price.xml")).toBeTruthy();
  });

  it("an idea for a group chooses the group", async () => {
    fakeSdk(memoryFolder().api);
    mountPluginCreator();
    await screen.findByText(/No plugins in addons yet/);
    press("New plugin");
    const dialog = screen.getByRole("dialog", { name: "New plugin" });
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "joomla-plugin" } });
    expect(within(dialog).getByLabelText("Plugin group")).toHaveValue("content");
    fireEvent.click(within(dialog).getByRole("button", { name: /^System: a notice bar/ }));
    expect(within(dialog).getByLabelText("Plugin group")).toHaveValue("system");
  });

  it("changes a plugin from a ZIP: other files stay, and images are in the ZIP", async () => {
    const { api, fs } = memoryFolder();
    const sdk = fakeSdk(api);
    const logo = new Uint8Array([137, 80, 78, 71, 0, 255]);
    const old = "<?php\n/* Plugin Name: Old\n * Version: 1.0.0 */\ndefined( 'ABSPATH' ) || exit;\n";
    sdk.files.pick.mockResolvedValue([
      await zipFile("old.zip", {
        "old/old.php": old,
        "old/logo.png": logo,
        "old/inc/keep.php": "<?php // keep",
        "../outside.php": "<?php // out",
      }),
    ]);
    mountPluginCreator();
    await screen.findByText(/No plugins in addons yet/);
    await act(async () => press("Import ZIP"));
    // Two folders at the top, one of them trying to leave: nothing is written outside.
    expect(await screen.findByText(/couldn't be imported/)).toBeInTheDocument();
    expect(fs.size).toBe(0);

    sdk.files.pick.mockResolvedValue([
      await zipFile("old.zip", {
        "old/old.php": old,
        "old/logo.png": logo,
        "old/inc/keep.php": "<?php // keep",
      }),
    ]);
    await act(async () => press("Import ZIP"));
    expect(await screen.findByRole("heading", { level: 1, name: "Old" })).toBeInTheDocument();
    sdk.ai.json.mockResolvedValue({
      summary: "Renamed things.",
      files: [{ path: "old.php", action: "edit", purpose: "names" }],
    });
    sdk.ai.edit.mockImplementation(async (o: { content: string }) =>
      edited(`${o.content}// new\n`),
    );
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Rename" } });
    press("Apply changes");
    expect(await screen.findByText("Renamed things.")).toBeInTheDocument();
    const ask = sdk.ai.json.mock.calls[0]?.[0] as { prompt: string };
    expect(ask.prompt).toContain('Change this WordPress plugin (slug "old"), version 1.0.0.');
    expect(ask.prompt).toContain("--- FILE: logo.png (binary or too large; kept as it is) ---");

    await waitFor(() => expect(screen.getByRole("button", { name: "Download ZIP" })).toBeEnabled());
    const { zip } = await savedZip(sdk);
    expect(await zip.file("old/old.php")?.async("string")).toBe(`${old}// new\n`);
    expect(await zip.file("old/inc/keep.php")?.async("string")).toBe("<?php // keep");
    expect(await zip.file("old/logo.png")?.async("uint8array")).toEqual(logo);
  });

  it("lists each plugin with its kind, and says which kinds it takes", async () => {
    const { api } = memoryFolder({
      ...inFolder("event-list", wpFiles()),
      ...inFolder("plg_content_price", joomlaPluginFiles()),
      ...inFolder("mod_hours", joomlaModuleFiles()),
      ...inFolder("event_list", drupalFiles()),
      "notes/a.txt": "x",
    });
    const sdk = fakeSdk(api);
    mountPluginCreator();
    for (const text of [
      "WordPress plugin · Shows the coming events.",
      "Joomla plugin · Shows prices.",
      "Joomla module · When we are open.",
      "Drupal module · Shows the coming events.",
      "This folder isn't a plugin.",
    ]) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
    sdk.files.pick.mockResolvedValue([await zipFile("theme.zip", { "x/style.css": "a{}" })]);
    await act(async () => press("Import ZIP"));
    expect(
      await screen.findByText(
        /doesn't look like one of these: WordPress plugin, Joomla plugin, Joomla module, Drupal module\./,
      ),
    ).toBeInTheDocument();
  });

  it("a Drupal module's .install file is edited and shown to the model", async () => {
    const { api } = memoryFolder(inFolder("event_list", drupalFiles()));
    const sdk = fakeSdk(api);
    mountPluginCreator();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Event list" }));
    fireEvent.click(await screen.findByRole("button", { name: "event_list.install" }));
    expect((await codeOf(/install$/)).value).toContain("function event_list_uninstall");
    sdk.ai.json.mockRejectedValue(new Error("No model."));
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "x" } });
    press("Apply changes");
    await screen.findByText("No model.");
    expect(sdk.ai.json.mock.calls[0]?.[0].prompt).toContain("function event_list_uninstall");
    expect(screen.getByRole("button", { name: "Download ZIP" }).title).toContain("modules/custom");
  });

  it("clones a Joomla plugin in its own group", async () => {
    const { api, fs } = memoryFolder(inFolder("plg_system_price", joomlaPluginFiles("system")));
    fakeSdk(api);
    mountPluginCreator();
    fireEvent.click(await screen.findByRole("button", { name: "Clone Price tag" }));
    const dialog = screen.getByRole("dialog", { name: "Clone Price tag" });
    fireEvent.change(within(dialog).getByLabelText("Name of the copy"), {
      target: { value: "Rebate" },
    });
    expect(within(dialog).getByText(/Folder: plg_system_rebate/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clone" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Rebate" })).toBeInTheDocument();
    expect(fs.get("plg_system_rebate/src/Extension/Rebate.php")).toContain(
      "namespace Acme\\Plugin\\System\\Rebate\\Extension;",
    );
    expect(screen.queryByText(/to check/)).toBeNull();
  });
});

describe("the AI panel's log", () => {
  const FAQ = "plg_sppagebuilder_c10faq";
  const LOG = `.oxide-history/${FAQ}/log.json`;
  const entry = (request: string, checkpoint?: string) => ({
    at: 1,
    request,
    summary: `${request} done.`,
    changed: [],
    checkpoint,
  });
  const open = async (folder: ReturnType<typeof memoryFolder>, stored = {}) => {
    const sdk = fakeSdk(folder.api, stored);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    await waitFor(() => expect(screen.getByRole("button", { name: "Checkpoints" })).toBeEnabled());
    return sdk;
  };
  const setVersion = async () => {
    press(/^Version/);
    fireEvent.click(await screen.findByRole("button", { name: "Set everywhere" }));
    await screen.findByText(/Set the version to/);
    await waitFor(() => expect(screen.getByRole("button", { name: "Checkpoints" })).toBeEnabled());
  };

  it("is kept with the plugin, and isn't taken for a checkpoint", async () => {
    const one = memoryFolder(inFolder(FAQ, sppbFiles()));
    const sdk = await open(one);
    await setVersion();
    expect(one.fs.has(LOG)).toBe(true);
    expect(await checkpointsOf(FAQ)).toHaveLength(1);
    expect(Object.keys(plugins(one.fs)).some((p) => p.includes("log.json"))).toBe(false);
    cleanup();

    // Another folder of the same app, with an addon of the same name.
    await open(memoryFolder(inFolder(FAQ, sppbFiles())), Object.fromEntries(sdk.store));
    expect(screen.queryByText(/Set the version to/)).toBeNull();
    cleanup();
    await open(one, Object.fromEntries(sdk.store));
    expect(await screen.findByText(/Set the version to/)).toBeInTheDocument();
  });

  it("the logs from before are still there, each with its own plugin", async () => {
    const stored = { [`history:${FAQ}`]: [entry("Old request")] };
    const folder = memoryFolder(inFolder(FAQ, sppbFiles()));
    await open(folder, stored);
    expect(await screen.findByText("Old request done.")).toBeInTheDocument();
    await setVersion();
    expect(screen.getByText("Old request done.")).toBeInTheDocument();
    expect(JSON.parse(folder.fs.get(LOG) as string)).toHaveLength(2);
    cleanup();

    // One that names checkpoints is of the plugin that has them.
    const named = { [`history:${FAQ}`]: [entry("Of another", "20261225-120000-abcd")] };
    const sdk = await open(memoryFolder(inFolder(FAQ, sppbFiles())), named);
    expect(screen.queryByText("Of another done.")).toBeNull();
    expect(sdk.store.has(`history:${FAQ}`)).toBe(true);
  });

  it("one that can't be read isn't written over", async () => {
    const folder = memoryFolder({ ...inFolder(FAQ, sppbFiles()), [LOG]: "{damaged" });
    await open(folder);
    await setVersion();
    expect(folder.fs.get(LOG)).toBe("{damaged");
    // Nor does it keep contents that no checkpoint needs any more.
    for (let i = 0; i < MOST_CHECKPOINTS + 2; i++) {
      folder.fs.set(`${FAQ}/a.txt`, `text ${i}`);
      await snapshot(FAQ, await loadPlugin(FAQ), { kind: "ai", label: "", name: "", version: "" });
    }
    const texts = [...folder.fs].filter(
      ([p, v]) => p.includes("/blobs/") && /^text \d+$/.test(String(v)),
    );
    expect(texts).toHaveLength(MOST_CHECKPOINTS);
  });

  it("goes when the plugin is deleted for good", async () => {
    const folder = memoryFolder(inFolder(FAQ, sppbFiles()));
    await open(folder);
    await setVersion();
    press("Delete");
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /^Delete C10/ })).getByRole("button", {
        name: "Delete",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /1 deleted addon can be restored/ }));
    press("Delete for good…");
    expect(folder.fs.has(LOG)).toBe(true);
    press("Delete for good");
    await waitFor(() => expect(folder.fs.size).toBe(0));
  });
});
