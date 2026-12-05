import { ArrowRight, Plug } from "lucide-react";
import { useNavigate } from "react-router";

/**
 * Settings → Connectors, Extensions and Skills (Phase 28): they moved to the Plugins page,
 * with everything else models can use. This says so and opens the page filtered to the kind.
 */
export function MovedToPlugins({ kind, what }: { kind: string; what: string }) {
  const navigate = useNavigate();
  return (
    <div className="flex max-w-xl flex-col items-start gap-4 rounded-xl border border-line bg-raised p-6">
      <Plug aria-hidden className="size-6 text-accent" />
      <div>
        <p className="text-md text-fg">{what} moved to the Plugins page.</p>
        <p className="mt-1 text-base text-fg-muted">
          Connectors, desktop extensions, skills and Oxide’s built-in tools are listed there
          together, with search, a switch for each and one Add menu. Their settings are kept as they
          were.
        </p>
      </div>
      <button
        type="button"
        onClick={() => navigate(`/plugins?kind=${kind}`)}
        className="inline-flex h-9 items-center gap-2 rounded-lg bg-fg px-3.5 text-base font-medium text-app transition-opacity hover:opacity-90 [&_svg]:size-4"
      >
        Open Plugins
        <ArrowRight />
      </button>
    </div>
  );
}
