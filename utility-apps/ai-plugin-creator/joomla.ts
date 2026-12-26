import {
  always,
  authorLine,
  changeRequest,
  classProblems,
  early,
  hasPath,
  phpFiles,
  some,
  ucfirst,
  unguarded,
  wanted,
} from "./common";
import { joomlaKnown, typedAgain, unknownClasses } from "./known";
import {
  phpVersions,
  versionIn,
  type Kind,
  type PluginFile,
  type PluginMeta,
  type Settings,
} from "./workbench";

// Joomla plugins (`plg_<group>_<element>`) and modules (`mod_<name>`). What is said here fits
// Joomla 5.4 (PHP 8.1) and Joomla 6.2 (PHP 8.3).

const ELEMENT = /^[a-z][a-z0-9_]*$/;

/** The vendor namespace: the setting, else the author's letters, else "Custom". */
function vendorOf(settings: Settings): string {
  const name = (s: string) =>
    s
      .split(/[^A-Za-z0-9]+/)
      .map(ucfirst)
      .join("")
      .replace(/^[0-9]+/, "");
  return name(settings.vendor) || name(settings.author) || "Custom";
}
const pascal = (s: string) =>
  s
    .split(/[^A-Za-z0-9]+/)
    .map(ucfirst)
    .join("");

// ---- the manifest

type Type = "plugin" | "module";

/** Text between `<tag>` and `</tag>`. */
const tag = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"))?.[1]?.trim() ?? "";
const attribute = (element: string, name: string) =>
  element.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1]?.trim() ?? "";

interface Manifest {
  path: string;
  xml: string;
  group: string;
  /** “site” or “administrator” (modules). */
  client: string;
  /** What Joomla calls it (`shortcodes`, `mod_hours`); empty when the manifest doesn't say. */
  element: string;
  namespace: string;
}

/** The manifest of a plugin or a module: an .xml file at the top of the folder. */
function manifestOf(files: PluginFile[], type: Type): Manifest | null {
  for (const f of files) {
    if (f.path.includes("/") || !/\.xml$/i.test(f.path) || !f.content) continue;
    const xml = f.content.replace(/<!--[\s\S]*?-->/g, "");
    const root = xml.match(/<extension\b[^>]*>/i)?.[0] ?? "";
    if (attribute(root, "type").toLowerCase() !== type) continue;
    // Joomla takes the name from the attribute of the entry's own folder.
    const list = tag(xml, "files");
    const element = tag(xml, "element") || attribute(list, type);
    return {
      path: f.path,
      xml,
      group: attribute(root, "group").toLowerCase(),
      client: attribute(root, "client").toLowerCase() || "site",
      element: element.toLowerCase(),
      namespace: tag(xml, "namespace").replace(/^\\+|\\+$/g, ""),
    };
  }
  return null;
}

/** A language key's text from the en-GB files (else any language). */
function translate(value: string, files: PluginFile[]): string {
  if (!/^[A-Z0-9_-]+$/i.test(value)) return value;
  const key = value.toUpperCase();
  const ini = files
    .filter((f) => f.content !== null && f.path.endsWith(".ini"))
    .sort((a, b) => Number(b.path.includes("en-GB")) - Number(a.path.includes("en-GB")));
  for (const f of ini) {
    const m = f.content?.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"));
    if (m?.[1]) return m[1].replace(/<[^>]+>/g, "").trim();
  }
  return value;
}

const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

function describe(type: Type, folderName: string, files: PluginFile[]): PluginMeta {
  const m = manifestOf(files, type);
  const xml = m?.xml ?? "";
  const raw = translate(tag(xml, "name"), files);
  // “Content - Shortcodes” is how the list of plugins sorts them.
  const [lead = "", ...rest] = raw.split(/\s+[-–]\s+/);
  const name =
    rest.length > 0 && letters(lead) === letters(m?.group ?? "") ? rest.join(" - ") : raw;
  const fallback = folderName.replace(type === "plugin" ? /^plg_[a-z-]+_/ : /^mod_/, "");
  const description = translate(tag(xml, "description"), files);
  return {
    name: name || folderName,
    version: tag(xml, "version"),
    description: /^[A-Z0-9_]+$/.test(description) ? "" : description,
    slug: (m?.element ?? "").replace(type === "module" ? /^mod_/ : /^$/, "") || fallback,
    group: type === "plugin" ? m?.group : undefined,
    className: m?.namespace.split("\\").at(-1),
    recognized: m !== null,
  };
}

// ---- checks

/** Files Joomla doesn't need to be told about. */
const UNLISTED = /^(readme|license|licence|changelog|copying|composer|package|\.|index\.html$)/i;

/** The entries of a block (`<files folder="…">`), each with the folder in front. */
function entries(xml: string, block: string): string[] {
  return [
    ...xml.matchAll(new RegExp(`<${block}(\\s[^>]*)?>([\\s\\S]*?)</${block}>`, "gi")),
  ].flatMap((m) => {
    const folder = attribute(m[1] ?? "", "folder");
    return [...(m[2] ?? "").matchAll(/<(folder|filename|file|language)\b[^>]*>([^<]+)<\/\1>/gi)]
      .map((e) => e[2]?.trim() ?? "")
      .filter(Boolean)
      .map((p) => (folder ? `${folder}/${p}` : p));
  });
}

/** The field types Joomla 5 and 6 have for settings (libraries/src/Form/Field). */
const FIELD_TYPES = new Set(
  (
    "accessiblemedia accesslevel aliastag author cachehandler calendar captcha category checkbox " +
    "checkboxes chromestyle color combo componentlayout components contenthistory " +
    "contentlanguage contenttype databaseconnection date datetime editor email enum file filelist " +
    "folderlist frontendlanguage groupedlist headertag hidden imagelist int integer language " +
    "lastvisitdaterange limitbox list media menu menuitem meter modalselect modulelayout " +
    "moduleorder moduleposition moduletag note number ordering password plugins pluginstatus " +
    "predefinedlist radio radiobasic range redirectstatus registrationdaterange rules " +
    "schemaorgcomponentsections sessionhandler spacer sql status subform tag tel telephone " +
    "templatestyle text textarea time timezone transition url user useractive usergrouplist " +
    "userstate workflowcomponentsections workflowcondition workflowstage"
  ).split(" "),
);

/** Settings of a type Joomla doesn't have, unless the extension brings types of its own. */
function fieldProblems(path: string, xml: string): string[] {
  if (/\baddfield(prefix|path)\s*=/i.test(xml)) return [];
  return [...tag(xml, "config").matchAll(/<field\s[^>]*>/gi)].flatMap(([field]) => {
    const kind = attribute(field, "type");
    return !kind || FIELD_TYPES.has(kind.toLowerCase())
      ? []
      : [
          `${path}: the setting “${attribute(field, "name")}” has the type “${kind}”, which Joomla doesn't have, so it becomes a plain text box.${
            kind.toLowerCase() === "categories" ? " The type is called category." : ""
          }`,
        ];
  });
}

/** Settings whose default is a language key: Joomla shows the key unless it is told to translate. */
function rawDefaults(path: string, xml: string): string[] {
  return [...tag(xml, "config").matchAll(/<field\s[^>]*>/gi)].flatMap(([field]) =>
    /^(?:PLG|MOD|COM|TPL)_[A-Z0-9_]+$/.test(attribute(field, "default")) &&
    !/^(?:true|1)$/.test(attribute(field, "translate_default"))
      ? [
          `${path}: the setting “${attribute(field, "name")}” starts with ${attribute(field, "default")} as its text: add translate_default="true".`,
        ]
      : [],
  );
}

/** A value for `bind()` that isn't a variable: a cast, a number, a text or a constant. */
const NOT_A_VARIABLE =
  /->bind\(\s*(?:\[[^\]]*\]|[^,()[]+),\s*(?:\(\s*(?:int|integer|string|bool|float)\s*\)|-?\d|['"]|(?:true|false|null)\b)/i;

/** `bind()` keeps a reference: all values bound from one loop variable end up as the last one. */
function bindsLoopVariable(code: string): boolean {
  return [...code.matchAll(/foreach\s*\([^{};]*?\bas\s+(?:\$\w+\s*=>\s*)?\$(\w+)\s*\)\s*\{/g)].some(
    (m) => {
      // The loop's body, up to the brace that closes it.
      const from = m.index + m[0].length;
      let depth = 1;
      let to = from;
      for (; to < code.length && depth > 0; to++) {
        if (code[to] === "{") depth++;
        else if (code[to] === "}") depth--;
      }
      const body = code.slice(from, to);
      return (
        new RegExp(`->bind\\([^;]*?,\\s*\\$${m[1] ?? ""}\\s*[,)]`).test(body) &&
        // One query for each turn is right.
        !/->(setQuery|execute)\(|getQuery\(|createQuery\(/.test(body)
      );
    },
  );
}

function check(type: Type, files: PluginFile[]): string[] {
  const m = manifestOf(files, type);
  if (!m) {
    return [
      `No manifest: an .xml file at the top of the folder with <extension type="${type}"${type === "plugin" ? ' group="…"' : ""}>.`,
    ];
  }
  const { xml, path, element } = m;
  const problems: string[] = [];
  if (!tag(xml, "name")) problems.push(`${path} has no <name>.`);
  if (!tag(xml, "version")) problems.push(`${path} has no <version>.`);
  if (type === "plugin" && !m.group) problems.push(`${path}: <extension> has no group="…".`);
  if (!element) {
    problems.push(
      `${path}: no ${type}="…" attribute in <files>, so Joomla doesn't know the ${type}'s name.`,
    );
  } else {
    if (path.toLowerCase() !== `${element}.xml`) {
      problems.push(`${path} should be named ${element}.xml, or Joomla doesn't find its settings.`);
    }
    if (type === "module" && !element.startsWith("mod_")) {
      problems.push(`${path}: the module's name “${element}” should start with mod_.`);
    }
  }

  // What the manifest lists has to be there, and what is there has to be listed.
  const listed = [...entries(xml, "files"), ...entries(xml, "languages"), ...entries(xml, "media")];
  const script = tag(xml, "scriptfile");
  for (const p of new Set([...listed, ...(script ? [script] : [])])) {
    if (!hasPath(files, p)) problems.push(`${path} lists ${p}, which isn't in the folder.`);
  }
  const mediaFolders = [...xml.matchAll(/<media\b[^>]*>/gi)].map((x) => attribute(x[0], "folder"));
  const known = [path, script, ...listed, ...mediaFolders].filter(Boolean);
  const tops = new Set(files.map((f) => f.path.split("/")[0] ?? ""));
  const forgotten = [...tops].filter(
    (top) => !UNLISTED.test(top) && !known.some((k) => k === top || k.startsWith(`${top}/`)),
  );
  if (forgotten.length > 0) {
    problems.push(
      `${path} doesn't list ${some(forgotten)} in <files>, so Joomla doesn't install ${forgotten.length === 1 ? "it" : "them"}.`,
    );
  }

  problems.push(...fieldProblems(path, xml), ...rawDefaults(path, xml));

  // The classes.
  const provider = files.find((f) => f.path === "services/provider.php");
  // One folder too many (`…\\Extension`): said once, where it is wrong, and the rest is
  // checked as if it were right.
  const namespace = m.namespace.replace(
    type === "module" ? /\\(Site|Administrator)$/ : /\\Extension$/,
    "",
  );
  if (namespace !== m.namespace) {
    problems.push(`${path}: the namespace should be ${namespace}, not ${m.namespace}.`);
  }
  if (namespace) {
    const side = m.client === "administrator" ? "Administrator" : "Site";
    const root = type === "module" ? `${namespace}\\${side}` : namespace;
    problems.push(...classProblems(files, root, "Joomla"));
    if (!provider) {
      problems.push("The manifest declares a namespace but services/provider.php is missing.");
    } else if (provider.content) {
      const code = provider.content.replace(/\\\\/g, "\\");
      if (!code.includes(`${namespace}\\`) && !code.includes(`${namespace}'`)) {
        problems.push(`services/provider.php doesn't use the manifest's namespace ${namespace}.`);
      }
      const [, main] = code.split(`${namespace}\\Extension\\`)[1]?.match(/^(\w+)/) ?? [];
      if (type === "plugin" && main && !hasPath(files, `src/Extension/${main}.php`)) {
        problems.push(
          `services/provider.php uses ${main}, but src/Extension/${main}.php is missing.`,
        );
      }
    }
  } else if (provider) {
    problems.push(`${path} has no <namespace path="src">, so Joomla can't find the classes.`);
  }
  if (type === "module") {
    const legacy = element !== "" && hasPath(files, `${element}.php`);
    if (!legacy && !hasPath(files, "src/Dispatcher/Dispatcher.php")) {
      problems.push("Nothing shows the module: src/Dispatcher/Dispatcher.php is missing.");
    }
    // One that writes its HTML itself doesn't need a layout.
    const dispatcher = files.find((f) => f.path === "src/Dispatcher/Dispatcher.php");
    if (!hasPath(files, "tmpl") && !/function\s+dispatch\b/.test(dispatcher?.content ?? "")) {
      problems.push("The module has no layout: tmpl/default.php.");
    }
  }

  const php = phpFiles(files);
  for (const f of php) {
    if (/\bJ(Factory|Uri|Text|Html|Route|Language|Plugin\w*|ModuleHelper)::/.test(f.content)) {
      problems.push(
        `${f.path} uses Joomla 3 names (JFactory, JUri, JText …) that Joomla 6 doesn't have.`,
      );
    }
    if (NOT_A_VARIABLE.test(f.content)) {
      problems.push(
        `${f.path}: bind() has a value that isn't a variable, which stops with an error: put it in a variable first.`,
      );
    }
    if (/quoteName\([^)]*['"][\w.#]+\s+AS\s+\w+['"]/i.test(f.content)) {
      problems.push(
        `${f.path}: quoteName() has “… AS …” inside one name, which breaks the query: quoteName('a.title', 'alias').`,
      );
    }
    if (bindsLoopVariable(f.content)) {
      problems.push(
        `${f.path}: bind() in a loop gives every value the last one of the loop: use $query->whereIn($db->quoteName('…'), $ids).`,
      );
    }
    // Layouts of LayoutHelper (layouts/…) do have one.
    if (
      !f.path.startsWith("layouts/") &&
      /\$this->escape\(/.test(f.content) &&
      !/function\s+escape\b/.test(f.content)
    ) {
      problems.push(
        `${f.path} calls $this->escape(), which a ${type} doesn't have: use htmlspecialchars().`,
      );
    }
    if (/Joomla\\CMS\\Filesystem\\/.test(f.content)) {
      problems.push(
        `${f.path} uses Joomla\\CMS\\Filesystem, which Joomla 6 removed: use Joomla\\Filesystem.`,
      );
    }
  }
  problems.push(...unknownClasses(files, joomlaKnown()), ...typedAgain(files));
  const open = unguarded(files, /\b_JEXEC\b/);
  if (open.length > 0) {
    problems.push(`Anyone can open these files directly: ${some(open)}. Add the _JEXEC guard.`);
  }
  return [...problems, ...php.flatMap((f) => (f.path.startsWith("tmpl/") ? [] : early(f)))];
}

const versions = (type: Type) => (meta: PluginMeta, files: PluginFile[]) => {
  const m = manifestOf(files, type);
  return [
    ...versionIn(
      files.find((f) => f.path === m?.path),
      /<version>\s*/,
    ).slice(0, 1),
    ...phpVersions(files, meta.slug.toUpperCase(), meta.version),
    // The list of CSS and JavaScript has a version of its own, which usually goes along.
    ...files
      .filter((f) => /(^|\/)joomla\.asset\.json$/.test(f.path))
      .flatMap((f) => versionIn(f, /^ {0,4}\t?"version"\s*:\s*"/m))
      .filter((p) => p.value === meta.version),
  ];
};

const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "")
    .replace(/^[0-9]+/, "")
    .slice(0, 40);
const slugProblem = (slug: string) =>
  ELEMENT.test(slug) && slug.length >= 2 && slug.length <= 40
    ? null
    : "Use 2–40 lower-case letters and digits, starting with a letter.";
const slugForms = (slug: string, meta?: PluginMeta) => [
  slug,
  meta?.className || pascal(slug),
  slug.toUpperCase(),
];
/** The small files that say what it is. */
const metaFiles = (paths: string[]) =>
  paths.filter(
    (p) =>
      (!p.includes("/") && /\.xml$/i.test(p)) || (/en-GB/.test(p) && /\.(sys\.)?ini$/i.test(p)),
  );

// ---- what the model is told

const RULES = (settings: Settings) => `## Rules
- Namespaced classes only (Joomla\\CMS\\Factory, Joomla\\CMS\\Uri\\Uri, Joomla\\CMS\\Language\\Text, Joomla\\CMS\\HTML\\HTMLHelper, Joomla\\CMS\\Router\\Route …): Joomla 6 has no JFactory, JText or JUri. For files use Joomla\\Filesystem\\File, Folder and Path (Joomla\\CMS\\Filesystem is gone) or PHP's own functions.
- Database: Joomla\\Database\\DatabaseInterface with $db->getQuery(true), quoteName() and bound values (->where($db->quoteName('id') . ' = :id')->bind(':id', $id, ParameterType::INTEGER)); never a value inside the SQL text. bind() takes a variable of its own by reference: never a number, a cast or the variable of a loop. For a list of ids use ->whereIn($db->quoteName('a.catid'), $ids), which binds them itself. One name for each quoteName('a.title'), with the alias as its second argument; brackets around conditions with OR.
- Articles: don't write a query for them; Joomla's own model respects access levels and publish dates. $model = $app->bootComponent('com_content')->getMVCFactory()->createModel('Articles', 'Site', ['ignore_request' => true]); then $model->setState() with 'params' ($app->getParams()), 'list.start' (0), 'list.limit', 'filter.published' (1), 'filter.access' (true), 'filter.category_id' (array of ids), 'filter.language' ($app->getLanguageFilter()), 'list.ordering' ('a.publish_up') and 'list.direction' ('DESC'); then $model->getItems(): id, alias, title, introtext, images (JSON with image_intro, image_intro_alt), catid, category_title, language, publish_up. Link: Route::_(RouteHelper::getArticleRoute($item->id . ':' . $item->alias, $item->catid, $item->language)) with Joomla\\Component\\Content\\Site\\Helper\\RouteHelper. Image: HTMLHelper::_('cleanImageURL', $images->image_intro)->url.
- Dates: Joomla\\CMS\\Date\\Date (there is no Joomla\\Date) for calculating, e.g. new Date('now'); and HTMLHelper::_('date', $item->publish_up, Text::_('DATE_FORMAT_LC4')) for showing, which uses the site's time zone. Input is Joomla\\Input\\Input.
- Settings use Joomla's own field types: text, textarea, number, list, radio (layout="joomla.form.field.radio.switcher" for yes and no), color, calendar, media, url, email, category (extension="com_content" multiple="true" layout="joomla.form.field.list-fancy-select"), menuitem, usergrouplist, accesslevel, subform. Any other type becomes a plain text box. A default that is a language key also needs translate_default="true".
- Input: $app->getInput() with a filter (getInt, getCmd, getString). A form that changes something checks Session::checkToken() and the user's rights. Output: htmlspecialchars($v, ENT_QUOTES, 'UTF-8'); a plugin, a module and its layout have no $this->escape().
- CSS and JavaScript: put them in media/css and media/js, install them with <media destination="…" folder="media"><folder>css</folder><folder>js</folder></media>, and load them through the WebAssetManager: $wa->registerAndUseStyle('…', '…/style.css') and registerAndUseScript('…', '…/script.js', [], ['defer' => true]), with the destination in front and without css/ or js/ (Joomla adds that). No jQuery, no code from other servers.
- All text through language keys in language/en-GB, in English (.ini for what is shown, .sys.ini for the name and the description), each value in double quotes. Other languages only when asked.
- Every PHP file starts with <?php, a docblock (@package, @copyright, @license GNU General Public License version 2 or later), the namespace when it has a class, the use lines and then \\defined('_JEXEC') or die;. No closing ?> at the end. Every class a file names is imported with use.
- PHP 8.1: no newer syntax (no readonly classes, typed constants or #[\\Override]).
- Output is accessible and responsive and uses Bootstrap 5 classes only as far as Joomla's Cassiopeia template has them; own CSS classes start with the element's name.
- Every file and folder the package has is in the manifest: what isn't listed isn't installed.
- Author: ${authorLine(settings)}.${always(settings)}`;

const PLUGIN_SYSTEM = (
  settings: Settings,
) => `You are an expert Joomla developer. You write Joomla plugins that install from a ZIP file and run on Joomla 5.4 and Joomla 6 with PHP 8.1 or newer.

## The package (one plugin)
Group G (its folder under /plugins, e.g. "content"), element E (lower-case letters and digits, e.g. "eventlist"), class name P (E with the first letter in upper case: "Eventlist"), vendor V (${vendorOf(settings)}), group in Pascal case GP ("Content"; "editors-xtd" is "EditorsXtd"). Paths are relative to the plugin's folder:

- E.xml — the manifest: <?xml version="1.0" encoding="UTF-8"?> and <extension type="plugin" group="G" method="upgrade"> with <name>PLG_G_E</name> (upper case; "-" becomes "_"), <author>, <creationDate>, <copyright>, <license>, <authorEmail>, <authorUrl>, <version>, <description>PLG_G_E_XML_DESCRIPTION</description>, <namespace path="src">V\\Plugin\\GP\\P</namespace> (without \\Extension: that is a folder in src/), <files><folder plugin="E">services</folder><folder>src</folder><folder>language</folder></files> and, for settings, <config><fields name="params"><fieldset name="basic"><field …/></fieldset></fields></config>. The attribute plugin="E" stands on exactly one entry.
- services/provider.php — use V\\Plugin\\GP\\P\\Extension\\P; and return new class () implements ServiceProviderInterface with register(Container $container): void, which does $container->set(PluginInterface::class, function (Container $container) { $plugin = new P((array) PluginHelper::getPlugin('G', 'E')); $plugin->setApplication(Factory::getApplication()); return $plugin; }). The constructor gets only that array: no dispatcher. For the database: the class has use DatabaseAwareTrait and implements DatabaseAwareInterface (Joomla\\Database), and the provider calls $plugin->setDatabase($container->get(DatabaseInterface::class)).
  Its imports: Joomla\\CMS\\Extension\\PluginInterface, Joomla\\CMS\\Factory, Joomla\\CMS\\Plugin\\PluginHelper, Joomla\\DI\\Container, Joomla\\DI\\ServiceProviderInterface.
- src/Extension/P.php — namespace V\\Plugin\\GP\\P\\Extension; final class P extends Joomla\\CMS\\Plugin\\CMSPlugin implements Joomla\\Event\\SubscriberInterface, with public static function getSubscribedEvents(): array ('onSomething' => 'method'), and one method for each event that takes the event object. Settings: $this->params->get('key', default). Set protected $autoloadLanguage = true when it shows text.
- language/en-GB/plg_G_E.ini and language/en-GB/plg_G_E.sys.ini — PLG_G_E="Group - Title" (e.g. "Content - Event List") and PLG_G_E_XML_DESCRIPTION="…".
- script.php (with <scriptfile>script.php</scriptfile>, not in <files>) only when something has to happen at installation: it returns a ServiceProviderInterface that sets Joomla\\CMS\\Installer\\InstallerScriptInterface::class.

## Events and their classes
Values are read with getters, and results are given with $event->addResult($value); no return values.
- content: onContentPrepare (Joomla\\CMS\\Event\\Content\\ContentPrepareEvent: getContext(), getItem() whose ->text you may change, getParams(), getPage()); onContentAfterTitle, onContentBeforeDisplay, onContentAfterDisplay (AfterTitleEvent, BeforeDisplayEvent, AfterDisplayEvent: addResult($html)); onContentBeforeSave, onContentAfterSave (Joomla\\CMS\\Event\\Model\\BeforeSaveEvent, AfterSaveEvent: getContext(), getItem(), getIsNew()); onContentPrepareForm (Joomla\\CMS\\Event\\Model\\PrepareFormEvent: getForm(), getData()). Look at getContext() first ('com_content.article'; the search index uses 'com_finder.indexer') and leave quickly when there is nothing to do.
- system: onAfterInitialise, onAfterRoute, onAfterDispatch, onBeforeCompileHead, onAfterRender (Joomla\\CMS\\Event\\Application\\AfterInitialiseEvent, AfterRouteEvent, AfterDispatchEvent, BeforeCompileHeadEvent, AfterRenderEvent). They run on every request: check $this->getApplication()->isClient('site') and the document type first. Changing the page in onAfterRender: getBody() and setBody() of the application.
- user: onUserAfterSave, onUserAfterLogin, onUserAfterDelete (Joomla\\CMS\\Event\\User\\AfterSaveEvent, AfterLoginEvent, AfterDeleteEvent).
- ajax, or a plugin that also answers the browser: onAjaxP (Joomla\\CMS\\Event\\Plugin\\AjaxEvent, addResult($data)) at index.php?option=com_ajax&group=G&plugin=E&format=json.
- task: use Joomla\\Component\\Scheduler\\Administrator\\Traits\\TaskPluginTrait, protected const TASKS_MAP = ['E.routine' => ['langConstPrefix' => 'PLG_TASK_E_ROUTINE', 'form' => 'routine', 'method' => 'run']] (the form is forms/routine.xml; list the folder), and subscribe onTaskOptionsList => 'advertiseRoutines', onExecuteTask => 'standardRoutineHandler', onContentPrepareForm => 'enhanceTaskItemForm'. The method takes Joomla\\Component\\Scheduler\\Administrator\\Event\\ExecuteTaskEvent and returns Joomla\\Component\\Scheduler\\Administrator\\Task\\Status::OK.
- fields: a custom field extends Joomla\\Component\\Fields\\Administrator\\Plugin\\FieldsPlugin, with params/E.xml and tmpl/E.php.
For an event without a class of its own, take Joomla\\Event\\Event and $event->getArgument('name').
The destination of its <media> is plg_G_E.

${RULES(settings)}`;

const MODULE_SYSTEM = (
  settings: Settings,
) => `You are an expert Joomla developer. You write Joomla modules that install from a ZIP file and run on Joomla 5.4 and Joomla 6 with PHP 8.1 or newer.

## The package (one module)
Name M ("mod_" and lower-case letters and digits, e.g. "mod_hours"), class name P (without "mod_", first letter in upper case: "Hours"), vendor V (${vendorOf(settings)}). It is a site module unless the request is for the administrator. Paths are relative to the module's folder:

- M.xml — the manifest: <?xml version="1.0" encoding="UTF-8"?> and <extension type="module" client="site" method="upgrade"> with <name>MOD_X</name> (M in upper case), <author>, <creationDate>, <copyright>, <license>, <authorEmail>, <authorUrl>, <version>, <description>MOD_X_XML_DESCRIPTION</description>, <namespace path="src">V\\Module\\P</namespace>, <files><folder module="M">services</folder><folder>src</folder><folder>tmpl</folder><folder>language</folder></files> and <config><fields name="params"> with a fieldset "basic" for the module's own settings and a fieldset "advanced" with the usual ones: layout (type="modulelayout"), moduleclass_sfx (type="textarea"), cache (list: 1 is JGLOBAL_USE_GLOBAL, 0 is COM_MODULES_FIELD_VALUE_NOCACHING) and cache_time (number, 900). The attribute module="M" stands on exactly one entry. The namespace in the manifest has no "Site".
- services/provider.php — returns new class () implements ServiceProviderInterface with register(Container $container): void, which registers new ModuleDispatcherFactory('\\\\V\\\\Module\\\\P'), new HelperFactory('\\\\V\\\\Module\\\\P\\\\Site\\\\Helper') and new Module() with $container->registerServiceProvider(). Its imports: Joomla\\CMS\\Extension\\Service\\Provider\\HelperFactory, Module and ModuleDispatcherFactory, Joomla\\DI\\Container, Joomla\\DI\\ServiceProviderInterface.
- src/Dispatcher/Dispatcher.php — namespace V\\Module\\P\\Site\\Dispatcher; class Dispatcher extends Joomla\\CMS\\Dispatcher\\AbstractModuleDispatcher implements Joomla\\CMS\\Helper\\HelperFactoryAwareInterface, with use Joomla\\CMS\\Helper\\HelperFactoryAwareTrait and protected function getLayoutData() { $data = parent::getLayoutData(); $data['list'] = $this->getHelperFactory()->getHelper('PHelper')->getItems($data['params'], $this->getApplication()); return $data; }. Returning false from it shows nothing.
- src/Helper/PHelper.php — namespace V\\Module\\P\\Site\\Helper; class PHelper with public methods that aren't static. For the database it implements DatabaseAwareInterface and uses DatabaseAwareTrait (Joomla\\Database), and calls $this->getDatabase().
- tmpl/default.php — the HTML. It has $module, $params, $app, $input, $template and every key of the layout data as variables, and one docblock line for each it uses. Loads CSS and JavaScript with $app->getDocument()->getWebAssetManager(). An id contains $module->id, because the module can be on a page more than once.
- language/en-GB/M.ini and language/en-GB/M.sys.ini — MOD_X="Title" and MOD_X_XML_DESCRIPTION="…"; labels of the settings in the .ini.
In an administrator module "Site" is "Administrator" everywhere, and client="administrator".
AJAX: a public method somethingAjax() in PHelper, reached at index.php?option=com_ajax&module=<M without mod_>&method=something&format=json.
The destination of its <media> is M.

${RULES(settings)}`;

const changeKeep =
  "Keep the element name, the namespace and the class names, and keep the manifest in step with the files.";

export const joomlaPlugin: Kind = {
  id: "joomla-plugin",
  label: "Joomla plugin",
  installsIn: "Joomla",
  groups: {
    label: "Plugin group",
    hint: "When Joomla runs it. An idea below picks its own.",
    options: [
      { value: "content", label: "content – articles, shortcodes" },
      { value: "system", label: "system – every page" },
      { value: "user", label: "user – sign-in, accounts" },
      { value: "task", label: "task – scheduled work" },
      { value: "ajax", label: "ajax – answers the browser" },
      { value: "fields", label: "fields – a custom field" },
      { value: "editors-xtd", label: "editors-xtd – an editor button" },
      { value: "webservices", label: "webservices – the API's routes" },
      { value: "console", label: "console – a command" },
      { value: "finder", label: "finder – the search index" },
      { value: "captcha", label: "captcha – spam protection" },
      { value: "authentication", label: "authentication – another login" },
    ],
  },
  slugify,
  slugProblem,
  folderName: (slug, group = "content") => `plg_${group}_${slug}`,
  metaFiles,
  describe: (folderName, files) => describe("plugin", folderName, files),
  check: (_meta, files) => check("plugin", files),
  versions: versions("plugin"),
  slugForms,
  system: PLUGIN_SYSTEM,
  newPrompt: ({ name, slug, group = "content", request, settings }) => `Create a new Joomla plugin.

Title: ${name}
Group (G): ${group}
Element (E): ${slug}
Class name (P): ${pascal(slug)}
Namespace: ${vendorOf(settings)}\\Plugin\\${pascal(group)}\\${pascal(slug)}
Language keys start with: PLG_${group.replace(/-/g, "_").toUpperCase()}_${slug.toUpperCase()}
Plugin folder: plg_${group}_${slug}
Version: 1.0.0
Date: ${new Date().toISOString().slice(0, 10)}

What the plugin should do:
${wanted(request)}`,
  changePrompt: (o) =>
    changeRequest(
      `Joomla plugin (group "${o.meta.group ?? "?"}", element "${o.meta.slug}")`,
      o,
      changeKeep,
    ),
  zipRoot: (_meta, folderName) => folderName,
  zipName: (meta, folderName) => `${folderName}-v${meta.version || "1.0.0"}.zip`,
  importFolder(_top, files) {
    const m = manifestOf(files, "plugin");
    if (!m) return null;
    const element = m.element || m.path.replace(/\.xml$/i, "").toLowerCase();
    return /^[\w-]+$/.test(m.group) && /^[\w-]+$/.test(element)
      ? `plg_${m.group}_${element}`
      : null;
  },
  mainFile: (files) => files.find((f) => /^src\/Extension\/\w+\.php$/.test(f.path))?.path,
  ideas: [
    "Content: replace {price 1200} in articles with a formatted price in a chosen currency, with settings for currency and decimals.",
    "Content: a box about the author below each article, with picture and text from the user's custom fields, only in chosen categories.",
    "System: a notice bar at the top of every page with text, color, link and dates from the settings; visitors can close it.",
    "Task: delete articles' old versions older than a chosen number of days, once a week, and write to the task's log how many.",
  ],
};

export const joomlaModule: Kind = {
  id: "joomla-module",
  label: "Joomla module",
  installsIn: "Joomla",
  slugify: (name) => slugify(name.replace(/^mod[_ ]/i, "")),
  slugProblem,
  folderName: (slug) => `mod_${slug}`,
  metaFiles,
  describe: (folderName, files) => describe("module", folderName, files),
  check: (_meta, files) => check("module", files),
  versions: versions("module"),
  slugForms,
  system: MODULE_SYSTEM,
  newPrompt: ({ name, slug, request, settings }) => `Create a new Joomla module.

Title: ${name}
Name (M): mod_${slug}
Class name (P): ${pascal(slug)}
Namespace: ${vendorOf(settings)}\\Module\\${pascal(slug)}
Language keys start with: MOD_${slug.toUpperCase()}
Module folder: mod_${slug}
Version: 1.0.0
Date: ${new Date().toISOString().slice(0, 10)}

What the module should do and look like:
${wanted(request)}`,
  changePrompt: (o) => changeRequest(`Joomla module ("mod_${o.meta.slug}")`, o, changeKeep),
  zipRoot: (_meta, folderName) => folderName,
  zipName: (meta, folderName) => `${folderName}-v${meta.version || "1.0.0"}.zip`,
  importFolder(_top, files) {
    const m = manifestOf(files, "module");
    if (!m) return null;
    const element = m.element || m.path.replace(/\.xml$/i, "").toLowerCase();
    return /^\w+$/.test(element) ? `mod_${element.replace(/^mod_/, "")}` : null;
  },
  mainFile: () => "tmpl/default.php",
  ideas: [
    "Opening hours: a table with seven days from the settings, today highlighted, and a line that says whether it is open now.",
    "The newest articles of chosen categories as cards with intro image, title, date and a short text, 1–4 columns.",
    "A countdown to a date and time with a text before and after it, that works without reloading the page.",
    "Contact details with address, phone, e-mail and social links as icons, each of them optional.",
  ],
};
