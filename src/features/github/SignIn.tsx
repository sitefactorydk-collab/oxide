import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  commands,
  type CommandError,
  type GitHubAccount,
  type GitHubDeviceCode,
  type Result,
} from "@/bindings";
import { Button, inputClass } from "@/features/mcp/ui";
import { errorMessage } from "@/lib/api";
import { openExternal } from "@/lib/links";
import { toast } from "@/lib/toast";
import { useCopy } from "@/lib/useCopy";
import { githubKeys, useSignInToken } from "./queries";

/**
 * Signing in to GitHub: GitHub's device flow (a code to type at github.com/login/device,
 * which opens in the browser) or a personal access token.
 */
export function GitHubSignIn({
  onSignedIn,
  label = "Sign in to GitHub",
  start,
}: {
  onSignedIn?: (account: GitHubAccount) => void;
  label?: string;
  /** Starts the device flow (the report dialog asks for fewer scopes, Phase 31). */
  start?: () => Promise<Result<GitHubDeviceCode, CommandError>>;
}) {
  const [mode, setMode] = useState<"idle" | "device" | "token">("idle");
  const [error, setError] = useState<string | null>(null);
  const done = (a: GitHubAccount) => {
    setMode("idle");
    toast(`Signed in to GitHub as ${a.login}.`);
    onSignedIn?.(a);
  };
  return (
    <div className="flex flex-col gap-3">
      {mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          <Button
            primary
            onClick={() => {
              setError(null);
              setMode("device");
            }}
          >
            {label}
          </Button>
          <Button
            onClick={() => {
              setError(null);
              setMode("token");
            }}
          >
            <KeyRound /> Use a token
          </Button>
        </div>
      )}
      {mode === "device" && (
        <DeviceSignIn
          start={start}
          onDone={done}
          onCancel={() => setMode("idle")}
          onError={(e) => {
            setError(e);
            setMode("idle");
          }}
        />
      )}
      {mode === "token" && <TokenSignIn onDone={done} onCancel={() => setMode("idle")} />}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function DeviceSignIn({
  start,
  onDone,
  onCancel,
  onError,
}: {
  start?: () => Promise<Result<GitHubDeviceCode, CommandError>>;
  onDone: (a: GitHubAccount) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState<GitHubDeviceCode | null>(null);
  const [copied, copy] = useCopy();
  const started = useRef(false);
  // Callbacks change on every render of the parent; the polling loop reads the latest.
  const cb = useRef({ onDone, onError, start });
  useEffect(() => {
    cb.current = { onDone, onError, start };
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (cb.current.start ?? commands.githubSignInStart)()
      .then((r) => {
        if (r.status === "error") {
          cb.current.onError(r.error.message);
          return;
        }
        setCode(r.data);
        openExternal(r.data.verificationUri);
      })
      .catch((e: unknown) => cb.current.onError(errorMessage(e)));
  }, []);

  // Poll at GitHub's pace until the user approves (or it fails).
  useEffect(() => {
    if (!code) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = (seconds: number) => {
      timer = setTimeout(() => {
        void commands.githubSignInPoll(code.flow).then((r) => {
          if (stopped) return;
          if (r.status === "error") {
            cb.current.onError(r.error.message);
          } else if (r.data.account) {
            void qc.invalidateQueries({ queryKey: githubKeys.all });
            cb.current.onDone(r.data.account);
          } else {
            wait(r.data.interval);
          }
        });
      }, seconds * 1000);
    };
    wait(code.interval);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [code, qc]);

  if (!code) {
    return (
      <p className="flex items-center gap-2 text-sm text-fg-muted">
        <LoaderCircle className="size-4 animate-spin" /> Asking GitHub for a code…
      </p>
    );
  }
  return (
    <section
      aria-label="GitHub sign-in code"
      className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4"
    >
      <p className="text-sm text-fg-muted">
        Type this code on the GitHub page that opened in your browser, then approve Oxide:
      </p>
      <div className="flex items-center gap-2">
        <span
          aria-label="Code"
          className="rounded-lg bg-sunken px-3 py-1.5 font-mono text-xl tracking-widest text-fg"
        >
          {code.userCode}
        </span>
        <Button label={copied ? "Copied" : "Copy the code"} onClick={() => copy(code.userCode)}>
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => openExternal(code.verificationUri)}>
          <ExternalLink /> Open {code.verificationUri.replace(/^https?:\/\//, "")}
        </Button>
        <Button
          onClick={() => {
            void commands.githubSignInCancel(code.flow).catch(() => {});
            onCancel();
          }}
        >
          Cancel
        </Button>
      </div>
      <p role="status" className="flex items-center gap-2 text-sm text-fg-subtle">
        <LoaderCircle className="size-3.5 animate-spin" /> Waiting for you to approve on GitHub…
      </p>
    </section>
  );
}

function TokenSignIn({
  onDone,
  onCancel,
}: {
  onDone: (a: GitHubAccount) => void;
  onCancel: () => void;
}) {
  const [token, setToken] = useState("");
  const signIn = useSignInToken();
  return (
    <form
      aria-label="Sign in with a token"
      className="flex flex-col gap-2 rounded-xl border border-line bg-raised p-4"
      onSubmit={(e) => {
        e.preventDefault();
        signIn.mutate(token, { onSuccess: onDone });
      }}
    >
      <label htmlFor="github-token" className="text-sm font-medium text-fg-muted">
        Personal access token
      </label>
      <input
        id="github-token"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder="github_pat_…"
        className={inputClass}
      />
      <p className="text-sm text-fg-subtle">
        Make a fine-grained token on GitHub (Settings → Developer settings → Personal access tokens)
        with these repository permissions: <b>Contents</b> read and write, <b>Administration</b>{" "}
        read and write (to create repositories) and <b>Metadata</b> read. It is kept in your
        system&apos;s keychain.
      </p>
      {signIn.error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(signIn.error)}
        </p>
      )}
      <div className="flex gap-2">
        <Button primary type="submit" disabled={!token.trim() || signIn.isPending}>
          Sign in
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
