/**
 * The Plugins page's query key, import-free so the connector, extension and skill mutations
 * can refresh the list too (the page may have no row of that kind mounted to notice).
 */
export const pluginKeys = { list: ["plugins"] as const };
