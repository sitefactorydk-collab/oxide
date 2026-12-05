import type {
  BundleField,
  BundlePreview,
  CommandError,
  InstalledBundle,
  Marketplace,
  MarketplacePlugin,
  McpServerConfig,
  Result,
  commands as RealCommands,
} from "@/bindings";

/**
 * Plugin bundles and marketplaces in the fake backend (Phase 28c): one marketplace that can
 * be "downloaded" (`acme/plugins`, called `acme-tools`) with a plugin that brings a skill and
 * a local server and asks for a token, a skill-only plugin and one Oxide can't fetch; and a
 * zip file (`…plugin.zip`) that holds a bundle. Installing makes the skills and servers in
 * the other fakes, the way `oxide-agent`'s `bundles` does.
 */
type C = typeof RealCommands;

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data: JSON.parse(JSON.stringify(data)) as T });
const fail = (message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind: "invalid", message } });

interface FakePluginDef {
  name: string;
  displayName: string;
  description: string;
  version: string;
  category: string | null;
  supported: boolean;
  whyNot: string | null;
  skills: Array<{ name: string; description: string }>;
  servers: Array<{ name: string; command: string; args: string[] }>;
  unused: string[];
  fields: BundleField[];
}

function field(over: Partial<BundleField> & { key: string; title: string }): BundleField {
  return {
    description: "",
    kind: "string",
    required: false,
    sensitive: false,
    default: null,
    options: [],
    multiple: false,
    min: null,
    max: null,
    value: null,
    saved: false,
    ...over,
  };
}

function catalogue(): FakePluginDef[] {
  return [
    {
      name: "deploy-kit",
      displayName: "Deploy Kit",
      description: "Deploys to Acme Cloud",
      version: "1.0.0",
      category: "deploy",
      supported: true,
      whyNot: null,
      skills: [{ name: "deploy", description: "Deploys the current project" }],
      servers: [{ name: "deploy-api", command: "node", args: ["server.js"] }],
      unused: ["Hooks", "Slash commands"],
      fields: [
        field({
          key: "token",
          title: "API token",
          description: "Your Acme token",
          sensitive: true,
          required: true,
        }),
        field({ key: "region", title: "Region", options: ["eu", "us"], default: "eu" }),
      ],
    },
    {
      name: "notes",
      displayName: "Notes",
      description: "Meeting notes the Acme way",
      version: "2.1.0",
      category: null,
      supported: true,
      whyNot: null,
      skills: [{ name: "meeting-notes", description: "Writes meeting notes" }],
      servers: [],
      unused: [],
      fields: [],
    },
    {
      name: "npm-thing",
      displayName: "npm-thing",
      description: "From npm",
      version: "0.1.0",
      category: null,
      supported: false,
      whyNot: "It's an npm package; Oxide doesn't install plugins from npm.",
      skills: [],
      servers: [],
      unused: [],
      fields: [],
    },
  ];
}

const FILE_PLUGIN: FakePluginDef = {
  name: "file-kit",
  displayName: "File Kit",
  description: "From a zip",
  version: "0.3.0",
  category: null,
  supported: true,
  whyNot: null,
  skills: [{ name: "file-skill", description: "A skill from a file" }],
  servers: [],
  unused: [],
  fields: [],
};

interface Installed {
  bundle: InstalledBundle;
  /** Server names in the plugin → in Oxide. */
  servers: Map<string, string>;
}

interface FakeBundleState {
  /** Marketplaces that can be added, by what the user types. */
  remote: Map<string, { name: string; owner: string; plugins: FakePluginDef[] }>;
  markets: Array<{ name: string; source: string; addedAt: number; problem: string | null }>;
  installed: Installed[];
  staged: Map<string, { def: FakePluginDef; preview: BundlePreview }>;
  offline: boolean;
  next: number;
}

let st: FakeBundleState = fresh();

function fresh(): FakeBundleState {
  return {
    remote: new Map([
      ["acme/plugins", { name: "acme-tools", owner: "Acme", plugins: catalogue() }],
    ]),
    markets: [],
    installed: [],
    staged: new Map(),
    offline: false,
    next: 1,
  };
}

export function resetFakeBundles(): void {
  st = fresh();
}

export function fakeBundleState(): FakeBundleState {
  return st;
}

/** A newer version of a plugin in the fake marketplace (after Refresh it shows Update). */
export function setFakeMarketplaceVersion(plugin: string, version: string): void {
  const def = st.remote.get("acme/plugins")?.plugins.find((p) => p.name === plugin);
  if (def) def.version = version;
}

function remoteOf(name: string) {
  const m = st.markets.find((x) => x.name === name);
  return m ? st.remote.get(m.source) : undefined;
}

function viewMarket(m: FakeBundleState["markets"][number]): Marketplace {
  const remote = st.remote.get(m.source);
  return {
    name: m.name,
    description: "Acme's plugins",
    owner: remote?.owner ?? "",
    source: m.source,
    url: `https://github.com/${m.source}`,
    plugins: (remote?.plugins ?? []).map((p): MarketplacePlugin => {
      const inst = st.installed.find((i) => i.bundle.id === `${p.name}@${m.name}`);
      return {
        name: p.name,
        displayName: p.displayName,
        description: p.description,
        version: p.version,
        category: p.category,
        author: remote?.owner ?? null,
        source: p.supported ? "In this marketplace" : "Not supported",
        supported: p.supported,
        whyNot: p.whyNot,
        installed: inst ? (inst.bundle.version ?? "") : null,
        update: inst !== undefined && inst.bundle.version !== p.version,
      };
    }),
    addedAt: m.addedAt,
    fetchedAt: m.addedAt,
    problem: m.problem,
  };
}

function stage(def: FakePluginDef, marketplace: string | null, cmds: C): Promise<BundlePreview> {
  return (async () => {
    const id = `${def.name}@${marketplace ?? "file"}`;
    const inst = st.installed.find((i) => i.bundle.id === id);
    const taken = (await cmds.mcpServers()).map((s) => s.name);
    const fields = def.fields.map((f) => {
      const saved = inst?.bundle.fields.find((o) => o.key === f.key);
      return { ...f, value: f.sensitive ? null : (saved?.value ?? null), saved: !!saved?.saved };
    });
    const preview: BundlePreview = {
      stagingId: `stage-${st.next++}`,
      id,
      name: def.name,
      displayName: def.displayName,
      version: def.version,
      description: def.description,
      author: "Acme",
      homepage: null,
      marketplace,
      skills: def.skills.map((s) => s.name),
      servers: def.servers.map((s) => {
        const name =
          inst?.servers.get(s.name) ?? (taken.includes(s.name) ? `${def.name}-${s.name}` : s.name);
        return {
          name,
          original: s.name,
          local: true,
          command: `${s.command} C:/Users/me/AppData/Roaming/dev.oxide.app/plugins/${marketplace ?? "file"}/${def.name}/${s.args.join(" ")}`,
          env: ["CLAUDE_PLUGIN_DATA", "CLAUDE_PLUGIN_ROOT", "TOKEN"],
        };
      }),
      unused: def.unused,
      warnings: [],
      fields,
      installedVersion: inst ? (inst.bundle.version ?? "") : null,
      unchanged: inst !== undefined && inst.bundle.version === def.version,
    };
    st.staged.set(preview.stagingId, { def, preview });
    return preview;
  })();
}

export function fakeBundleCommands(
  cmds: () => C,
): Pick<
  C,
  | "listMarketplaces"
  | "addMarketplace"
  | "refreshMarketplace"
  | "removeMarketplace"
  | "listBundles"
  | "previewMarketplacePlugin"
  | "previewBundleFile"
  | "previewBundleUpdate"
  | "previewBundleSettings"
  | "installBundle"
  | "discardBundle"
> {
  return {
    listMarketplaces: () => ok(st.markets.map(viewMarket)),
    addMarketplace: (source) => {
      const s = source.trim();
      const remote = st.remote.get(s);
      if (st.offline || !remote)
        return fail(`https://github.com/${s}/archive/HEAD.zip wasn't found`);
      if (!st.markets.some((m) => m.name === remote.name)) {
        st.markets.push({ name: remote.name, source: s, addedAt: Date.now(), problem: null });
      }
      const m = st.markets.find((x) => x.name === remote.name);
      return m ? ok(viewMarket(m)) : fail("the marketplace went missing");
    },
    refreshMarketplace: (name) => {
      const m = st.markets.find((x) => x.name === name);
      if (!m) return fail(`there's no marketplace “${name}”`);
      if (st.offline) {
        m.problem = "couldn't reach github.com";
        return fail(m.problem);
      }
      m.problem = null;
      return ok(viewMarket(m));
    },
    removeMarketplace: async (name) => {
      for (const i of st.installed.filter((x) => x.bundle.marketplace === name)) {
        await fakeRemoveBundle(cmds(), i.bundle.id);
      }
      st.markets = st.markets.filter((m) => m.name !== name);
      return ok(null);
    },
    listBundles: () => ok(st.installed.map((i) => i.bundle)),
    previewMarketplacePlugin: async (marketplace, plugin) => {
      const def = remoteOf(marketplace)?.plugins.find((p) => p.name === plugin);
      if (!def) return fail(`“${marketplace}” doesn't list “${plugin}”`);
      if (!def.supported) return fail(def.whyNot ?? "Not supported");
      return ok(await stage(def, marketplace, cmds()));
    },
    previewBundleFile: async (path) => {
      if (!/plugin\.zip$/i.test(path)) return ok(null);
      return ok(await stage(FILE_PLUGIN, null, cmds()));
    },
    previewBundleUpdate: async (id) => {
      const inst = st.installed.find((i) => i.bundle.id === id);
      if (!inst) return fail(`there's no plugin “${id}”`);
      const market = inst.bundle.marketplace;
      if (!market)
        return fail("It was installed from a file: drop the newer file on the Plugins page.");
      const def = remoteOf(market)?.plugins.find((p) => p.name === inst.bundle.name);
      if (!def) return fail("the marketplace no longer lists it");
      return ok(await stage(def, market, cmds()));
    },
    previewBundleSettings: async (id) => {
      const inst = st.installed.find((i) => i.bundle.id === id);
      if (!inst) return fail(`there's no plugin “${id}”`);
      const market = inst.bundle.marketplace;
      const def =
        (market ? remoteOf(market)?.plugins.find((p) => p.name === inst.bundle.name) : null) ??
        FILE_PLUGIN;
      const preview = await stage({ ...def, version: inst.bundle.version ?? "" }, market, cmds());
      return ok({ ...preview, unchanged: false });
    },
    installBundle: async (install) => {
      const staged = st.staged.get(install.stagingId);
      if (!staged) return fail("This preview has expired; open the plugin again.");
      const { def, preview } = staged;
      for (const f of preview.fields) {
        const v = (install.values[f.key] ?? "").trim();
        if (f.required && !v && !f.default && !(f.sensitive && f.saved)) {
          return fail(`Fill in “${f.title}” first.`);
        }
      }
      st.staged.delete(install.stagingId);
      const c = cmds();
      const old = st.installed.find((i) => i.bundle.id === preview.id);
      if (old) {
        for (const s of old.bundle.skills) await c.removeSkill(s);
      }
      const skills: string[] = [];
      for (const s of def.skills) {
        const r = await c.createSkill({
          name: s.name,
          description: s.description,
          body: "From a plugin.",
        });
        if (r.status === "ok") skills.push(r.data.folder);
      }
      const servers = new Map<string, string>();
      for (const s of preview.servers) {
        const config: McpServerConfig = {
          name: s.name,
          transport: "stdio",
          command: "node",
          args: ["server.js"],
          env: {},
          url: "",
          headers: {},
          enabled: true,
        };
        const replace = old?.servers.get(s.original) ?? null;
        await c.mcpSaveServer(config, replace);
        servers.set(s.original, s.name);
      }
      const now = Date.now();
      const bundle: InstalledBundle = {
        id: preview.id,
        name: def.name,
        displayName: def.displayName,
        version: preview.version,
        description: def.description,
        author: "Acme",
        homepage: null,
        marketplace: preview.marketplace,
        enabled: old?.bundle.enabled ?? true,
        skills,
        servers: [...servers.values()],
        unused: def.unused,
        fields: preview.fields.map((f) => {
          const v = (install.values[f.key] ?? "").trim();
          return f.sensitive
            ? { ...f, value: null, saved: f.saved || !!v }
            : { ...f, value: v || null };
        }),
        path: `C:/Users/me/AppData/Roaming/dev.oxide.app/plugins/${preview.marketplace ?? "file"}/${def.name}`,
        installedAt: old?.bundle.installedAt ?? now,
        updatedAt: now,
      };
      st.installed = st.installed.filter((i) => i !== old);
      st.installed.push({ bundle, servers });
      return ok(bundle);
    },
    discardBundle: (stagingId) => {
      st.staged.delete(stagingId);
      return ok(null);
    },
  };
}

/** For the fake Plugins list and its switches. */
export async function fakeSetBundleEnabled(
  cmds: C,
  id: string,
  enabled: boolean,
): Promise<boolean> {
  const inst = st.installed.find((i) => i.bundle.id === id);
  if (!inst) return false;
  inst.bundle = { ...inst.bundle, enabled };
  for (const s of inst.bundle.skills) await cmds.setSkillEnabled(s, enabled);
  for (const s of inst.bundle.servers) await cmds.mcpSetEnabled(s, enabled);
  return true;
}

export async function fakeRemoveBundle(cmds: C, id: string): Promise<boolean> {
  const inst = st.installed.find((i) => i.bundle.id === id);
  if (!inst) return false;
  for (const s of inst.bundle.skills) await cmds.removeSkill(s);
  for (const s of inst.bundle.servers) await cmds.mcpRemoveServer(s);
  st.installed = st.installed.filter((i) => i !== inst);
  return true;
}
