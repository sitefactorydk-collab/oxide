import {
  always,
  authorLine,
  changeRequest,
  early,
  phpFiles,
  some,
  ucfirst,
  unguarded,
  wanted,
} from "./common";
import { typedAgain } from "./known";
import {
  phpVersions,
  versionIn,
  type Kind,
  type PluginFile,
  type PluginMeta,
  type Settings,
} from "./workbench";

// WordPress plugins: a folder `<slug>` with a main PHP file that has a plugin header. What is
// said here fits WordPress 7.2 (December 2026), which needs PHP 7.4 or newer.

const SLUG = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const FOLDER = /^[A-Za-z0-9][\w.-]*$/;
const words = (slug: string) => slug.split(/[^A-Za-z0-9]+/).filter(Boolean);
const snake = (slug: string) => words(slug).join("_");
const pascal = (slug: string) => words(slug).map(ucfirst).join("");
const pascalSnake = (slug: string) => words(slug).map(ucfirst).join("_");

/** A field of the plugin header (`Plugin Name: …`), read as WordPress does. */
function header(php: string, field: string): string {
  const line = new RegExp(`^(?:[ \\t]*<\\?php)?[ \\t/*#@]*${field}:(.*)$`, "im");
  const value = php.slice(0, 8192).match(line)?.[1] ?? "";
  return value.replace(/\s*(?:\*\/|\?>).*/, "").trim();
}

const mainFiles = (files: PluginFile[]) =>
  phpFiles(files).filter((f) => !f.path.includes("/") && header(f.content, "Plugin Name") !== "");

/** Files a PHP file loads that aren't there. Only paths written out in the plugin are looked at. */
function missingIncludes(files: PluginFile[]): string[] {
  const problems: string[] = [];
  for (const f of phpFiles(files)) {
    for (const m of f.content.matchAll(/^[^\n*#'"]*\b(?:require|include)(?:_once)?\b([^;]*);/gm)) {
      const statement = m[1] ?? "";
      if (/ABSPATH|WPINC|WP_PLUGIN_DIR|WP_CONTENT_DIR|get_\w+_directory|vendor/.test(statement)) {
        continue;
      }
      const path = statement.match(/['"]([^'"$]+\.php)['"]\s*\)?\s*$/)?.[1];
      const end = path?.replace(/^(?:\.{0,2}\/)+/, "");
      if (!end || end.startsWith("wp-") || files.some((x) => x.path.endsWith(end))) continue;
      problems.push(`${f.path} loads ${end}, which isn't in the folder.`);
    }
  }
  return problems;
}

/** Files a block names in its block.json that aren't there. */
function missingBlockFiles(files: PluginFile[]): string[] {
  return files
    .filter((f) => f.content !== null && /(^|\/)block\.json$/.test(f.path))
    .flatMap((f) => {
      const dir = f.path.slice(0, -"block.json".length);
      return [...(f.content ?? "").matchAll(/"file:(?:\.\/)?([^"]+)"/g)]
        .map((m) => dir + (m[1] ?? ""))
        .filter((p) => !p.includes("..") && !files.some((x) => x.path === p))
        .map((p) => `${f.path} names ${p.slice(dir.length)}, which isn't beside it.`);
    });
}

const SYSTEM = (
  settings: Settings,
) => `You are an expert WordPress developer. You write plugins for WordPress 6.8 up to the current 7.2 that install from a ZIP file. They run on PHP 7.4 up to 8.6, so use no syntax that needs PHP 8 (no match, enums, readonly, constructor promotion, named arguments, union types or ?->). There is no build step: no Composer, npm, JSX or TypeScript; JavaScript and CSS are written as the browser gets them.

## The package
Slug S in kebab-case (e.g. "event-list"). Derive every identifier from it, so nothing clashes with another plugin: S (text domain, handles, CSS prefix, block namespace), S with "_" for "-" (prefix of functions, hooks, options, meta keys, AJAX actions, nonces, shortcodes), the same in upper case (constants), and Pascal case with "_" between words (classes, e.g. Event_List_Admin). Paths are relative to the plugin's folder (S), which becomes the top folder of the ZIP:

- S.php — the main file, starting with <?php and this header comment: Plugin Name, Description (under 140 characters), Version, Requires at least: 6.8, Requires PHP: 7.4, Author, Author URI, License: GPL-2.0-or-later, License URI: https://www.gnu.org/licenses/gpl-2.0.html, Text Domain: S, Domain Path: /languages. Add "Requires Plugins:" with the slugs of plugins on WordPress.org it can't work without (e.g. woocommerce), and never otherwise. Then the ABSPATH guard, the constants PREFIX_VERSION (the same number as in the header), PREFIX_FILE and PREFIX_DIR (plugin_dir_path( __FILE__ )), the require_once lines for the other files, the hooks that start it, and register_activation_hook / register_deactivation_hook when needed. Only this file has a plugin header.
- includes/class-S-….php — one class per file. A small plugin may have a single file of functions instead; don't add files or layers it doesn't need.
- admin and frontend assets in assets/css/ and assets/js/, only when needed.
- uninstall.php — when the plugin saves anything: checks defined( 'WP_UNINSTALL_PLUGIN' ) and deletes its options, tables and scheduled events.
- readme.txt in WordPress's format, with "Stable tag" equal to the version and "Tested up to: 7.2".

## How to build things
- Settings: add_options_page or add_menu_page with a capability (manage_options), and the Settings API: register_setting (with 'sanitize_callback' and 'default'), add_settings_section, add_settings_field, settings_fields(), do_settings_sections(). Keep related settings in one option that is an array.
- Shortcodes: the callback returns the HTML and echoes nothing; read attributes with shortcode_atts().
- Blocks: a folder blocks/<name>/ with block.json ("apiVersion": 3, "name": "S/<name>", "title", "category", "icon", "attributes", "textdomain": "S", "editorScript": "file:./editor.js", "style": "file:./style.css", "render": "file:./render.php"), registered with register_block_type( PREFIX_DIR . 'blocks/<name>' ) on init. editor.js is plain JavaScript in an IIFE that uses wp.blocks, wp.element.createElement, wp.blockEditor (useBlockProps, InspectorControls), wp.components, wp.i18n and wp.serverSideRender; beside it editor.asset.php returns array( 'dependencies' => array( 'wp-blocks', 'wp-element', 'wp-block-editor', 'wp-components', 'wp-i18n' ), 'version' => '1.0.0' ) with exactly the packages that are used. Its save returns null. render.php gets $attributes, $content and $block and prints with get_block_wrapper_attributes().
- Post types and taxonomies: register on init with 'show_in_rest' => true; flush_rewrite_rules() only on activation and deactivation.
- Own tables: dbDelta() on activation, with $wpdb->prefix and $wpdb->get_charset_collate(), and a saved database version.
- AJAX and REST: register_rest_route( 'S/v1', … ) on rest_api_init with a real 'permission_callback', and 'args' with sanitize_callback / validate_callback. For the browser: wp_add_inline_script or wp_localize_script with the address and a wp_rest nonce.
- Scheduled work: wp_schedule_event on activation when wp_next_scheduled() finds none; wp_clear_scheduled_hook on deactivation.
- Assets: wp_enqueue_style / wp_enqueue_script with PREFIX_VERSION, on wp_enqueue_scripts only where they are needed, or on admin_enqueue_scripts only for the plugin's own screen ($hook_suffix).

## Rules
- Every PHP file but uninstall.php starts with: if ( ! defined( 'ABSPATH' ) ) { exit; }
- Input: wp_unslash() and a sanitize_*() function that fits; a nonce (wp_nonce_field / check_admin_referer / check_ajax_referer) and current_user_can() before anything is changed. Output: esc_html(), esc_attr(), esc_url(), wp_kses_post(), at the moment of output. SQL with values only through $wpdb->prepare().
- All text can be translated: __(), esc_html__(), _n(), sprintf with a translators comment, always with the text domain S written out. WordPress loads the translations itself: don't call load_plugin_textdomain(), and translate nothing before the init hook.
- No code from other servers (CDNs), no eval, no short open tags, no closing ?> at the end of a file.
- Markup is accessible (labels, headings, keyboard, focus) and responsive; CSS classes start with S.
- Author: ${authorLine(settings)}.${always(settings)}`;

export const wordpressPlugin: Kind = {
  id: "wordpress",
  label: "WordPress plugin",
  installsIn: "WordPress",
  slugify: (name) =>
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[-0-9]+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, ""),
  slugProblem: (slug) =>
    SLUG.test(slug) && slug.length >= 2 && slug.length <= 48
      ? null
      : "Use lower-case letters, digits and single dashes, starting with a letter.",
  folderName: (slug) => slug,
  // The main file may have any name.
  metaFiles: (paths) => paths.filter((p) => !p.includes("/") && p.endsWith(".php")).slice(0, 20),
  describe(folderName, files): PluginMeta {
    const main = mainFiles(files)[0];
    const php = main?.content ?? "";
    return {
      name: header(php, "Plugin Name") || folderName,
      version: header(php, "Version"),
      description: header(php, "Description"),
      slug: folderName,
      recognized: main !== undefined,
    };
  },
  check(_meta, files) {
    const [main, ...more] = mainFiles(files);
    if (!main) {
      return ["No main file: a PHP file at the top of the folder with a “Plugin Name:” header."];
    }
    const problems = early(main);
    if (!header(main.content, "Version")) problems.push(`${main.path} has no Version header.`);
    if (more.length > 0) {
      problems.push(
        `${some([main, ...more].map((f) => f.path))} each have a plugin header, so WordPress lists them as separate plugins.`,
      );
    }
    const open = unguarded(files, /\b(?:ABSPATH|WPINC|WP_UNINSTALL_PLUGIN)\b/);
    if (open.length > 0) {
      problems.push(`Anyone can open these files directly: ${some(open)}. Add the ABSPATH guard.`);
    }
    return [
      ...problems,
      ...missingIncludes(files),
      ...typedAgain(files),
      ...missingBlockFiles(files),
    ];
  },
  versions(meta, files) {
    const main = mainFiles(files)[0];
    return [
      ...versionIn(main, /^(?:[ \t]*<\?php)?[ \t/*#@]*Version\s*:\s*/im).slice(0, 1),
      ...phpVersions(files, snake(meta.slug).toUpperCase(), meta.version),
      ...versionIn(
        files.find((f) => f.path.toLowerCase() === "readme.txt"),
        /^Stable tag:\s*/im,
      ),
      // A block's own version counts when it goes along with the plugin's.
      ...files
        .filter((f) => /(^|\/)block\.json$/.test(f.path))
        .flatMap((f) => versionIn(f, /^\s*"version"\s*:\s*"/m))
        .filter((p) => p.value === meta.version),
      // So does the version of its script, or browsers keep the old one.
      ...files
        .filter((f) => /(^|\/)[\w.-]+\.asset\.php$/.test(f.path))
        .flatMap((f) => versionIn(f, /['"]version['"]\s*=>\s*['"]/))
        .filter((p) => p.value === meta.version),
    ];
  },
  slugForms: (slug) => [
    slug,
    snake(slug),
    snake(slug).toUpperCase(),
    pascalSnake(slug),
    pascal(slug),
  ],
  system: SYSTEM,
  newPrompt: ({ name, slug, request }) => `Create a new WordPress plugin.

Plugin name: ${name}
Slug (S): ${slug}
Prefix of functions, options and hooks: ${snake(slug)}
Prefix of constants (PREFIX): ${snake(slug).toUpperCase()}
Prefix of classes: ${pascalSnake(slug)}
Plugin folder: ${slug}
Main file: ${slug}.php
Version: 1.0.0

What the plugin should do and look like:
${wanted(request)}`,
  changePrompt: (o) =>
    changeRequest(
      `WordPress plugin (slug "${o.meta.slug}")`,
      o,
      "Keep the slug, the prefixes and the names of options and meta keys, so saved data still fits, and keep to the plugin's own way of doing things.",
    ),
  zipRoot: (_meta, folderName) => folderName,
  zipName: (meta, folderName) => `${folderName}-${meta.version || "1.0.0"}.zip`,
  importFolder(top, files) {
    const main = mainFiles(files)[0];
    if (!main) return null;
    // As GitHub packs it: `event-list-main`, `event-list-1.2.0`.
    const folder = top?.replace(/-(?:main|master|trunk|v?\d+(?:\.\d+)+)$/, "") ?? "";
    if (FOLDER.test(folder)) return folder;
    const own = main.path.replace(/\.php$/, "");
    return FOLDER.test(own) ? own : null;
  },
  mainFile: (files) => mainFiles(files)[0]?.path,
  ideas: [
    "An event list: a post type with date and place, a block and a shortcode that show the coming events, and a settings page for the date format.",
    "A cookie notice with accept and decline, texts and colors on a settings page, and a shortcode to open it again.",
    "Opening hours: a weekly table with exceptions for holidays, shown as a block that says whether it is open now.",
    "A reading time and a progress bar on single posts, with a setting for words per minute.",
  ],
};
