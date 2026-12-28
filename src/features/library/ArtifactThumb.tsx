import { Component, useState, type ReactNode } from "react";
import type { Artifact } from "@/bindings";
import { Markdown } from "@/components/markdown/Markdown";
import { KindIcon } from "@/features/artifacts/KindIcon";
import { svgDataUrl } from "@/features/artifacts/kinds";
import { useArtifact } from "@/features/artifacts/queries";
import { FrameView } from "@/features/artifacts/views/FrameView";
import { MermaidView } from "@/features/artifacts/views/MermaidView";
import { cn } from "@/lib/cn";
import { useInView } from "./hooks";

/** How much of a text a picture of it needs. */
const TEXT_SHOWN = 2_000;

/**
 * A small picture of an artifact, drawn from the artifact itself. It is only to look at: nothing
 * in it can be clicked or focused, and screen readers skip it. Web pages and apps run (in the
 * usual sandbox) only as a card in the gallery and only while they are on screen; in a row they
 * show their icon.
 */
export function ArtifactThumb({
  artifact,
  size,
  className,
}: {
  artifact: Artifact;
  size: "card" | "row";
  className?: string;
}) {
  const runs = artifact.kind === "html" || artifact.kind === "react";
  const [ref, inView] = useInView<HTMLSpanElement>(!runs);
  const drawn = !runs || size === "card";
  return (
    <span
      ref={ref}
      aria-hidden
      inert
      className={cn(
        "pointer-events-none relative block overflow-hidden border border-line bg-raised",
        className,
      )}
    >
      {drawn && inView ? (
        <Drawn artifact={artifact} size={size} />
      ) : (
        <Fallback artifact={artifact} size={size} />
      )}
    </span>
  );
}

function Fallback({ artifact, size }: { artifact: Artifact; size: "card" | "row" }) {
  return (
    <span className="flex h-full items-center justify-center bg-sunken text-fg-subtle">
      <KindIcon kind={artifact.kind} className={size === "card" ? "size-8" : "size-[18px]"} />
    </span>
  );
}

function Drawn({ artifact, size }: { artifact: Artifact; size: "card" | "row" }) {
  const { data } = useArtifact(artifact.id);
  const [failed, setFailed] = useState(false);
  const content = data?.versions[data.versions.length - 1]?.content;
  const fallback = <Fallback artifact={artifact} size={size} />;
  if (!content || failed) return fallback;
  switch (artifact.kind) {
    case "svg":
      return (
        <img
          alt=""
          src={svgDataUrl(content)}
          onError={() => setFailed(true)}
          className="size-full bg-white object-contain"
        />
      );
    case "html":
    case "react":
      return (
        <Scaled by={0.25}>
          <FrameView
            key={content}
            kind={artifact.kind}
            content={content}
            title={artifact.title}
            onFail={() => setFailed(true)}
          />
        </Scaled>
      );
    case "mermaid":
      return (
        <Catch fallback={fallback}>
          <Scaled by={size === "card" ? 0.5 : 0.25}>
            <MermaidView content={content} onFail={() => setFailed(true)} />
          </Scaled>
        </Catch>
      );
    case "markdown":
      return (
        <Catch fallback={fallback}>
          <Scaled by={size === "card" ? 0.6 : 0.3}>
            <div className="px-6 py-5">
              <Markdown text={content.slice(0, TEXT_SHOWN)} />
            </div>
          </Scaled>
        </Catch>
      );
    case "code":
      return (
        <Scaled by={size === "card" ? 0.7 : 0.4}>
          <pre className="px-4 py-3 font-mono text-xs text-fg-muted">
            {content.slice(0, TEXT_SHOWN)}
          </pre>
        </Scaled>
      );
  }
}

/** Draws its content large and shows it small, as a sheet seen from further away. */
function Scaled({ by, children }: { by: number; children: ReactNode }) {
  return (
    <span
      className="absolute left-0 top-0 block origin-top-left overflow-hidden text-left"
      style={{ width: `${100 / by}%`, height: `${100 / by}%`, transform: `scale(${by})` }}
    >
      {children}
    </span>
  );
}

/** A picture that can't be drawn must not take the page with it. */
class Catch extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
