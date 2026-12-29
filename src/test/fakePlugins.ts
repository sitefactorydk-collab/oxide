import type {
  AppSettings,
  ChromeStatus,
  CommandError,
  Extension,
  McpServerState,
  PluginEntry,
  PluginStatus,
  Result,
  Skill,
  commands as RealCommands,
} from "@/bindings";
import { fakeBundleState, fakeRemoveBundle, fakeSetBundleEnabled } from "./fakeBundles";
import { fakeRegistryRef } from "./fakeCatalogue";

/**
 * The Plugins page in the fake backend: the list is built from the other fakes (servers,
 * extensions, skills, settings, Chrome) the way `oxide-agent`'s `plugins::build` does, and
 * the switches and Remove go to their commands.
 */
type C = typeof RealCommands;

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data });
const fail = (message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind: "invalid", message } });

function data<T>(r: Result<T, CommandError>): T {
  if (r.status === "error") throw new Error(r.error.message);
  return r.data;
}

const BUILT_INS = ["chrome", "browser", "computer", "web-search"] as const;
type BuiltIn = (typeof BUILT_INS)[number];

function parse(id: string): { kind: string; name: string } | null {
  const i = id.indexOf(":");
  if (i <= 0 || i === id.length - 1) return null;
  return { kind: id.slice(0, i), name: id.slice(i + 1) };
}

function base(id: string): Omit<PluginEntry, "kind" | "source" | "name" | "status" | "enabled"> {
  return {
    id,
    description: "",
    note: null,
    problem: null,
    tools: 0,
    toolNames: [],
    icon: null,
    settings: null,
    server: null,
    folder: null,
    canToggle: true,
    removable: true,
    registry: null,
    bundle: null,
  };
}

/** Marks a bundle's parts and puts a row for each bundle before the skills. */
function withBundles(list: PluginEntry[]): PluginEntry[] {
  const installed = fakeBundleState().installed.map((i) => i.bundle);
  const out = list.map((e) => {
    const owner = installed.find((b) =>
      e.kind === "connector"
        ? b.servers.includes(e.server ?? "")
        : e.kind === "skill" && b.skills.includes(e.folder ?? ""),
    );
    return owner ? { ...e, bundle: `bundle:${owner.id}`, removable: false } : e;
  });
  const rows = installed.map((b): PluginEntry => {
    const id = `bundle:${b.id}`;
    const parts = out.filter((p) => p.bundle === id);
    const skills = parts.filter((p) => p.kind === "skill").length;
    const servers = parts.filter((p) => p.kind === "connector").length;
    const note = [
      b.version ? `Version ${b.version}` : null,
      skills ? `${skills} skill${skills === 1 ? "" : "s"}` : null,
      servers ? `${servers} connector${servers === 1 ? "" : "s"}` : null,
    ].filter(Boolean);
    return {
      ...base(id),
      kind: "bundle",
      source: "bundle",
      name: b.displayName,
      description: b.description,
      enabled: b.enabled,
      status: !b.enabled
        ? "off"
        : parts.some((p) => p.status === "starting")
          ? "starting"
          : "ready",
      note: note.length ? note.join(" · ") : null,
      tools: parts.reduce((n, p) => n + p.tools, 0),
      toolNames: parts.flatMap((p) => [p.name, ...p.toolNames]),
    };
  });
  const at = out.findIndex((e) => e.kind === "skill");
  const i = at < 0 ? out.length : at;
  return [...out.slice(0, i), ...rows, ...out.slice(i)];
}

function serverStatus(s: McpServerState): [PluginStatus, string | null] {
  switch (s.status) {
    case "running":
      return ["ready", null];
    case "starting":
      return ["starting", null];
    case "error":
      return ["failed", s.error ?? "The server stopped with an error."];
    case "needsAuth":
      return ["needsSignIn", s.error ?? "Sign in to connect."];
    case "needsTrust":
      return [
        "needsTrust",
        s.trustChanged
          ? "Its command changed since you last allowed it."
          : "Oxide hasn’t run this command before.",
      ];
    default:
      return ["off", null];
  }
}

function connector(s: McpServerState, names: Map<string, string[]>): PluginEntry {
  const [status, problem] = serverStatus(s);
  const running = s.status === "running";
  const toolNames = running ? (names.get(s.name) ?? []) : [];
  return {
    ...base(`connector:${s.name}`),
    kind: "connector",
    source: s.transport === "http" ? "remote" : "local",
    name: s.name,
    description: s.summary,
    enabled: s.status !== "disabled",
    status,
    problem,
    note:
      running && s.serverName
        ? `${s.serverName}${s.serverVersion ? ` ${s.serverVersion}` : ""}`
        : null,
    tools: running ? Math.max(s.tools, toolNames.length) : 0,
    toolNames,
    server: s.name,
    registry: fakeRegistryRef(s.name),
  };
}

function extension(
  e: Extension,
  server: McpServerState | undefined,
  names: Map<string, string[]>,
): PluginEntry {
  let status: PluginStatus = "off";
  let problem: string | null = null;
  if (e.enabled) {
    if (e.status === "needsSetup") {
      status = "needsSetup";
      problem = e.problem ?? "A required setting is missing.";
    } else if (e.status !== "ready") {
      status = "failed";
      problem = e.problem ?? "It can’t be used on this computer.";
    } else if (server) {
      const [st, p] = serverStatus(server);
      [status, problem] = st === "off" ? ["starting", null] : [st, p ?? e.problem];
    } else {
      status = "starting";
    }
  }
  let toolNames = server?.status === "running" ? (names.get(server.name) ?? []) : [];
  if (toolNames.length === 0) toolNames = e.info?.tools.map((t) => t.name) ?? [];
  return {
    ...base(`extension:${e.name}`),
    kind: "extension",
    source: "extension",
    name: e.info?.displayName ?? e.name,
    description: e.info?.description ?? "",
    enabled: e.enabled,
    status,
    problem,
    note: e.version ? `Version ${e.version}` : null,
    tools: Math.max(server?.status === "running" ? server.tools : 0, toolNames.length),
    toolNames,
    icon: e.info?.icon ?? null,
    server: server?.name ?? null,
  };
}

function skill(s: Skill): PluginEntry {
  const status: PluginStatus = !s.enabled ? "off" : s.problem ? "failed" : "ready";
  return {
    ...base(`skill:${s.folder}`),
    kind: "skill",
    source: s.builtIn ? "included" : "skill",
    removable: !s.builtIn,
    name: s.name,
    description: s.description,
    enabled: s.enabled,
    status,
    problem: s.enabled ? s.problem : null,
    note:
      [s.replacesBuiltIn && "Your version", s.enabled && s.always && "Always included"]
        .filter(Boolean)
        .join(" · ") || null,
    folder: s.folder,
  };
}

function builtIn(
  which: BuiltIn,
  settings: AppSettings,
  chrome: ChromeStatus,
  computerSupported: boolean,
): PluginEntry {
  const entry = {
    ...base(`builtIn:${which}`),
    kind: "builtIn" as const,
    source: "included" as const,
    settings: which,
    removable: false,
    canToggle: which !== "web-search",
  };
  switch (which) {
    case "chrome": {
      const on = settings.capabilities.chrome !== "off";
      let status: PluginStatus = "off";
      let note: string | null = null;
      let problem: string | null = null;
      if (on) {
        if (chrome.error) [status, problem] = ["failed", chrome.error];
        else if (chrome.connected) [status, note] = ["ready", `Connected: ${chrome.connected}`];
        else if (chrome.paired.length === 0) {
          status = "needsSetup";
          problem = "Pair your Chrome with Oxide’s extension in Settings → Chrome.";
        } else [status, note] = ["waiting", "Waiting for Chrome"];
      }
      return {
        ...entry,
        name: "Chrome",
        description:
          "Your own Chrome, with your sign-ins, through Oxide’s extension: models open, read and click in its tabs.",
        enabled: on,
        status,
        note,
        problem,
      };
    }
    case "browser":
      return {
        ...entry,
        name: "Browser agent",
        description:
          "A browser of Oxide’s own for each chat (Browser-Use and Playwright), for reading pages and whole browsing tasks.",
        enabled: settings.capabilities.browser !== "off",
        status: settings.capabilities.browser !== "off" ? "ready" : "off",
      };
    case "computer": {
      const on = settings.capabilities.computer !== "off";
      return {
        ...entry,
        name: "Computer use",
        description:
          "Lets models see your screen and use the mouse and keyboard. Each chat asks first, and so does each app it uses.",
        enabled: on,
        status: !on ? "off" : computerSupported ? "ready" : "failed",
        problem:
          on && !computerSupported ? "Computer use isn’t available on this computer yet." : null,
      };
    }
    case "web-search": {
      const ws = settings.webSearch;
      const service = { none: null, brave: "Brave Search", tavily: "Tavily", searxng: "SearXNG" }[
        ws.provider
      ];
      const on = service !== null || ws.anthropicNative;
      return {
        ...entry,
        name: "Web search",
        description:
          "Search the web and read pages, through the service picked in Settings → Web search.",
        enabled: on,
        status: on ? "ready" : "off",
        note: service ?? (ws.anthropicNative ? "Anthropic models only" : null),
      };
    }
  }
}

export function fakePluginCommands(
  cmds: () => C,
): Pick<C, "listPlugins" | "setPluginEnabled" | "removePlugin"> {
  return {
    listPlugins: async () => {
      const c = cmds();
      const servers = await c.mcpServers();
      const names = new Map<string, string[]>();
      for (const s of servers.filter((x) => x.status === "running")) {
        const lists = await c.mcpServerLists(s.name);
        names.set(
          s.name,
          lists.tools.map((t) => t.name),
        );
      }
      const extensions = data(await c.listExtensions());
      const skills = data(await c.listSkills());
      const settings = data(await c.getSettings());
      const chrome = data(await c.chromeStatus());
      const computer = data(await c.computerStatus());
      const list: PluginEntry[] = withBundles([
        ...servers.filter((s) => s.extension === null).map((s) => connector(s, names)),
        ...[...extensions]
          .sort((a, b) =>
            (a.info?.displayName ?? a.name)
              .toLowerCase()
              .localeCompare((b.info?.displayName ?? b.name).toLowerCase()),
          )
          .map((e) =>
            extension(
              e,
              servers.find((s) => s.name === e.name),
              names,
            ),
          ),
        ...skills.map(skill),
      ]).concat(BUILT_INS.map((b) => builtIn(b, settings, chrome, computer.supported)));
      return ok(list);
    },
    setPluginEnabled: async (id, enabled) => {
      const c = cmds();
      const t = parse(id);
      if (!t) return fail(`“${id}” isn't a plugin`);
      switch (t.kind) {
        case "connector":
          return c.mcpSetEnabled(t.name, enabled);
        case "extension":
          return c.setExtensionEnabled(t.name, enabled);
        case "skill":
          return c.setSkillEnabled(t.name, enabled);
        case "bundle":
          return (await fakeSetBundleEnabled(c, t.name, enabled))
            ? ok(null)
            : fail(`there's no plugin “${t.name}”`);
        case "builtIn": {
          const s = data(await c.getSettings());
          let next: AppSettings;
          const level = enabled ? ("on" as const) : ("off" as const);
          if (t.name === "chrome")
            next = { ...s, capabilities: { ...s.capabilities, chrome: level } };
          else if (t.name === "browser") {
            next = { ...s, capabilities: { ...s.capabilities, browser: level } };
          } else if (t.name === "computer") {
            next = { ...s, capabilities: { ...s.capabilities, computer: level } };
          } else if (t.name === "web-search") {
            return fail(
              "Web search is set up in Settings → Web search: pick a search service there.",
            );
          } else return fail(`there's no built-in tool called “${t.name}”`);
          const saved = await c.saveSettings(next);
          return saved.status === "ok" ? ok(null) : saved;
        }
        default:
          return fail(`“${id}” isn't a plugin`);
      }
    },
    removePlugin: async (id) => {
      const c = cmds();
      const t = parse(id);
      if (!t) return fail(`“${id}” isn't a plugin`);
      const part = fakeBundleState().installed.find((i) =>
        t.kind === "connector"
          ? i.bundle.servers.includes(t.name)
          : t.kind === "skill" && i.bundle.skills.includes(t.name),
      );
      if (part) {
        return fail(
          `It came with the plugin “${part.bundle.displayName}”: remove the plugin instead, or turn this part off.`,
        );
      }
      switch (t.kind) {
        case "bundle":
          return (await fakeRemoveBundle(c, t.name))
            ? ok(null)
            : fail(`there's no plugin “${t.name}”`);
        case "connector":
          return c.mcpRemoveServer(t.name);
        case "extension":
          return c.uninstallExtension(t.name);
        case "skill":
          return c.removeSkill(t.name);
        case "builtIn":
          return fail(
            "Built-in tools come with Oxide and can’t be removed. Turn them off instead.",
          );
        default:
          return fail(`“${id}” isn't a plugin`);
      }
    },
  };
}
