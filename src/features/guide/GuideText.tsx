import { ArrowUpRight } from "lucide-react";
import { memo, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import { Link, useNavigate } from "react-router";
import remarkGfm from "remark-gfm";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { openExternal } from "@/lib/links";
import { APP_LINK, guideLink } from "./links";
import { headingId, slugOf } from "./parse";

/** The text of rendered Markdown (a heading can hold bold words). */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node.props as { children?: ReactNode }).children);
  }
  return "";
}

/**
 * A link in the guide. One to a place in Oxide (`app:…`) is a small button. Only the guide's
 * own text can hold those: links in chats go through `Markdown`, which knows nothing of them.
 */
function GuideAnchor({ href, children }: { href?: string; children?: ReactNode }) {
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const link = guideLink(href);
  if (!link) return <>{children}</>;
  switch (link.to) {
    case "topic":
      return <Link to={`/guide/${link.page}${link.slug ? `#${link.slug}` : ""}`}>{children}</Link>;
    case "heading":
      return <Link to={{ hash: link.slug }}>{children}</Link>;
    case "web":
      return (
        <a
          href={link.url}
          title={link.url}
          onClick={(e) => {
            e.preventDefault();
            openExternal(link.url);
          }}
        >
          {children}
        </a>
      );
    default:
      return (
        <button
          type="button"
          onClick={() => (link.to === "settings" ? openSettings(link.target) : navigate(link.path))}
          className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-line-strong bg-raised px-1.5 text-left align-baseline font-sans text-[0.86em] leading-[1.55] text-fg transition-colors hover:bg-hover"
        >
          {children}
          <ArrowUpRight aria-hidden className="size-[0.95em] shrink-0 text-fg-muted" />
        </button>
      );
  }
}

const components: Components = {
  h2: ({ children }) => <h2 id={headingId(slugOf(textOf(children)))}>{children}</h2>,
  h3: ({ children }) => <h3 id={headingId(slugOf(textOf(children)))}>{children}</h3>,
  a: ({ href, children }) => <GuideAnchor href={href}>{children}</GuideAnchor>,
  table: ({ children }) => (
    <div className="ox-table" tabIndex={0} role="region" aria-label="Table">
      <table>{children}</table>
    </div>
  ),
};

const plugins = [remarkGfm];

/** react-markdown drops addresses it doesn't know; `app:` is the guide's own. */
const keepAppLinks = (url: string) => (url.startsWith(APP_LINK) ? url : defaultUrlTransform(url));

export const GuideText = memo(function GuideText({ text }: { text: string }) {
  return (
    <div className="ox-prose select-text">
      <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={keepAppLinks}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
