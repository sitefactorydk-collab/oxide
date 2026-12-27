import { useQueryClient } from "@tanstack/react-query";
import { GitBranch } from "lucide-react";
import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { githubKeys, useGitHubStatus } from "./queries";

/**
 * The header's **GitHub** button of an app or a game, with a dot when it is linked and has
 * changes to push (worked out without asking GitHub).
 */
export function GitHubButton({
  appId,
  files,
  open,
  onToggle,
}: {
  appId: string;
  /** Changes when the files may have: what there is to push may have too (a game's page looks
   * again by itself, `useGameReload`). */
  files?: unknown;
  open: boolean;
  onToggle: () => void;
}) {
  const qc = useQueryClient();
  const { data } = useGitHubStatus(appId, false);
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: githubKeys.status(appId, false) });
  }, [files, appId, qc]);
  const dot = Boolean(data?.link) && (data?.changes.length ?? 0) > 0;
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover [&_svg]:size-4",
        open && "bg-active",
      )}
      aria-pressed={open}
      aria-label={dot ? "GitHub: changes to push" : "GitHub"}
      onClick={onToggle}
    >
      <GitBranch />
      GitHub
      {dot && (
        <span aria-hidden data-testid="github-dot" className="size-2 rounded-full bg-accent" />
      )}
    </button>
  );
}
