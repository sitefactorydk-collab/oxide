import { LogOut } from "lucide-react";
import { useState } from "react";
import type { GitHubAccount } from "@/bindings";
import { Button } from "@/features/mcp/ui";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { RowButton, SettingBlock, SettingsGroup, SettingsIntro } from "@/features/settings/ui";
import { AccountAvatar } from "./AccountAvatar";
import { useGitHubAccounts, useSignOut } from "./queries";
import { GitHubSignIn } from "./SignIn";

/** Settings → Accounts → GitHub: the signed-in accounts, signing in and out (Phase 29). */
export function GitHubSection() {
  const { data: accounts, isPending } = useGitHubAccounts();
  const [adding, setAdding] = useState(false);
  const list = accounts ?? [];
  return (
    <>
      <SettingsIntro>
        Keep your Utility Apps in GitHub repositories: the builder&apos;s <b>GitHub</b> panel pushes
        an app&apos;s files to a repository and pulls changes made there, and Utility Apps can
        import apps from GitHub. Oxide only pushes or pulls when you click; tokens stay in your
        system&apos;s keychain.
      </SettingsIntro>
      {isPending ? null : list.length === 0 ? (
        <SettingsGroup title="Not signed in">
          <SettingBlock>
            <GitHubSignIn />
          </SettingBlock>
        </SettingsGroup>
      ) : (
        <SettingsGroup
          title="Signed-in accounts"
          label="GitHub accounts"
          action={
            !adding && <RowButton onClick={() => setAdding(true)}>Add another account</RowButton>
          }
        >
          <ul className="flex flex-col divide-y divide-line">
            {list.map((a) => (
              <AccountRow key={a.login} account={a} />
            ))}
          </ul>
          {adding && (
            <SettingBlock>
              <GitHubSignIn
                label="Sign in with another account"
                onSignedIn={() => setAdding(false)}
              />
            </SettingBlock>
          )}
        </SettingsGroup>
      )}
    </>
  );
}

function AccountRow({ account }: { account: GitHubAccount }) {
  const signOut = useSignOut();
  return (
    <li className="flex items-center gap-3 py-3" aria-label={account.login}>
      <AccountAvatar account={account} className="size-9" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-md font-medium text-fg">{account.login}</p>
        <p className="truncate text-sm text-fg-subtle">
          {account.name ? `${account.name} · ` : ""}
          {account.kind === "token" ? "Personal access token" : "Signed in with GitHub"}
        </p>
      </div>
      <Button
        disabled={signOut.isPending}
        onClick={() =>
          signOut.mutate(account.login, {
            onSuccess: () => toast(`Signed out of GitHub (${account.login}).`),
            onError: (e) => toast(errorMessage(e), "error"),
          })
        }
      >
        <LogOut /> Sign out
      </Button>
    </li>
  );
}
