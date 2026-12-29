import type {
  AppFile,
  AppImportPreview,
  CheckpointChange,
  CommandError,
  GitFolder,
  GitHubAccount,
  GitHubKeyHit,
  GitHubLink,
  GitHubStatus,
  Result,
  commands as RealCommands,
} from "@/bindings";
import { fakeCheckpoint, fakeGames } from "./fakeGames";
import { fakeAppCommands, fakeApps, fakeBundle, fakeManifest, replaceDraftFiles } from "./fakeApps";

/**
 * GitHub in the fake backend (Phase 29): accounts (the device flow approves after
 * `pollsBeforeApproval` polls; the token `ghp_good` signs in as `octo`), repositories as
 * path → content maps with a head commit, and each app's link with the content it last
 * synced. Like `oxide-agent`'s `apps::github`, a push refuses when GitHub moved (unless on
 * top) and stops for things that look like keys; a pull writes the draft as a checkpoint.
 */
type C = typeof RealCommands;

interface FakeRepo {
  private: boolean;
  branch: string;
  head: string;
  files: Record<string, string>;
  /** Commits, oldest first: [sha, parent]. */
  history: Array<[string, string | null]>;
}

interface FakeGitHubState {
  accounts: GitHubAccount[];
  pollsBeforeApproval: number;
  polls: number;
  repos: Map<string, FakeRepo>;
  links: Map<string, { link: GitHubLink; files: Record<string, string> }>;
  pushes: Array<{ appId: string; message: string; files: string[]; onTop: boolean }>;
  imports: Map<string, { owner: string; repo: string; account: string }>;
  /** GitHub can't be reached. */
  offline: boolean;
  /** What is in projects' linked folders, by path. */
  folders: Map<string, FakeFolder>;
}

interface FakeFolder {
  files: Record<string, string>;
  git?: GitFolder;
  missing?: boolean;
  /** The files before the last pull, and what was synced then. */
  undo?: {
    at: number;
    files: Record<string, string>;
    synced: Record<string, string>;
    head: string | null;
  };
}

let g: FakeGitHubState;
let seq = 0;

export function resetFakeGitHub(): void {
  g = {
    accounts: [],
    pollsBeforeApproval: 1,
    polls: 0,
    repos: new Map(),
    links: new Map(),
    pushes: [],
    imports: new Map(),
    offline: false,
    folders: new Map(),
  };
}
resetFakeGitHub();

export function fakeGitHub(): FakeGitHubState {
  return g;
}

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data: JSON.parse(JSON.stringify(data)) as T });
const fail = (message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind: "invalid", message } });

const newSha = () => `${(++seq).toString(16).padStart(7, "0")}${"0".repeat(33)}`;

export function fakeAccount(login: string): GitHubAccount {
  return {
    login,
    name: `${login} name`,
    avatarUrl: null,
    kind: "device",
    addedAt: Date.now(),
  };
}

/** Adds a repository (as on GitHub). */
export function addFakeRepo(full: string, files: Record<string, string>, priv = false): string {
  const head = newSha();
  g.repos.set(full, {
    private: priv,
    branch: "main",
    head,
    files: { ...files },
    history: [[head, null]],
  });
  return head;
}

/** A commit made on GitHub (`null` deletes the file). */
export function editOnGitHub(full: string, changes: Record<string, string | null>): string {
  const r = g.repos.get(full);
  if (!r) throw new Error(`no repo ${full}`);
  for (const [p, c] of Object.entries(changes)) {
    if (c === null) delete r.files[p];
    else r.files[p] = c;
  }
  const sha = newSha();
  r.history.push([sha, r.head]);
  r.head = sha;
  return sha;
}

/** The game behind an id like `game:game-1`. */
const gameOf = (id: string) =>
  id.startsWith("game:") ? fakeGames().games.find((x) => x.id === id.slice(5)) : undefined;

/** The folder behind an id like `project:p1/C:\\Sites\\x` (here the key is the path). */
const folderOf = (id: string) => {
  const path = /^project:[^/]+\/(.*)$/s.exec(id)?.[1];
  if (path === undefined) return undefined;
  const f = g.folders.get(path) ?? { files: {} };
  g.folders.set(path, f);
  return f;
};
const secret = (p: string) => p.endsWith("configuration.php");

const hidden = (p: string) => p.split("/").some((s) => s.startsWith("."));

function readme(name: string, full: string): string {
  return `# ${name}\n\nAn Oxide Utility App. Import it: ${full}\n`;
}

/** The app's files as a push sends them. */
function localTree(appId: string, link: GitHubLink | null): Record<string, string> | null {
  const game = gameOf(appId);
  if (game) {
    const files = [...fakeGames().files].filter(([p]) => !hidden(p) && !p.startsWith("big/"));
    return {
      "README.md": `# ${game.title}\n`,
      ...Object.fromEntries(files.map(([p, c]) => [p, c ?? "(binary)"])),
    };
  }
  const folder = folderOf(appId);
  if (folder) {
    // A README that is only on GitHub stays there: it isn't a deleted file.
    const own = g.links.get(appId)?.files["README.md"];
    return Object.fromEntries([
      ...(own === undefined ? [] : [["README.md", own]]),
      ...Object.entries(folder.files).filter(([p]) => !hidden(p) && !secret(p)),
    ]) as Record<string, string>;
  }
  const a = fakeApps();
  const b = a.drafts.get(appId) ?? a.apps.get(appId);
  if (!b) return null;
  const out: Record<string, string> = {};
  for (const f of b.files) if (!hidden(f.path)) out[f.path] = f.content;
  if (!("README.md" in out)) {
    out["README.md"] = readme(b.app.manifest.name, link ? `${link.owner}/${link.repo}` : appId);
  }
  return out;
}

function changes(
  local: Record<string, string>,
  synced: Record<string, string>,
): CheckpointChange[] {
  const out: CheckpointChange[] = [];
  const lines = (t: string) => t.replace(/\n$/, "").split("\n").length;
  for (const [p, c] of Object.entries(local)) {
    if (!(p in synced)) out.push({ path: p, kind: "added", added: lines(c), removed: 0 });
    else if (synced[p] !== c) out.push({ path: p, kind: "changed", added: 0, removed: 0 });
  }
  for (const p of Object.keys(synced)) {
    if (!(p in local)) out.push({ path: p, kind: "deleted", added: 0, removed: 0 });
  }
  return out.sort((x, y) => x.path.localeCompare(y.path));
}

function message(appId: string, link: GitHubLink): string {
  const a = fakeApps();
  const name = (a.drafts.get(appId) ?? a.apps.get(appId))?.app.manifest.name ?? appId;
  const game = gameOf(appId);
  if (folderOf(appId)) {
    const folder = appId.split(/[\\/]/).at(-1);
    return link.syncedAt === null ? `Add ${folder}` : `Update ${folder}`;
  }
  if (game) return link.syncedAt === null ? `Add ${game.title}` : `Update ${game.title}`;
  const labels = (a.checkpoints.get(appId) ?? [])
    .filter((c) => c.kind === "model" && (link.syncedAt === null || c.createdAt >= link.syncedAt))
    .reverse()
    .map((c) => c.label.replace(/^After: /, ""));
  if (labels.length === 0) return link.syncedAt === null ? `Add ${name}` : `Update ${name}`;
  const text = labels.join("; ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function status(appId: string, refresh: boolean): GitHubStatus {
  const a = fakeApps();
  const folder = folderOf(appId);
  const fromDraft = a.drafts.has(appId) || gameOf(appId) !== undefined || folder !== undefined;
  const leftOut = gameOf(appId)
    ? [...fakeGames().files.keys()]
        .filter((p) => p.startsWith("big/"))
        .map((p) => `${p} (larger than 25 MB)`)
    : Object.keys(folder?.files ?? {})
        .filter(secret)
        .map((p) => `${p} (it holds the site's passwords)`);
  const undoPull = folder?.undo?.at ?? null;
  const entry = g.links.get(appId);
  if (!entry) {
    return {
      link: null,
      htmlUrl: null,
      state: "notLinked",
      changes: [],
      remoteSha: null,
      message: "",
      problem: null,
      fromDraft,
      leftOut: [],
      undoPull: null,
    };
  }
  const { link, files } = entry;
  const local = localTree(appId, link) ?? {};
  const ch = changes(local, files);
  const base: GitHubStatus = {
    link,
    htmlUrl: `https://github.com/${link.owner}/${link.repo}`,
    state: "unknown",
    changes: ch,
    remoteSha: null,
    message: message(appId, link),
    problem: null,
    fromDraft,
    leftOut,
    undoPull,
  };
  if (!refresh) return base;
  if (link.account && !g.accounts.some((x) => x.login === link.account)) {
    return { ...base, state: "signedOut", problem: `Sign in to GitHub as ${link.account} again.` };
  }
  if (g.offline)
    return { ...base, problem: "Can't reach GitHub: no connection (check the network)." };
  const repo = g.repos.get(`${link.owner}/${link.repo}`);
  const remote = repo?.head ?? null;
  const remoteChanged = remote !== null && remote !== link.headSha;
  const localChanged = ch.length > 0;
  const state = localChanged
    ? remoteChanged
      ? "diverged"
      : "ahead"
    : remoteChanged
      ? "behind"
      : "upToDate";
  return { ...base, state, remoteSha: remote };
}

function link(appId: string, account: string, full: string): GitHubStatus {
  const repo = g.repos.get(full);
  if (!repo) throw new Error(`no repo ${full}`);
  const [owner = "", name = ""] = full.split("/");
  const files: Record<string, string> = {};
  for (const [p, c] of Object.entries(repo.files)) if (!hidden(p)) files[p] = c;
  g.links.set(appId, {
    link: {
      appId,
      account,
      owner,
      repo: name,
      branch: repo.branch,
      headSha: repo.head,
      syncedAt: null,
    },
    files,
  });
  return status(appId, true);
}

function keyHits(local: Record<string, string>): GitHubKeyHit[] {
  const out: GitHubKeyHit[] = [];
  for (const [path, text] of Object.entries(local)) {
    text.split("\n").forEach((line, i) => {
      const m = /(?:^|[^A-Za-z0-9_-])(github_pat_|ghp_|sk-proj-|sk-)[A-Za-z0-9_-]{16,}/.exec(line);
      if (m?.[1]) out.push({ path, line: i + 1, prefix: m[1] });
    });
  }
  return out;
}

export function fakeGitHubCommands(
  all: () => Pick<C, "createGame" | "projectFolders">,
): Pick<
  C,
  | "githubAccounts"
  | "githubSignInStart"
  | "githubSignInPoll"
  | "githubSignInCancel"
  | "githubSignInToken"
  | "githubSignOut"
  | "githubOwners"
  | "githubRepos"
  | "githubBranches"
  | "githubCheckName"
  | "githubInspect"
  | "githubLinkNew"
  | "githubLinkExisting"
  | "githubSetAccount"
  | "githubUnlink"
  | "githubStatus"
  | "githubFileDiff"
  | "githubPush"
  | "githubPull"
  | "githubUndoPull"
  | "projectGithub"
  | "githubImport"
  | "githubReadGame"
  | "githubImportGame"
  | "installAppImport"
> {
  return {
    githubAccounts: () => ok(g.accounts),
    githubSignInStart: () => {
      g.polls = 0;
      return ok({
        flow: "flow-1",
        userCode: "WDJB-MJHT",
        verificationUri: "https://github.com/login/device",
        expiresIn: 900,
        interval: 0,
      });
    },
    githubSignInPoll: (flow) => {
      if (flow !== "flow-1" && flow !== "flow-report")
        return fail("The sign-in expired. Start it again.");
      g.polls += 1;
      if (g.polls <= g.pollsBeforeApproval) return ok({ account: null, interval: 0 });
      const account = fakeAccount("octo");
      g.accounts = g.accounts.filter((a) => a.login !== "octo").concat(account);
      return ok({ account, interval: 0 });
    },
    githubSignInCancel: () => Promise.resolve(),
    githubSignInToken: (token) => {
      if (token.trim() !== "ghp_good") {
        return fail(
          "GitHub didn't accept the token. Check that it was copied whole and hasn't expired.",
        );
      }
      const account = { ...fakeAccount("octo"), kind: "token" as const };
      g.accounts = g.accounts.filter((a) => a.login !== "octo").concat(account);
      return ok(account);
    },
    githubSignOut: (login) => {
      g.accounts = g.accounts.filter((a) => a.login !== login);
      return ok(null);
    },
    githubOwners: (account) =>
      ok([
        { login: account, organization: false, avatarUrl: null },
        { login: "acme", organization: true, avatarUrl: null },
      ]),
    githubRepos: (account, query) =>
      ok(
        [...g.repos.entries()]
          .filter(([full]) => full.startsWith(`${account}/`) || full.startsWith("acme/"))
          .filter(([full]) => full.toLowerCase().includes(query.trim().toLowerCase()))
          .map(([full, r]) => {
            const [owner = "", name = ""] = full.split("/");
            return {
              owner,
              name,
              private: r.private,
              description: null,
              defaultBranch: r.branch,
              htmlUrl: `https://github.com/${full}`,
            };
          }),
      ),
    githubBranches: (_account, owner, repo) => {
      const r = g.repos.get(`${owner}/${repo}`);
      return r ? ok([{ name: r.branch, sha: r.head }]) : fail(`Oxide can't find ${owner}/${repo}.`);
    },
    githubCheckName: (_account, owner, name) => {
      if (!name.trim()) return ok("Give the repository a name.");
      if (!/^[A-Za-z0-9._-]+$/.test(name)) {
        return ok("Use letters, digits, dashes, underscores and dots.");
      }
      return ok(g.repos.has(`${owner}/${name}`) ? `${owner}/${name} already exists.` : null);
    },
    projectGithub: async (projectId) => {
      const folders = await all().projectFolders(projectId);
      if (folders.status === "error") return folders;
      return ok(
        folders.data.map((f) => {
          const id = `project:${projectId}/${f.path}`;
          const link = g.links.get(id)?.link;
          const at = folderOf(id);
          return {
            id,
            name: f.name,
            path: f.path,
            repo: link ? `${link.owner}/${link.repo}` : null,
            git: at?.git ?? null,
            game: null,
            missing: at?.missing ?? false,
          };
        }),
      );
    },
    githubUndoPull: (appId) => {
      const folder = folderOf(appId);
      const e = g.links.get(appId);
      if (!folder?.undo || !e) return fail("There is no pull to undo.");
      const files = Object.keys({ ...folder.files, ...folder.undo.files }).filter(
        (p) => folder.files[p] !== folder.undo?.files[p],
      ).length;
      folder.files = folder.undo.files;
      e.files = folder.undo.synced;
      e.link.headSha = folder.undo.head;
      delete folder.undo;
      return ok({ files, kept: [], status: status(appId, true) });
    },
    githubInspect: (appId, _account, owner, repo) => {
      const r = g.repos.get(`${owner}/${repo}`);
      if (!r) return fail(`Oxide can't find ${owner}/${repo}.`);
      const own = Object.keys(r.files).filter((p) => !hidden(p));
      let id: string | null = null;
      try {
        id = (JSON.parse(r.files["oxide-app.json"] ?? "") as { id?: string }).id ?? null;
      } catch {
        id = null;
      }
      const canPull = folderOf(appId)
        ? true
        : gameOf(appId)
          ? own.includes("index.html")
          : id === appId;
      return ok({ files: own.length, appId: id, canPull, empty: own.length === 0 });
    },
    githubLinkNew: (appId, req) => {
      const full = `${req.owner}/${req.name}`;
      if (g.repos.has(full)) return fail(`${full} already exists.`);
      addFakeRepo(full, { "README.md": `# ${req.name}\n` }, req.private);
      return ok(link(appId, req.account, full));
    },
    githubLinkExisting: (appId, account, owner, repo) => {
      if (!g.repos.has(`${owner}/${repo}`)) return fail(`Oxide can't find ${owner}/${repo}.`);
      return ok(link(appId, account, `${owner}/${repo}`));
    },
    githubSetAccount: (appId, account) => {
      const e = g.links.get(appId);
      if (!e) return fail("The app isn't linked to GitHub.");
      e.link.account = account;
      return ok(status(appId, true));
    },
    githubUnlink: (appId) => {
      g.links.delete(appId);
      return ok(null);
    },
    githubStatus: (appId, refresh) => ok(status(appId, refresh)),
    githubFileDiff: (appId, path) => {
      const e = g.links.get(appId);
      if (!e) return fail("The app isn't linked to GitHub.");
      const local = localTree(appId, e.link) ?? {};
      return ok({ path, before: e.files[path] ?? null, after: local[path] ?? null, binary: false });
    },
    githubPush: (appId, request) => {
      const e = g.links.get(appId);
      if (!e) return fail("The app isn't linked to GitHub.");
      if (!e.link.account) return fail("Choose a signed-in GitHub account for this app first.");
      const local = localTree(appId, e.link) ?? {};
      if (!request.anyway) {
        const keys = keyHits(local);
        if (keys.length > 0) return ok({ pushed: null, keys, status: status(appId, false) });
      }
      const full = `${e.link.owner}/${e.link.repo}`;
      const repo = g.repos.get(full);
      if (!repo) return fail(`Oxide can't find ${full}.`);
      if (repo.head !== e.link.headSha && !request.onTop) {
        return fail("GitHub has changes made elsewhere. Pull them first, or push yours on top.");
      }
      const base = request.onTop
        ? Object.fromEntries(Object.entries(repo.files).filter(([p]) => !hidden(p)))
        : e.files;
      const sent = changes(local, base).map((c) => c.path);
      if (sent.length === 0) {
        e.link.headSha = repo.head;
        e.link.syncedAt = Date.now();
        return ok({ pushed: null, keys: [], status: status(appId, true) });
      }
      const kept = Object.fromEntries(Object.entries(repo.files).filter(([p]) => hidden(p)));
      repo.files = { ...kept, ...local };
      const sha = newSha();
      repo.history.push([sha, repo.head]);
      repo.head = sha;
      e.files = { ...local };
      e.link.headSha = sha;
      e.link.syncedAt = Date.now();
      g.pushes.push({ appId, message: request.message, files: sent, onTop: request.onTop });
      return ok({
        pushed: { sha, url: `https://github.com/${full}/commit/${sha}`, files: sent.length },
        keys: [],
        status: { ...status(appId, false), state: "upToDate", remoteSha: sha },
      });
    },
    githubPull: (appId) => {
      const e = g.links.get(appId);
      if (!e) return fail("The app isn't linked to GitHub.");
      const repo = g.repos.get(`${e.link.owner}/${e.link.repo}`);
      if (!repo) return fail("Oxide can't find the repository.");
      if (gameOf(appId)) {
        const files = fakeGames().files;
        const own = Object.entries(repo.files).filter(([p]) => !hidden(p));
        for (const [p, c] of own) if (p !== "README.md") files.set(p, c);
        const checkpoint = fakeCheckpoint(
          "pulled",
          `Pulled from GitHub (${repo.head.slice(0, 7)})`,
        );
        fakeGames().checkpoints.unshift(checkpoint);
        e.files = Object.fromEntries(own);
        e.link.headSha = repo.head;
        e.link.syncedAt = Date.now();
        return ok({
          sha: repo.head,
          files: own.length,
          skipped: [],
          checkpoint: checkpoint.id,
          status: status(appId, true),
        });
      }
      const folder = folderOf(appId);
      if (folder) {
        const own = Object.fromEntries(Object.entries(repo.files).filter(([p]) => !hidden(p)));
        const taken = Object.entries(own).filter(([p, c]) => e.files[p] !== c && !secret(p));
        folder.undo = {
          at: Date.now(),
          files: { ...folder.files },
          synced: e.files,
          head: e.link.headSha,
        };
        Object.assign(folder.files, Object.fromEntries(taken));
        e.files = own;
        e.link.headSha = repo.head;
        e.link.syncedAt = Date.now();
        return ok({
          sha: repo.head,
          files: taken.length,
          skipped: [],
          checkpoint: null,
          status: status(appId, true),
        });
      }
      const a = fakeApps();
      const current = a.drafts.get(appId) ?? a.apps.get(appId);
      if (!current) return fail("app not found");
      const files: AppFile[] = [];
      const skipped: string[] = [];
      for (const [p, c] of Object.entries(repo.files)) {
        if (hidden(p)) skipped.push(`${p} (not an app file)`);
        else files.push({ path: p, content: c });
      }
      const hadReadme = current.files.some((x) => x.path === "README.md");
      const r = files.findIndex((x) => x.path === "README.md");
      const generated = readme(current.app.manifest.name, `${e.link.owner}/${e.link.repo}`);
      if (!hadReadme && r >= 0 && files[r]?.content === generated) files.splice(r, 1);
      const label = `Pulled from GitHub (${repo.head.slice(0, 7)})`;
      let checkpoint: string | null = null;
      if (a.drafts.has(appId)) checkpoint = replaceDraftFiles(appId, files, label);
      else a.apps.set(appId, { ...current, files });
      e.files = Object.fromEntries(Object.entries(repo.files).filter(([p]) => !hidden(p)));
      e.link.headSha = repo.head;
      e.link.syncedAt = Date.now();
      return ok({
        sha: repo.head,
        files: files.length,
        skipped,
        checkpoint,
        status: status(appId, true),
      });
    },
    githubImport: (spec) => {
      const m =
        /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:@([\w./-]+))?$/.exec(
          spec.trim(),
        );
      if (!m) {
        return fail("Type the repository as owner/name, owner/name@branch or its GitHub address.");
      }
      const full = `${m[1]}/${m[2]}`;
      const r = g.repos.get(full);
      const account = g.accounts[0]?.login ?? "";
      if (!r || (r.private && !account)) {
        return fail(
          `Oxide can't find ${full} on GitHub. Check the name, or sign in with an account that can see it.`,
        );
      }
      let manifest;
      try {
        manifest = fakeManifest(JSON.parse(r.files["oxide-app.json"] ?? "") as { id: string });
      } catch {
        return fail("This isn't an app Oxide can import: oxide-app.json is missing.");
      }
      const files = Object.entries(r.files)
        .filter(([p]) => !hidden(p) && p !== "oxide-app.json")
        .map(([path, content]) => ({ path, content }));
      const a = fakeApps();
      const bundle = fakeBundle(manifest, false, files);
      const token = `gh${a.imports.size + 1}`;
      a.imports.set(token, bundle);
      g.imports.set(token, {
        owner: m[1] ?? "",
        repo: m[2] ?? "",
        account: r.private ? account : "",
      });
      const preview: AppImportPreview = {
        token,
        manifest: bundle.app.manifest,
        files: bundle.files.length,
        bytes: bundle.files.reduce((n, x) => n + x.content.length, 0),
        replaces: a.apps.has(manifest.id),
        renamedFrom: null,
      };
      return ok(preview);
    },
    githubReadGame: (spec) => {
      const full = spec.trim();
      const r = g.repos.get(full);
      if (!r) return fail(`Oxide can't find ${full} on GitHub.`);
      const own = Object.keys(r.files).filter((p) => !hidden(p));
      const pages = own.filter((p) => p.endsWith(".html"));
      if (pages.length === 0) return fail(`There is no web page (.html) in ${full}.`);
      return ok({
        token: full,
        repo: full,
        branch: r.branch,
        title: full.split("/")[1] ?? full,
        entry: pages.includes("index.html") ? "index.html" : null,
        pages,
        files: own.length,
        bytes: 2048,
        skipped: Object.keys(r.files)
          .filter(hidden)
          .map((p) => `${p} (not a game file)`),
      });
    },
    githubImportGame: async (input) => {
      const made = await all().createGame({
        title: input.title,
        place: input.place,
        template: "empty",
      });
      if (made.status === "error") return made;
      const game = fakeGames().games[0];
      if (!game) return fail("no game");
      Object.assign(game, { template: null, entry: input.entry });
      link(`game:${game.id}`, g.accounts[0]?.login ?? "", input.token);
      const linked = g.links.get(`game:${game.id}`);
      if (linked) linked.link.syncedAt = Date.now();
      return ok(game);
    },
    installAppImport: async (token) => {
      const res = await fakeAppCommands.installAppImport(token);
      const pending = g.imports.get(token);
      if (res.status === "ok" && pending) {
        g.imports.delete(token);
        link(res.data.manifest.id, pending.account, `${pending.owner}/${pending.repo}`);
      }
      return res;
    },
  };
}
