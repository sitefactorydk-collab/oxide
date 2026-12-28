import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { SearchBox } from "@/components/SearchBox";
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { GuideText } from "./GuideText";
import { GUIDE_GROUPS, GUIDE_PAGES, guidePage } from "./pages";
import { headingId, searchGuide, type GuideHit, type GuidePageText } from "./parse";

const addressOf = (hit: GuideHit) =>
  `/guide/${hit.page.id}${hit.section.slug ? `#${hit.section.slug}` : ""}`;

/**
 * The User guide (Phase 56): topics and search on the left, the text on the right; in a narrow
 * window the topics are a menu above the text. The text is English; the page around it follows
 * the interface language.
 */
export function GuidePage() {
  const t = useT();
  const { page: id } = useParams();
  const page = guidePage(id);
  const navigate = useNavigate();
  const { hash, key } = useLocation();
  const [q, setQ] = useState("");
  const query = q.trim();
  const hits = useMemo(() => searchGuide(GUIDE_PAGES, query), [query]);

  // A new topic starts at its top, a link to a heading at that heading. Settings opens over the
  // page without its heading, which must not move the text.
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const slug = decodeURIComponent(hash.slice(1));
    if (slug) document.getElementById(headingId(slug))?.scrollIntoView({ block: "start" });
    else if (shown.current !== page.id && scroller.current) scroller.current.scrollTop = 0;
    shown.current = page.id;
  }, [page.id, hash, key]);

  const at = GUIDE_PAGES.indexOf(page);
  const previous = GUIDE_PAGES[at - 1];
  const next = GUIDE_PAGES[at + 1];

  return (
    <div className="@container min-h-0 flex-1">
      <div className="flex h-full flex-col @3xl:flex-row">
        <div className="flex max-h-[60%] shrink-0 flex-col gap-3 border-b border-line px-4 py-3 @3xl:max-h-none @3xl:w-64 @3xl:border-b-0 @3xl:border-r @3xl:py-4">
          <div className="flex items-center gap-2">
            <TopicMenu page={page} />
            <SearchBox
              label={t("guide.search")}
              value={q}
              onChange={setQ}
              onEnter={() => hits[0] && navigate(addressOf(hits[0]))}
              className="ml-auto w-60 min-w-0 @3xl:w-full"
            />
          </div>
          {query ? (
            <Results hits={hits} query={query} />
          ) : (
            <Topics page={page} className="hidden @3xl:block" />
          )}
        </div>

        <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <article lang="en" className="mx-auto max-w-[44rem] px-6 pb-16 pt-10">
            <h1 className="font-serif text-2xl font-normal leading-tight tracking-tight text-fg">
              {page.title}
            </h1>
            <OnThisPage page={page} />
            <div className="mt-6">
              <GuideText text={page.body} />
            </div>
            <nav
              aria-label={`${t("guide.previous")} / ${t("guide.next")}`}
              className="mt-12 flex justify-between gap-4 border-t border-line pt-5 text-base"
            >
              {previous ? (
                <Link
                  to={`/guide/${previous.id}`}
                  className="inline-flex items-center gap-2 text-fg-muted hover:text-fg"
                >
                  <ArrowLeft aria-hidden className="size-4" />
                  <span className="sr-only">{t("guide.previous")}: </span>
                  {previous.title}
                </Link>
              ) : (
                <span />
              )}
              {next && (
                <Link
                  to={`/guide/${next.id}`}
                  className="inline-flex items-center gap-2 text-fg-muted hover:text-fg"
                >
                  <span className="sr-only">{t("guide.next")}: </span>
                  {next.title}
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
              )}
            </nav>
          </article>
        </div>
      </div>
    </div>
  );
}

/** The topics by group (wide windows). */
function Topics({ page, className }: { page: GuidePageText; className?: string }) {
  const t = useT();
  return (
    <nav aria-label={t("guide.topics")} className={cn("min-h-0 overflow-y-auto", className)}>
      {GUIDE_GROUPS.map((g) => (
        <div key={g.label} className="mb-4">
          <p className="px-2 pb-1 text-xs font-medium text-fg-muted">{g.label}</p>
          {g.pages.map((id) => (
            <Link
              key={id}
              to={`/guide/${id}`}
              aria-current={id === page.id ? "page" : undefined}
              className={cn(
                "block truncate rounded-lg px-2 py-1.5 text-md",
                id === page.id ? "bg-active text-fg" : "text-fg-muted hover:bg-hover hover:text-fg",
              )}
            >
              {guidePage(id).title}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

/** The same topics as a menu (narrow windows). */
function TopicMenu({ page }: { page: GuidePageText }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`${t("guide.topics")}: ${page.title}`}
          className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-base text-fg hover:bg-hover data-[state=open]:bg-hover @3xl:hidden"
        >
          <span className="truncate">{page.title}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
        </button>
      </MenuTrigger>
      <MenuContent
        align="start"
        collisionPadding={8}
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[200px] overflow-y-auto"
      >
        {GUIDE_GROUPS.map((g) => (
          <div key={g.label} role="group" aria-label={g.label}>
            <MenuLabel>{g.label}</MenuLabel>
            {g.pages.map((id) => (
              <MenuItem key={id} onSelect={() => navigate(`/guide/${id}`)}>
                {guidePage(id).title}
              </MenuItem>
            ))}
          </div>
        ))}
      </MenuContent>
    </MenuRoot>
  );
}

function Results({ hits, query }: { hits: GuideHit[]; query: string }) {
  const t = useT();
  if (hits.length === 0) {
    return (
      <p role="status" className="px-2 text-base text-fg-muted">
        {t("guide.noMatch", { query })}
      </p>
    );
  }
  return (
    <ul aria-label={t("guide.results")} className="-mx-1 min-h-0 overflow-y-auto px-1">
      {hits.map((h) => (
        <li key={addressOf(h)}>
          <Link to={addressOf(h)} className="block rounded-lg px-2 py-1.5 hover:bg-hover">
            <span className="block text-base text-fg">
              {h.section.slug ? `${h.page.title} › ${h.section.heading}` : h.page.title}
            </span>
            {h.snippet && <span className="line-clamp-2 text-sm text-fg-muted">{h.snippet}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Links to the headings of a topic that has several. */
function OnThisPage({ page }: { page: GuidePageText }) {
  const t = useT();
  const headings = page.sections.filter((s) => s.level === 2);
  if (headings.length < 4) return null;
  return (
    <nav
      aria-label={t("settings.onThisPage")}
      className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-base"
    >
      {headings.map((s) => (
        <Link
          key={s.slug}
          to={`/guide/${page.id}#${s.slug}`}
          className="text-fg-muted underline decoration-line-strong underline-offset-4 hover:text-fg"
        >
          {s.heading}
        </Link>
      ))}
    </nav>
  );
}
