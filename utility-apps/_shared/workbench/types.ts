import type { LucideIcon } from "lucide-react";

/** The user's defaults, kept in the app's storage. */
export interface Settings {
  author: string;
  authorEmail: string;
  authorUrl: string;
  /** The category (SP Page Builder) or widget category (Elementor) new items go into. */
  category: string;
  /** SP Page Builder: the PHP vendor namespace (`C10`); Elementor: unused. */
  vendor: string;
  /** Added to every request to the model. */
  instructions: string;
  /** Let the model think before it plans a change (better plans, slower with local models). */
  thinkPlan: boolean;
  /** Let the model think before it writes or edits each file (usually not needed). */
  thinkFiles: boolean;
  /** Show the plan and wait for a yes before any file is written. */
  askPlan: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  author: "",
  authorEmail: "",
  authorUrl: "",
  category: "",
  vendor: "",
  instructions: "",
  thinkPlan: true,
  thinkFiles: false,
  askPlan: false,
};

/** A text file of a plugin (`content`), or a binary one (`content: null`). */
export interface PluginFile {
  path: string;
  content: string | null;
  size: number;
}

/** What the browser shows of a plugin. */
export interface PluginMeta {
  name: string;
  version: string;
  description: string;
  /** The plugin's slug (element name, text domain), from its files or its folder. */
  slug: string;
  /** It looks like a plugin of this kind. */
  recognized: boolean;
}

/** A place in a plugin's files that has its version number. */
export interface VersionPlace {
  path: string;
  value: string;
  /** Where the number begins in the file's text. */
  at: number;
}

/** One kind of plugin: how it is named, checked, packed, and what the model is told. */
export interface Kind {
  id: string;
  /** What it is (“Joomla module”); shown when an app makes several kinds. */
  label: string;
  /** The ZIP installs in … (“Joomla”, “WordPress”). */
  installsIn: string;
  /** A slug from a name (`c10faq`, `c10-faq`); empty when the name has no usable letters. */
  slugify(name: string): string;
  /** Why a slug isn't usable, or null. */
  slugProblem(slug: string): string | null;
  /** The plugin's folder name for a slug (`plg_sppagebuilder_c10faq`, `c10-faq`). */
  folderName(slug: string): string;
  /** The files (paths inside the plugin, up to three levels deep) worth reading to describe
   * it in the browser. */
  metaFiles(paths: string[]): string[];
  /** The plugin's name, version, slug … from those files. */
  describe(folderName: string, files: PluginFile[]): PluginMeta;
  /** Problems an installer or the page builder would trip on. */
  check(meta: PluginMeta, files: PluginFile[]): string[];
  /** Every place that has the plugin's own version number. */
  versions(meta: PluginMeta, files: PluginFile[]): VersionPlace[];
  /** The forms of a slug used in identifiers, replaced one for one when cloning. */
  slugForms(slug: string): string[];
  /** Instructions for the model. */
  system(settings: Settings): string;
  /** The request for a new plugin. */
  newPrompt(o: { name: string; slug: string; request: string; settings: Settings }): string;
  /** The request to change a plugin. */
  changePrompt(o: { meta: PluginMeta; files: PluginFile[]; request: string }): string;
  /** The folder inside the ZIP and the ZIP's name. */
  zipRoot(meta: PluginMeta, folderName: string): string;
  zipName(meta: PluginMeta, folderName: string): string;
  /** The folder an imported plugin goes into (from the ZIP's top folder and files), or null
   * when it isn't of this kind. */
  importFolder(topFolder: string | null, files: PluginFile[]): string | null;
  /** Ideas shown under the new-plugin request. */
  ideas: string[];
}

/** What an app makes. */
export interface Platform {
  Icon: LucideIcon;
  /** “addon” / “widget”. */
  noun: string;
  nounPlural: string;
  /** The kinds it makes. A plugin is of the first kind that recognizes it. */
  kinds: [Kind, ...Kind[]];
  /** Labels of the settings that differ between the platforms; null: not used. */
  categoryLabel: string | null;
  categoryHelp: string;
  vendorLabel: string | null;
}

/** A plugin in the app's folder. */
export interface Item {
  folderName: string;
  kind: Kind;
  meta: PluginMeta;
  /** When one of its files last changed (null: unknown). */
  modified: number | null;
}

/** What was asked for and done, as the AI panel lists it. */
export interface LogEntry {
  at: number;
  request: string;
  summary: string;
  changed: string[];
  /** The checkpoint made just before it. */
  checkpoint?: string;
}

/** One file before and after a change (`null`: it wasn't there). */
export interface Change {
  path: string;
  before: string | null;
  after: string | null;
}

/** “an addon”, “a widget”. */
export const withArticle = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
