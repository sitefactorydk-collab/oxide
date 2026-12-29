import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  GitBranch,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  Undo2,
  Unlink,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  commands,
  type CheckpointChange,
  type GitHubAccount,
  type GitHubKeyHit,
  type GitHubPushRequest,
  type GitHubPushed,
  type GitHubStatus,
} from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Button, inputClass, textareaClass } from "@/features/mcp/ui";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { openExternal } from "@/lib/links";
import { formatRelative } from "@/lib/time";
import { toast } from "@/lib/toast";
import { useDebounced } from "@/lib/useDebounced";
import { AccountAvatar } from "./AccountAvatar";
import { FileDiff } from "./FileDiff";
import {
  useBranches,
  useGitHubAccounts,
  useGitHubStatus,
  useLinkExisting,
  useLinkNew,
  useOwners,
  usePull,
  usePush,
  useRepos,
  useSetAccount,
  useUndoPull,
  useUnlink,
} from "./queries";
import { GitHubSignIn } from "./SignIn";

/** A repository name made from an app's name (like the backend's `github_repo_name`). */
function repoName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return s || "app";
}

type Kind = "app" | "game" | "project";
/** Where pulled files go. */
const PLACE: Record<Kind, string> = {
  app: "the builder",
  game: "the game's folder",
  project: "the folder",
};
/** What is pushed. */
const THING: Record<Kind, string> = { app: "app", game: "game", project: "folder" };

/**
 * The GitHub panel of an app (Phase 29): sign in, create or link a repository, then the sync
 * status, the changed files with their diffs, a commit message, **Push changes to GitHub**
 * and **Pull from GitHub**. Pushing and pulling only ever happen on a click. Games of
 * Creative Studio have the same panel.
 */
export function GitHubPanel({
  appId,
  appName,
  description,
  kind = "app",
  onPulled,
  onClose,
}: {
  /** The app's id, or `githubIdOfGame`. */
  appId: string;
  appName: string;
  description: string;
  kind?: Kind;
  /** A pull may have changed files. */
  onPulled?: () => void;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label="GitHub"
      className={cn(
        "flex shrink-0 flex-col border-l border-line bg-app",
        kind === "app"
          ? "w-[min(400px,40%)] min-w-[320px]"
          : // Over the game where there is no room beside the chat and the game.
            "absolute inset-y-0 right-0 z-20 w-[min(400px,100%)] shadow-lg min-[1700px]:static min-[1700px]:shadow-none",
      )}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <GitBranch className="size-4 text-fg-subtle" />
        <h2 className="flex-1 text-md font-medium text-fg">GitHub</h2>
        <IconButton size="sm" label="Close GitHub" onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 text-base">
        <GitHubContent
          appId={appId}
          appName={appName}
          description={description}
          kind={kind}
          onPulled={onPulled}
        />
      </div>
    </aside>
  );
}

/** What the panel holds; a project shows it in a window. */
export function GitHubContent({
  appId,
  appName,
  description,
  kind = "app",
  onPulled,
}: {
  /** The app's id, `githubIdOfGame`, or a folder's from `useProjectGitHub`. */
  appId: string;
  appName: string;
  description: string;
  kind?: Kind;
  onPulled?: () => void;
}) {
  const { data: accounts } = useGitHubAccounts();
  const status = useGitHubStatus(appId, true);
  const push = usePush(appId);
  const [keys, setKeys] = useState<{ hits: GitHubKeyHit[]; request: GitHubPushRequest } | null>(
    null,
  );
  const [pushed, setPushed] = useState<GitHubPushed | null>(null);

  const doPush = (request: GitHubPushRequest) => {
    setKeys(null);
    push.mutate(request, {
      onSuccess: (out) => {
        if (out.keys.length > 0) {
          setKeys({ hits: out.keys, request });
        } else if (out.pushed) {
          setPushed(out.pushed);
          toast(`Pushed ${out.pushed.sha.slice(0, 7)} to GitHub.`);
        } else {
          toast("Nothing to push: GitHub already has these files.");
        }
      },
      onError: (e) => toast(errorMessage(e), "error"),
    });
  };

  const list = accounts ?? [];
  const s = status.data;
  return (
    <>
      {status.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(status.error)}
        </p>
      ) : !s || !accounts ? (
        <p className="flex items-center gap-2 text-sm text-fg-muted">
          <LoaderCircle className="size-4 animate-spin" /> Checking GitHub…
        </p>
      ) : s.state === "notLinked" ? (
        list.length === 0 ? (
          <div className="flex flex-col gap-3">
            <p className="text-fg-muted">
              Sign in to GitHub to keep {appName} in a repository: push its files there, and pull
              changes made on GitHub back into {PLACE[kind]}.
            </p>
            <GitHubSignIn />
          </div>
        ) : (
          <NotLinked
            appId={appId}
            appName={appName}
            description={description}
            accounts={list}
            kind={kind}
            onPulled={onPulled}
            onReplace={() =>
              doPush({ message: `Replace with ${appName}`, onTop: false, anyway: false })
            }
          />
        )
      ) : (
        <Linked
          // A push starts a fresh message and closes the diffs.
          key={pushed?.sha ?? "linked"}
          appId={appId}
          status={s}
          accounts={list}
          refreshing={status.isFetching}
          onRefresh={() => void status.refetch()}
          pushing={push.isPending}
          onPush={doPush}
          pushed={pushed}
          kind={kind}
          onPulled={onPulled}
        />
      )}
      {keys && (
        <KeyWarning
          hits={keys.hits}
          kind={kind}
          onCancel={() => setKeys(null)}
          onPushAnyway={() => doPush({ ...keys.request, anyway: true })}
        />
      )}
    </>
  );
}

function AccountSelect({
  id,
  accounts,
  value,
  onChange,
  allowNone = false,
}: {
  id: string;
  accounts: GitHubAccount[];
  value: string;
  onChange: (login: string) => void;
  allowNone?: boolean;
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(inputClass, "h-9")}
    >
      {allowNone && <option value="">No account</option>}
      {accounts.map((a) => (
        <option key={a.login} value={a.login}>
          {a.login}
        </option>
      ))}
    </select>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-sm font-medium text-fg-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

// ---- not linked yet ----

function NotLinked({
  appId,
  appName,
  description,
  accounts,
  kind,
  onPulled,
  onReplace,
}: {
  appId: string;
  appName: string;
  description: string;
  accounts: GitHubAccount[];
  kind: Kind;
  onPulled?: () => void;
  onReplace: () => void;
}) {
  const [tab, setTab] = useState<"new" | "existing">("new");
  return (
    <div className="flex flex-col gap-4">
      <p className="text-fg-muted">Put {appName} in a GitHub repository.</p>
      <div role="tablist" aria-label="Repository" className="flex rounded-lg bg-sunken p-0.5">
        {(
          [
            ["new", "Create a new repository"],
            ["existing", "Link an existing one"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "h-7 flex-1 rounded-md px-2 text-sm",
              tab === key ? "bg-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "new" ? (
        <CreateRepo
          appId={appId}
          appName={appName}
          description={description}
          accounts={accounts}
          kind={kind}
        />
      ) : (
        <LinkExisting
          appId={appId}
          accounts={accounts}
          kind={kind}
          onPulled={onPulled}
          onReplace={onReplace}
        />
      )}
    </div>
  );
}

function CreateRepo({
  appId,
  appName,
  description,
  accounts,
  kind,
}: {
  appId: string;
  appName: string;
  description: string;
  accounts: GitHubAccount[];
  kind: Kind;
}) {
  const [account, setAccount] = useState(accounts[0]?.login ?? "");
  const owners = useOwners(account);
  const [owner, setOwner] = useState("");
  const theOwner = owner || account;
  const [name, setName] = useState(repoName(appName));
  const [about, setAbout] = useState(description);
  const [priv, setPriv] = useState(true);
  const checked = useDebounced(name.trim(), 400);
  const check = useQuery({
    queryKey: ["github", "name", account, theOwner, checked],
    queryFn: () => unwrap(commands.githubCheckName(account, theOwner, checked)),
    enabled: account !== "" && checked !== "",
    retry: false,
  });
  const link = useLinkNew(appId);
  const problem = name.trim() === "" ? "Give the repository a name." : (check.data ?? null);
  return (
    <form
      aria-label="Create a new repository"
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        link.mutate(
          { account, owner: theOwner, name: name.trim(), description: about, private: priv },
          {
            onSuccess: (s) =>
              toast(
                `Made ${s.link?.owner}/${s.link?.repo} on GitHub. Push the ${THING[kind]} when ready.`,
              ),
            onError: (err) => toast(errorMessage(err), "error"),
          },
        );
      }}
    >
      {accounts.length > 1 && (
        <Field label="Account" htmlFor="gh-new-account">
          <AccountSelect
            id="gh-new-account"
            accounts={accounts}
            value={account}
            onChange={(a) => {
              setAccount(a);
              setOwner("");
            }}
          />
        </Field>
      )}
      <Field label="Owner" htmlFor="gh-new-owner">
        <select
          id="gh-new-owner"
          value={theOwner}
          onChange={(e) => setOwner(e.target.value)}
          className={cn(inputClass, "h-9")}
        >
          {(owners.data ?? [{ login: account, organization: false, avatarUrl: null }]).map((o) => (
            <option key={o.login} value={o.login}>
              {o.login}
              {o.organization ? " (organization)" : ""}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Repository name" htmlFor="gh-new-name">
        <input
          id="gh-new-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={cn(inputClass, "h-9")}
          spellCheck={false}
        />
      </Field>
      {problem && checked === name.trim() && (
        <p role="alert" className="-mt-1 text-sm text-danger">
          {problem}
        </p>
      )}
      <Field label="Description" htmlFor="gh-new-description">
        <input
          id="gh-new-description"
          value={about}
          onChange={(e) => setAbout(e.target.value)}
          className={cn(inputClass, "h-9")}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} />
        Private (only you and people you add can see it)
      </label>
      <Button
        primary
        type="submit"
        className="w-fit"
        disabled={link.isPending || Boolean(problem) || checked !== name.trim()}
      >
        {link.isPending && <LoaderCircle className="animate-spin" />}
        Create repository
      </Button>
    </form>
  );
}

function LinkExisting({
  appId,
  accounts,
  kind,
  onPulled,
  onReplace,
}: {
  appId: string;
  accounts: GitHubAccount[];
  kind: Kind;
  onPulled?: () => void;
  onReplace: () => void;
}) {
  const [account, setAccount] = useState(accounts[0]?.login ?? "");
  const [query, setQuery] = useState("");
  const q = useDebounced(query, 300);
  const repos = useRepos(account, q);
  const [picked, setPicked] = useState<{ owner: string; name: string } | null>(null);
  const branches = useBranches(account, picked?.owner ?? "", picked?.name ?? "");
  const [branch, setBranch] = useState("");
  const theBranch = branch || branches.data?.[0]?.name || "";
  const info = useQuery({
    queryKey: ["github", "inspect", appId, account, picked?.owner, picked?.name, theBranch],
    queryFn: () =>
      unwrap(
        commands.githubInspect(appId, account, picked?.owner ?? "", picked?.name ?? "", theBranch),
      ),
    enabled: picked !== null && theBranch !== "",
    retry: false,
  });
  const link = useLinkExisting(appId);
  const pull = usePull(appId, onPulled);
  const linkThen = (then: () => void) => {
    if (!picked) return;
    link.mutate(
      { account, owner: picked.owner, repo: picked.name, branch: theBranch },
      { onSuccess: then, onError: (e) => toast(errorMessage(e), "error") },
    );
  };
  const busy = link.isPending || pull.isPending;

  if (!picked) {
    return (
      <div className="flex flex-col gap-3">
        {accounts.length > 1 && (
          <Field label="Account" htmlFor="gh-link-account">
            <AccountSelect
              id="gh-link-account"
              accounts={accounts}
              value={account}
              onChange={setAccount}
            />
          </Field>
        )}
        <Field label="Find a repository" htmlFor="gh-link-search">
          <input
            id="gh-link-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your repositories"
            className={cn(inputClass, "h-9")}
          />
        </Field>
        {repos.error && <p className="text-sm text-danger">{errorMessage(repos.error)}</p>}
        <ul aria-label="Repositories" className="flex max-h-72 flex-col overflow-y-auto">
          {(repos.data ?? []).map((r) => (
            <li key={`${r.owner}/${r.name}`}>
              <button
                type="button"
                onClick={() => {
                  setPicked({ owner: r.owner, name: r.name });
                  setBranch("");
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-hover"
              >
                <span className="min-w-0 flex-1 truncate text-fg">
                  {r.owner}/{r.name}
                </span>
                {r.private && <span className="text-xs text-fg-subtle">Private</span>}
              </button>
            </li>
          ))}
          {repos.data?.length === 0 && (
            <li className="px-2 py-1.5 text-sm text-fg-muted">No repositories match.</li>
          )}
        </ul>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-fg">
          {picked.owner}/{picked.name}
        </span>
        <Button onClick={() => setPicked(null)}>Change</Button>
      </div>
      <Field label="Branch" htmlFor="gh-link-branch">
        <select
          id="gh-link-branch"
          value={theBranch}
          onChange={(e) => setBranch(e.target.value)}
          className={cn(inputClass, "h-9")}
        >
          {(branches.data ?? []).map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      {(info.error ?? branches.error) && (
        <p className="text-sm text-danger">{errorMessage(info.error ?? branches.error)}</p>
      )}
      {info.data &&
        (info.data.files === 0 ? (
          <>
            <p className="text-fg-muted">
              The branch is empty: the first push puts the {THING[kind]} there.
            </p>
            <Button primary className="w-fit" disabled={busy} onClick={() => linkThen(() => {})}>
              Link
            </Button>
          </>
        ) : (
          <>
            <p className="rounded-lg bg-sunken p-3 text-sm text-fg">
              This branch already holds {info.data.files} {info.data.files === 1 ? "file" : "files"}
              .
              {info.data.appId && !info.data.canPull
                ? ` It holds another app (“${info.data.appId}”), so it can't be pulled into this one.`
                : ""}
              {kind === "game" && !info.data.canPull
                ? " This game's page isn't among them, so they can't be pulled into it."
                : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              {info.data.canPull && (
                <Button
                  primary
                  disabled={busy}
                  onClick={() =>
                    linkThen(() =>
                      pull.mutate(undefined, {
                        onSuccess: (p) => toast(`Pulled ${p.files} files from GitHub.`),
                        onError: (e) => toast(errorMessage(e), "error"),
                      }),
                    )
                  }
                >
                  <ArrowDownToLine /> Pull its files into {PLACE[kind]}
                </Button>
              )}
              <Button disabled={busy} onClick={() => linkThen(onReplace)}>
                <ArrowUpFromLine /> Replace them with this {THING[kind]}
              </Button>
            </div>
            <p className="text-sm text-fg-subtle">
              Replacing is a normal commit: GitHub keeps the old files in the history.
            </p>
          </>
        ))}
    </div>
  );
}

// ---- linked ----

const STATE_TEXT: Record<GitHubStatus["state"], string> = {
  notLinked: "Not linked",
  upToDate: "Up to date",
  ahead: "Ready to push",
  behind: "GitHub has changes made elsewhere",
  diverged: "Both changed",
  unknown: "Can't reach GitHub",
  signedOut: "Sign in to GitHub again",
};

function stateLine(s: GitHubStatus): string {
  const n = s.changes.length;
  switch (s.state) {
    case "ahead":
      return `${n} changed ${n === 1 ? "file" : "files"} ready to push`;
    case "diverged":
      return `Both changed: GitHub has changes made elsewhere, and ${n} ${n === 1 ? "file" : "files"} changed here`;
    default:
      return STATE_TEXT[s.state];
  }
}

function Linked({
  appId,
  status: s,
  accounts,
  refreshing,
  onRefresh,
  pushing,
  onPush,
  pushed,
  kind,
  onPulled,
}: {
  appId: string;
  status: GitHubStatus;
  accounts: GitHubAccount[];
  refreshing: boolean;
  onRefresh: () => void;
  pushing: boolean;
  onPush: (r: GitHubPushRequest) => void;
  pushed: GitHubPushed | null;
  kind: Kind;
  onPulled?: () => void;
}) {
  const link = s.link;
  const setAccount = useSetAccount(appId);
  const unlink = useUnlink(appId);
  const pull = usePull(appId, onPulled);
  const undo = useUndoPull(appId, onPulled);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  // The suggested message follows the status until the user edits it.
  const [edited, setEdited] = useState<string | null>(null);
  const message = edited ?? s.message;
  const [open, setOpen] = useState<string | null>(null);
  if (!link) return null;
  const account = accounts.find((a) => a.login === link.account);
  const busy = pushing || pull.isPending;
  const doPull = () =>
    pull.mutate(undefined, {
      onSuccess: (p) => {
        toast(
          `Pulled ${p.sha.slice(0, 7)} from GitHub (${p.files} ${p.files === 1 ? "file" : "files"}).${p.checkpoint ? " Restore in Checkpoints undoes it." : ""}`,
        );
        if (p.skipped.length > 0) {
          const more = p.skipped.length > 5 ? ` (and ${p.skipped.length - 5} more)` : "";
          const why = kind === "project" ? "" : ` (not ${kind} files)`;
          toast(`Not pulled${why}: ${p.skipped.slice(0, 5).join(", ")}${more}`);
        }
      },
      onError: (e) => toast(errorMessage(e), "error"),
    });
  const tone =
    s.state === "upToDate"
      ? "text-success"
      : s.state === "unknown" || s.state === "signedOut"
        ? "text-danger"
        : "text-accent";
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Repository" className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          {account ? <AccountAvatar account={account} /> : null}
          <AccountSelect
            id="gh-account"
            accounts={accounts}
            value={link.account}
            allowNone={!account}
            onChange={(a) =>
              setAccount.mutate(a, { onError: (e) => toast(errorMessage(e), "error") })
            }
          />
        </div>
        <div className="flex items-center gap-1">
          <p className="min-w-0 flex-1 truncate text-fg">
            <span className="font-medium">
              {link.owner}/{link.repo}
            </span>{" "}
            <span className="text-fg-subtle">· {link.branch}</span>
          </p>
          <IconButton
            size="sm"
            label="Open on GitHub"
            onClick={() =>
              openExternal(s.htmlUrl ?? `https://github.com/${link.owner}/${link.repo}`)
            }
          >
            <ExternalLink className="size-4" />
          </IconButton>
          <IconButton
            size="sm"
            label={confirmUnlink ? "Click again to unlink" : "Unlink"}
            onBlur={() => setConfirmUnlink(false)}
            onClick={() => {
              if (!confirmUnlink) {
                setConfirmUnlink(true);
                return;
              }
              unlink.mutate(undefined, {
                onSuccess: () => toast("Unlinked. The repository stays on GitHub."),
                onError: (e) => toast(errorMessage(e), "error"),
              });
            }}
          >
            <Unlink className={cn("size-4", confirmUnlink && "text-danger")} />
          </IconButton>
        </div>
      </section>

      <section
        aria-label="Sync status"
        className="flex flex-col gap-1 rounded-xl border border-line bg-raised p-3"
      >
        <div className="flex items-center gap-2">
          {s.state === "upToDate" ? (
            <Check className="size-4 text-success" />
          ) : s.state === "unknown" || s.state === "signedOut" ? (
            <CircleAlert className="size-4 text-danger" />
          ) : (
            <span aria-hidden className="size-2 rounded-full bg-accent" />
          )}
          <p role="status" className={cn("flex-1 font-medium", tone)}>
            {stateLine(s)}
          </p>
          <IconButton size="sm" label="Refresh" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
          </IconButton>
        </div>
        {s.problem && <p className="text-sm text-fg-muted">{s.problem}</p>}
        <p className="text-sm text-fg-subtle">
          {link.syncedAt ? `Last synced ${formatRelative(link.syncedAt)}` : "Not synced yet"}
          {s.fromDraft ? "" : " · the saved app"}
        </p>
        {pushed && (
          <button
            type="button"
            onClick={() => openExternal(pushed.url)}
            className="w-fit text-sm text-accent hover:underline"
          >
            Pushed {pushed.sha.slice(0, 7)} · see it on GitHub
          </button>
        )}
      </section>

      {s.state === "signedOut" && <GitHubSignIn label="Sign in again" />}

      {s.changes.length > 0 && (
        <section aria-label="Changed files" className="flex flex-col gap-1">
          <h3 className="text-sm font-medium text-fg-muted">
            {s.changes.length} changed {s.changes.length === 1 ? "file" : "files"}
          </h3>
          <ul className="flex flex-col">
            {s.changes.map((c) => (
              <ChangedFile
                key={c.path}
                appId={appId}
                change={c}
                open={open === c.path}
                onToggle={() => setOpen(open === c.path ? null : c.path)}
              />
            ))}
          </ul>
        </section>
      )}

      {s.leftOut.length > 0 && (
        <section aria-label="Not pushed" className="flex flex-col gap-1 text-sm text-fg-subtle">
          <h3>Not pushed to GitHub</h3>
          <ul className="max-h-32 overflow-y-auto font-mono text-xs">
            {s.leftOut.map((f) => (
              <li key={f} className="break-all">
                {f}
              </li>
            ))}
          </ul>
          {kind === "project" && <p>Hidden files such as .env are never pushed either.</p>}
        </section>
      )}

      {(s.changes.length > 0 || s.state === "diverged") && (
        <div className="flex flex-col gap-1">
          <label htmlFor="gh-message" className="text-sm font-medium text-fg-muted">
            Commit message
          </label>
          <textarea
            id="gh-message"
            rows={2}
            value={message}
            onChange={(e) => setEdited(e.target.value)}
            className={cn(textareaClass, "font-sans text-base")}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(s.state === "behind" || s.state === "diverged") && (
          <Button primary disabled={busy} onClick={doPull}>
            {pull.isPending ? <LoaderCircle className="animate-spin" /> : <ArrowDownToLine />}
            Pull from GitHub
          </Button>
        )}
        {s.state === "diverged" ? (
          <Button
            disabled={busy || !message.trim()}
            onClick={() => onPush({ message, onTop: true, anyway: false })}
          >
            <ArrowUpFromLine /> Push mine on top
          </Button>
        ) : s.state !== "behind" && s.state !== "signedOut" ? (
          <Button
            primary
            disabled={busy || s.changes.length === 0 || !message.trim()}
            onClick={() => onPush({ message, onTop: false, anyway: false })}
          >
            {pushing ? <LoaderCircle className="animate-spin" /> : <ArrowUpFromLine />}
            {pushing ? "Pushing…" : "Push changes to GitHub"}
          </Button>
        ) : null}
      </div>
      {s.undoPull !== null && (
        <Button
          className="w-fit"
          disabled={busy || undo.isPending}
          onClick={() =>
            undo.mutate(undefined, {
              onSuccess: (u) => {
                toast(`Put ${u.files} ${u.files === 1 ? "file" : "files"} back.`);
                if (u.kept.length > 0) {
                  toast(`Changed since the pull, so they stay: ${u.kept.slice(0, 5).join(", ")}`);
                }
              },
              onError: (e) => toast(errorMessage(e), "error"),
            })
          }
        >
          <Undo2 /> Undo the last pull ({formatRelative(s.undoPull)})
        </Button>
      )}
      {s.state === "diverged" && (
        <p className="text-sm text-fg-subtle">
          {kind === "project"
            ? "Pull first to get GitHub's changes: files only you changed stay, and you can undo the pull. Or push yours on top: GitHub's commit stays in the history."
            : kind === "game"
              ? "Pull first to get GitHub's changes: files only you changed stay, and a checkpoint keeps yours where both changed the same one. Or push yours on top: GitHub's commit stays in the history."
              : "Pull first to get GitHub's changes (the builder keeps a checkpoint of yours), or push yours on top: GitHub's commit stays in the history."}
        </p>
      )}
    </div>
  );
}

function ChangedFile({
  appId,
  change,
  open,
  onToggle,
}: {
  appId: string;
  change: CheckpointChange;
  open: boolean;
  onToggle: () => void;
}) {
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <li className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex items-center gap-1.5 rounded-md px-1 py-1 text-left font-mono text-xs hover:bg-hover"
      >
        <Icon className="size-3.5 shrink-0 text-fg-subtle" />
        <span className="min-w-0 flex-1 truncate text-fg">{change.path}</span>
        <span
          className={cn(
            change.kind === "added" && "text-success",
            change.kind === "deleted" && "text-danger",
            change.kind === "changed" && "text-fg-subtle",
          )}
        >
          {change.kind === "added" ? "new" : change.kind === "deleted" ? "deleted" : "changed"}
        </span>
      </button>
      {open && <FileDiff appId={appId} path={change.path} />}
    </li>
  );
}

function KeyWarning({
  hits,
  kind,
  onCancel,
  onPushAnyway,
}: {
  hits: GitHubKeyHit[];
  kind: Kind;
  onCancel: () => void;
  onPushAnyway: () => void;
}) {
  return (
    <section
      role="alert"
      aria-label="Possible keys"
      className="flex flex-col gap-2 rounded-xl border border-danger bg-danger-soft p-3 text-sm"
    >
      <p className="flex items-center gap-2 font-medium text-fg">
        <TriangleAlert className="size-4 text-danger" /> These look like keys or tokens
      </p>
      <ul className="list-disc pl-5 text-fg">
        {hits.map((h) => (
          <li key={`${h.path}:${h.line}`}>
            <span className="font-mono">{h.path}</span>, line {h.line} (
            <span className="font-mono">{h.prefix}…</span>)
          </li>
        ))}
      </ul>
      <p className="text-fg-muted">
        Anyone who can see the repository could use them. Remove them from the {THING[kind]}, or
        push anyway.
      </p>
      <div className="flex gap-2">
        <Button danger onClick={onPushAnyway}>
          Push anyway
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}
