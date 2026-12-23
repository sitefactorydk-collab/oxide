import { Link } from "react-router";
import type { BlenderStatus } from "@/bindings";
import { cn } from "@/lib/cn";
import { useBlender } from "./queries";

function words(s: BlenderStatus): string {
  const name = s.server ? `“${s.server}”` : "The Blender connector";
  switch (s.state) {
    case "missing":
      return "Blender isn't connected. The AI makes models through a connector for Blender (MCP for Blender).";
    case "stopped":
      return `${name} isn't running${s.problem ? `: ${s.problem}` : "."}`;
    case "starting":
      return `${name} is starting…`;
    case "closed":
      return "Blender doesn't answer. Open Blender and start its MCP add-on.";
    case "busy":
      return "Blender is busy and hasn't answered yet.";
    case "ready":
      return "Blender is ready.";
  }
}

/** Above the models: how the Blender connector is doing, and what to do about it. */
export function BlenderStrip({ shown }: { shown: boolean }) {
  const { data, refetch, isFetching } = useBlender(shown);
  if (!data) return <span className="flex-1" />;
  const off = data.state === "missing" || data.state === "stopped";
  return (
    <p role="status" className="flex min-w-0 flex-1 items-center gap-2 text-sm text-fg-muted">
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          data.state === "ready" ? "bg-success" : "bg-line-strong",
        )}
      />
      <span className="min-w-0">
        {words(data)}{" "}
        {off && (
          <Link to="/plugins?kind=connectors" className="text-accent hover:underline">
            Open Plugins
          </Link>
        )}
        {data.state === "closed" && (
          <button
            type="button"
            disabled={isFetching}
            onClick={() => void refetch()}
            className="text-accent hover:underline disabled:opacity-60"
          >
            Check again
          </button>
        )}
      </span>
    </p>
  );
}
