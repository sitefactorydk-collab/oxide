import type {
  CatalogueItem,
  CataloguePage,
  CommandError,
  McpServerConfig,
  RegistryAdd,
  RegistryPlan,
  RegistryRef,
  RegistryServer,
  Result,
  commands as RealCommands,
} from "@/bindings";
import { fakeMcpAdd, fakeMcpState } from "./fakeMcp";

/**
 * The connector catalogue in the fake backend: a small registry (two suggested servers and a
 * few others), paging of two, an offline switch, and adding that builds config entries the
 * way `oxide-mcp`'s `registry::build` does for these shapes.
 */
type C = typeof RealCommands;

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data: JSON.parse(JSON.stringify(data)) as T });
const fail = (message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind: "invalid", message } });

function server(over: Partial<RegistryServer> & { name: string }): RegistryServer {
  return {
    title: null,
    description: "",
    version: "1.0.0",
    websiteUrl: null,
    repositoryUrl: null,
    icon: null,
    status: "active",
    publishedAt: null,
    updatedAt: null,
    options: [],
    ...over,
  };
}

const LEARN = server({
  name: "com.microsoft/microsoft-learn-mcp",
  title: "Microsoft Learn",
  description: "Search Microsoft docs",
  options: [
    {
      id: "remote:0",
      kind: "remote",
      label: "Hosted · learn.microsoft.com",
      identifier: "https://learn.microsoft.com/api/mcp",
      whyNot: null,
      fields: [],
    },
  ],
});

const CONTEXT7 = server({
  name: "io.github.upstash/context7",
  title: "Context7",
  description: "Up-to-date library docs",
  version: "4.9.2",
  options: [
    {
      id: "package:0",
      kind: "npm",
      label: "npm · @upstash/context7-mcp 4.9.2",
      identifier: "@upstash/context7-mcp",
      whyNot: null,
      fields: [
        {
          key: "env:CONTEXT7_API_KEY",
          target: "env",
          label: "CONTEXT7_API_KEY",
          description: "Your API key",
          required: true,
          secret: true,
          default: null,
          choices: [],
          format: null,
        },
        {
          key: "env:MODE",
          target: "env",
          label: "MODE",
          description: "",
          required: false,
          secret: false,
          default: "fast",
          choices: ["fast", "full"],
          format: null,
        },
      ],
    },
    {
      id: "package:1",
      kind: "unsupported",
      label: "Extension · context7.mcpb",
      identifier: "https://example.com/context7.mcpb",
      whyNot: "A desktop extension (.mcpb). Download it and add it with Add → Upload a file.",
      fields: [],
    },
  ],
});

function registryOnly(n: number): RegistryServer {
  return server({
    name: `io.github.someone/weather-${n}`,
    description: `Weather number ${n}`,
    options: [
      {
        id: "package:0",
        kind: "pypi",
        label: `PyPI · weather-${n} 1.0.0`,
        identifier: `weather-${n}`,
        whyNot: null,
        fields: [],
      },
    ],
  });
}

interface FakeCatalogue {
  suggested: RegistryServer[];
  registry: RegistryServer[];
  /** The latest version per registry name (for updates). */
  latest: Map<string, string>;
  refs: Map<string, RegistryRef>;
  secrets: Map<string, string[]>;
  oauth: Map<string, string>;
  offline: boolean;
  added: RegistryAdd[];
  searches: string[];
}

let cat: FakeCatalogue;

export function resetFakeCatalogue(): void {
  cat = {
    suggested: [LEARN, CONTEXT7],
    registry: [LEARN, CONTEXT7, registryOnly(1), registryOnly(2), registryOnly(3)],
    latest: new Map(),
    refs: new Map(),
    secrets: new Map(),
    oauth: new Map(),
    offline: false,
    added: [],
    searches: [],
  };
}
resetFakeCatalogue();

export function fakeCatalogueState(): FakeCatalogue {
  return cat;
}

/** A connector added from the registry (for the Plugins list). */
export function fakeRegistryRef(server: string): RegistryRef | null {
  return cat.refs.get(server) ?? null;
}

/** Pretends `server` was added from the registry at `version`, with these secrets saved. */
export function fakeRegistryConnector(
  server: string,
  ref: RegistryRef,
  savedSecrets: string[] = [],
): void {
  cat.refs.set(server, ref);
  cat.secrets.set(server, savedSecrets);
}

function item(s: RegistryServer): CatalogueItem {
  const version = cat.latest.get(s.name) ?? s.version;
  return {
    server: { ...s, version },
    suggested: cat.suggested.some((x) => x.name === s.name)
      ? { category: "Docs and search", why: `Why ${s.title ?? s.name}` }
      : null,
    addedAs: [...cat.refs.entries()].filter(([, r]) => r.name === s.name).map(([n]) => n),
  };
}

function page(items: CatalogueItem[], nextCursor: string | null): CataloguePage {
  return {
    items,
    nextCursor,
    offline: cat.offline,
    fetchedAt: cat.offline ? Date.now() - 3 * 3_600_000 : Date.now(),
    missing: [],
  };
}

function find(name: string): RegistryServer | undefined {
  return cat.registry.find((s) => s.name === name);
}

function build(add: RegistryAdd): { config: McpServerConfig; plan: RegistryPlan } | string {
  const s = find(add.registryName);
  const o = s?.options.find((x) => x.id === add.option);
  if (!s || !o) return "That way of adding the server isn’t listed anymore.";
  if (o.whyNot) return o.whyNot;
  const saved = add.replace ? (cat.secrets.get(add.replace) ?? []) : [];
  const missing: string[] = [];
  const env: Record<string, string> = {};
  for (const f of o.fields) {
    const v = (add.values[f.key] ?? "").trim() || f.default || "";
    const name = f.key.replace(/^env:/, "");
    if (f.secret && (v || saved.includes(f.key))) env[name] = `\${oxide-secret:${f.key}}`;
    else if (v) env[name] = v;
    else if (f.required) missing.push(f.label);
  }
  const version = cat.latest.get(s.name) ?? s.version;
  const remote = o.kind === "remote";
  const config: McpServerConfig = {
    name: add.name,
    transport: remote ? "http" : "stdio",
    command: remote ? "" : o.kind === "npm" ? "npx" : "uvx",
    args: remote ? [] : [...(o.kind === "npm" ? ["-y"] : []), `${o.identifier}@${version}`],
    env,
    url: remote ? o.identifier : "",
    headers: {},
    enabled: true,
  };
  return {
    config,
    plan: {
      name: add.name,
      kind: o.kind,
      commandLine: remote ? null : [config.command, ...config.args].join(" "),
      env: Object.keys(env),
      url: remote ? o.identifier : null,
      headers: [],
      secrets: o.fields.filter((f) => f.secret).map((f) => f.label),
      needsConsent: !remote,
      missing,
    },
  };
}

export const fakeCatalogueCommands: Pick<
  C,
  | "catalogueSuggested"
  | "catalogueSearch"
  | "catalogueServer"
  | "cataloguePlan"
  | "catalogueAdd"
  | "catalogueConnector"
  | "catalogueUpdates"
  | "mcpOauthClient"
  | "mcpSetOauthClient"
> = {
  catalogueSuggested: () => ok(page(cat.suggested.map(item), null)),
  catalogueSearch: (query, cursor) => {
    cat.searches.push(query);
    const all = cat.registry.filter((s) => s.name.includes(query));
    const start = cursor ? Number(cursor) : 0;
    const next = start + 2 < all.length ? String(start + 2) : null;
    return ok(page(all.slice(start, start + 2).map(item), next));
  },
  catalogueServer: (name) => {
    const s = find(name);
    return s ? ok(item(s)) : fail("The MCP Registry doesn't list that server.");
  },
  cataloguePlan: (add) => {
    const b = build(add);
    return typeof b === "string" ? fail(b) : ok(b.plan);
  },
  catalogueAdd: (add) => {
    const b = build(add);
    if (typeof b === "string") return fail(b);
    if (b.plan.missing[0]) return fail(`Fill in “${b.plan.missing[0]}” first.`);
    const taken = fakeMcpState().configs.some((c) => c.name === add.name && c.name !== add.replace);
    if (taken) return fail(`There's already a connector called "${add.name}"; pick another name.`);
    cat.added.push(add);
    if (add.replace && add.replace !== add.name) {
      cat.refs.delete(add.replace);
      cat.secrets.delete(add.replace);
    }
    const s = find(add.registryName);
    cat.refs.set(add.name, {
      name: add.registryName,
      version: cat.latest.get(add.registryName) ?? s?.version ?? "",
      option: add.option,
      values: Object.fromEntries(
        Object.entries(add.values).filter(
          ([k, v]) => v && !s?.options.some((o) => o.fields.some((f) => f.key === k && f.secret)),
        ),
      ),
    });
    cat.secrets.set(
      add.name,
      Object.entries(b.config.env)
        .filter(([, v]) => v?.startsWith("${oxide-secret:") === true)
        .map(([k]) => `env:${k}`),
    );
    fakeMcpAdd(b.config, add.start, add.replace);
    return ok(null);
  },
  catalogueConnector: (server) => {
    const reference = cat.refs.get(server);
    return reference
      ? ok({ server, reference, savedSecrets: cat.secrets.get(server) ?? [] })
      : fail(`“${server}” wasn’t added from the MCP Registry`);
  },
  catalogueUpdates: () =>
    ok(
      [...cat.refs.entries()].flatMap(([server, r]) => {
        const latest = cat.latest.get(r.name);
        return latest && latest !== r.version
          ? [{ server, registryName: r.name, current: r.version, latest }]
          : [];
      }),
    ),
  mcpOauthClient: (name) => Promise.resolve(cat.oauth.get(name) ?? null),
  mcpSetOauthClient: (name, clientId) => {
    if (clientId) cat.oauth.set(name, clientId);
    else cat.oauth.delete(name);
    return ok(null);
  },
};
