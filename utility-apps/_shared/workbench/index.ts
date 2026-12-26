/**
 * The workbench of the apps that make plugins: a browser of the plugins in the app's folder,
 * and an editor with the plugin's files, its code and an AI panel that changes it from a
 * request and screenshots. An app says what it makes in a `Platform` and renders `Workbench`.
 *
 * The files are kept once, in `utility-apps/_shared/workbench/`; `builtin.rs` puts them into
 * each app as `workbench/`, so a clone is complete.
 */
export { Workbench } from "./Workbench";
export { bare, tight } from "./php";
export { phpVersions, versionIn } from "./versions";
export type { Kind, Platform, PluginFile, PluginMeta, Settings, VersionPlace } from "./types";
