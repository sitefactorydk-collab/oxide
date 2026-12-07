import { PermissionsSection } from "@/features/tools/PermissionsSection";
import { MyReports, ReportButtons } from "@/features/reports/MyReports";
import { WebSearchSection } from "@/features/tools/WebSearchSection";
import { MemorySection } from "@/features/memory/MemorySection";
import { DesktopSection } from "@/features/desktop/DesktopSection";
import { MovedToPlugins } from "@/features/plugins/MovedToPlugins";
import { PythonSection } from "@/features/python/PythonSection";
import { BrowserSection } from "@/features/browser/BrowserSection";
import { ChromeSection } from "@/features/chrome/ChromeSection";
import { ComputerSection } from "@/features/computer/ComputerSection";
import { DataSection } from "@/features/data/DataSection";
import { UpdatesCard } from "@/features/data/UpdatesCard";
import { SandboxSection } from "@/features/sandbox/SandboxSection";
import { VoiceSection } from "@/features/dictation/VoiceSection";
import { GenerationSection } from "@/features/generation/GenerationSection";
import { GitHubSection } from "@/features/github/GitHubSection";
import { UsageSection } from "@/features/usage/UsageSection";
import { useT, type MessageKey } from "@/i18n";
import type { ToolSteps, UiLanguage } from "@/bindings";
import { ArrowDown, ArrowUpRight, Monitor, Moon, Search, Sun, X } from "lucide-react";
import { Dialog } from "radix-ui";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { commands, type AppMetrics, type PingResponse } from "@/bindings";
import { OxideMark } from "@/components/OxideMark";
import { IconButton } from "@/components/ui/IconButton";
import { useNavigate } from "react-router";
import { useCreateDemoConversation } from "@/features/chats/queries";
import { useNewChatModel } from "@/features/models/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { type ChatFont, type ThemePref, useUi } from "@/stores/ui";
import { DeveloperSection } from "@/features/mcp/DeveloperSection";
import { ModelsSection } from "@/features/models/ModelsSection";
import { ProvidersSection } from "@/features/providers/ProvidersSection";
import {
  useSetChatFont,
  useSetLanguage,
  useSetProfileName,
  useSetTheme,
  useSetToolSteps,
  useToolSteps,
} from "./queries";
import { PrivacyNote } from "./PrivacyNote";
import {
  pageLabelKey,
  partLabelKey,
  resolveSettings,
  searchSettings,
  SETTINGS_GROUPS,
  SETTINGS_PAGES,
  type SettingsHit,
  type SettingsPage,
} from "./sections";

/**
 * Settings (Phase 32): 13 pages in four groups, a search box, and pages made of parts. `target`
 * is what follows `/settings/` (a page, `page/part`, or an id from before Phase 32); a part is
 * scrolled into view and its heading briefly highlighted.
 */
export function SettingsDialog({
  open,
  target,
  navKey,
  onSelect,
  onClose,
}: {
  open: boolean;
  target: string | undefined;
  /** Changes on every navigation, so opening the same part again scrolls to it again. */
  navKey?: string;
  onSelect: (target: string) => void;
  onClose: () => void;
}) {
  const { page, part, movedTo } = resolveSettings(target);
  const t = useT();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  // Opened at a part: scroll it into view (again once data has filled the parts above it)
  // and highlight its heading for a moment.
  useEffect(() => {
    if (!open) return;
    if (!part) {
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      setFlash(null);
      return;
    }
    const scroll = () =>
      document.getElementById(`part-${part}`)?.scrollIntoView({ block: "start" });
    const timers = [setTimeout(scroll, 0), setTimeout(scroll, 300)];
    setFlash(part);
    const off = setTimeout(() => setFlash(null), 1600);
    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(off);
    };
  }, [open, page.id, part, navKey]);

  // `/settings/plugins` is the Plugins page itself.
  useEffect(() => {
    if (open && page.href && !movedTo) navigate(page.href, { replace: true });
  }, [open, page.href, movedTo, navigate]);

  const openPage = (p: SettingsPage, partId?: string) => {
    setQuery("");
    if (p.href) navigate(p.href);
    else onSelect(partId ? `${p.id}/${partId}` : p.id);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={(e) => {
            // Esc first clears a search, then closes.
            if (query) {
              e.preventDefault();
              setQuery("");
              searchRef.current?.focus();
            }
          }}
          className="ox-pop fixed left-1/2 top-1/2 z-50 flex h-[min(680px,calc(100vh-64px))] w-[min(960px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-line bg-app shadow-lg outline-none"
        >
          <nav
            aria-label={t("settings.sections")}
            className="flex w-56 shrink-0 flex-col gap-px overflow-y-auto border-r border-line bg-sidebar p-2"
          >
            <Dialog.Title className="px-2.5 pb-3 pt-2 font-serif text-xl font-normal text-fg">
              {t("settings.title")}
            </Dialog.Title>
            <SearchBox
              inputRef={searchRef}
              query={query}
              onChange={setQuery}
              onOpen={(hit) => openPage(hit.page, hit.part)}
            />
            {query.trim() ? (
              <SearchResults query={query} onOpen={(hit) => openPage(hit.page, hit.part)} />
            ) : (
              <PageList activeId={page.id} onOpen={(p) => openPage(p)} />
            )}
          </nav>
          <div className="relative flex min-w-0 flex-1 flex-col">
            <div className="absolute right-3 top-3 z-10">
              <Dialog.Close asChild>
                <IconButton tooltip={false} label={t("settings.close")}>
                  <X className="size-[18px]" />
                </IconButton>
              </Dialog.Close>
            </div>
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-10 py-8">
              <h2 className="mb-1 font-serif text-2xl font-normal text-fg">
                {t(pageLabelKey(page.id))}
              </h2>
              <p className="mb-8 text-md text-fg-muted">{page.blurb}</p>
              {movedTo ? (
                <MovedToPlugins kind={movedTo} what={MOVED_WHAT[movedTo] ?? movedTo} />
              ) : (
                <PageParts
                  page={page}
                  current={part}
                  flash={flash}
                  onJump={(partId) => onSelect(`${page.id}/${partId}`)}
                />
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const MOVED_WHAT: Partial<Record<string, string>> = {
  connectors: "Connectors",
  extensions: "Extensions",
  skills: "Skills",
};

/** The 13 entries, group by group with thin dividers (group names aren't shown). */
function PageList({
  activeId,
  onOpen,
}: {
  activeId: string;
  onOpen: (page: SettingsPage) => void;
}) {
  const t = useT();
  return (
    <>
      {SETTINGS_GROUPS.map((group, i) => (
        <div
          key={group}
          role="group"
          aria-label={t(`settings.group.${group}` as MessageKey)}
          className={cn("flex flex-col gap-px", group === "bottom" && "mt-auto")}
        >
          {i > 0 && <hr aria-hidden className="mx-2.5 my-1.5 border-line" />}
          {SETTINGS_PAGES.filter((p) => p.group === group).map((p) => {
            const Icon = p.icon;
            const active = p.id === activeId;
            return (
              <button
                key={p.id}
                type="button"
                aria-current={active ? "page" : undefined}
                title={p.href ? t("settings.opensPlugins") : undefined}
                onClick={() => onOpen(p)}
                className={cn(
                  "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-md transition-colors",
                  active ? "bg-active text-fg" : "text-fg-muted hover:bg-hover hover:text-fg",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t(pageLabelKey(p.id))}</span>
                {p.href && <ArrowUpRight aria-hidden className="size-3.5 shrink-0 opacity-70" />}
              </button>
            );
          })}
        </div>
      ))}
    </>
  );
}

function hitLabel(t: ReturnType<typeof useT>, hit: SettingsHit): string {
  const page = t(pageLabelKey(hit.page.id));
  return hit.part ? `${page} › ${t(partLabelKey(hit.part))}` : page;
}

/** Search at the top of the list (Ctrl/Cmd+F focuses it); Enter opens the first result. */
function SearchBox({
  inputRef,
  query,
  onChange,
  onOpen,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onChange: (q: string) => void;
  onOpen: (hit: SettingsHit) => void;
}) {
  const t = useT();
  return (
    <div className="relative mb-2 px-0.5">
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle"
      />
      <input
        ref={inputRef}
        type="search"
        aria-label={t("settings.search")}
        placeholder={t("settings.searchPlaceholder")}
        value={query}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            const first = searchSettings(query)[0];
            if (first) {
              e.preventDefault();
              onOpen(first);
            }
          }
        }}
        className="h-8 w-full rounded-lg border border-line bg-raised pl-8 pr-2 text-base text-fg outline-none placeholder:text-fg-subtle focus:border-accent [&::-webkit-search-cancel-button]:hidden"
      />
    </div>
  );
}

/** Results replace the list while typing: "Page › Part"; a click opens it at the part. */
function SearchResults({ query, onOpen }: { query: string; onOpen: (hit: SettingsHit) => void }) {
  const t = useT();
  const hits = searchSettings(query);
  if (hits.length === 0) {
    return (
      <p role="status" className="px-2.5 py-2 text-base text-fg-muted">
        {t("settings.noMatch")}
      </p>
    );
  }
  return (
    <ul aria-label={t("settings.results")} className="flex flex-col gap-px">
      {hits.map((hit, i) => {
        const Icon = hit.page.icon;
        return (
          <li key={`${hit.page.id}/${hit.part ?? ""}`}>
            <button
              type="button"
              onClick={() => onOpen(hit)}
              className={cn(
                "flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-md transition-colors hover:bg-hover hover:text-fg",
                i === 0 ? "text-fg" : "text-fg-muted",
              )}
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{hitLabel(t, hit)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A page's parts one after the other, each under its own heading (none when the page has a
 * single part); more than two parts get a jump row under the title.
 */
function PageParts({
  page,
  current,
  flash,
  onJump,
}: {
  page: SettingsPage;
  /** The part the page was opened at (its chip in the jump row is marked). */
  current: string | undefined;
  flash: string | null;
  onJump: (part: string) => void;
}) {
  const t = useT();
  if (page.parts.length === 1) return <PartBody id={(page.parts[0] as { id: string }).id} />;
  return (
    <>
      {page.parts.length > 2 && (
        <nav aria-label={t("settings.onThisPage")} className="-mt-3 mb-10 flex flex-wrap gap-2">
          {page.parts.map((p) => {
            const here = p.id === current;
            return (
              <button
                key={p.id}
                type="button"
                aria-current={here ? "location" : undefined}
                onClick={() => onJump(p.id)}
                className={cn(
                  "group inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors",
                  here
                    ? "border-line-strong bg-active text-fg"
                    : "border-line bg-raised text-fg-muted hover:border-line-strong hover:bg-hover hover:text-fg",
                )}
              >
                {t(partLabelKey(p.id))}
                <ArrowDown
                  aria-hidden
                  className={cn(
                    "size-3.5 transition-transform group-hover:translate-y-px",
                    here ? "text-fg-muted" : "text-fg-subtle group-hover:text-fg-muted",
                  )}
                />
              </button>
            );
          })}
        </nav>
      )}
      {page.parts.map((p) => (
        <div key={p.id} className="mb-12 last:mb-0">
          <h3
            id={`part-${p.id}`}
            data-flash={flash === p.id ? "" : undefined}
            className={cn(
              "-mx-2 mb-4 scroll-mt-4 rounded-md px-2 py-0.5 text-lg font-medium text-fg transition-colors duration-500",
              flash === p.id && "bg-accent-soft",
            )}
          >
            {t(partLabelKey(p.id))}
          </h3>
          <PartBody id={p.id} />
        </div>
      ))}
    </>
  );
}

function PartBody({ id }: { id: string }) {
  switch (id) {
    case "name":
      return <NameField />;
    case "language":
      return <LanguageField />;
    case "theme":
      return <ThemeField />;
    case "chat-font":
      return <ChatFontField />;
    case "tool-steps":
      return <ToolStepsField />;
    case "github":
      return <GitHubSection />;
    case "providers":
      return <ProvidersSection />;
    case "models":
      return <ModelsSection />;
    case "generation":
      return <GenerationSection />;
    case "voice":
      return <VoiceSection />;
    case "web-search":
      return <WebSearchSection />;
    case "browser":
      return <BrowserSection />;
    case "chrome":
      return <ChromeSection />;
    case "computer":
      return <ComputerSection />;
    case "sandbox":
      return <SandboxSection />;
    case "permissions":
      return <PermissionsSection />;
    case "memory":
      return <MemorySection />;
    case "desktop":
      return <DesktopSection />;
    case "usage":
      return <UsageSection />;
    case "data":
      return <DataSection />;
    case "privacy":
      return <PrivacyNote />;
    case "mcp":
      return <DeveloperSection />;
    case "python":
      return <PythonSection />;
    case "about":
      return <AboutSection />;
    default:
      return null;
  }
}

/** A setting under its part heading (the heading names it), with an optional hint below. */
function Field({ hint, children }: { hint?: string; children: ReactNode }) {
  return (
    <div>
      {children}
      {hint && <p className="mt-2 text-sm text-fg-subtle">{hint}</p>}
    </div>
  );
}

/** General → Your name. */
function NameField() {
  const userName = useUi((s) => s.userName);
  const setUserName = useSetProfileName();
  return (
    <Field hint="What Oxide calls you in the greeting on the new chat screen.">
      <input
        aria-label="Your name"
        value={userName}
        onChange={(e) => setUserName(e.target.value)}
        placeholder="Your name"
        className="h-10 w-80 max-w-full rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none focus:border-accent"
      />
    </Field>
  );
}

function Choice({
  selected,
  onClick,
  children,
  label,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "flex w-36 flex-col items-stretch gap-2 rounded-xl border p-2 text-left text-base transition-colors",
        selected ? "border-accent ring-2 ring-accent-soft" : "border-line hover:border-line-strong",
      )}
    >
      {children}
    </button>
  );
}

function ThemePreview({ mode }: { mode: "light" | "dark" | "split" }) {
  // Miniature window drawn with the real tokens of each theme (scoped via data-theme).
  const pane = (theme: "light" | "dark") => (
    <div data-theme={theme} className="flex h-full flex-1 bg-app">
      <div className="h-full w-1/3 border-r border-line bg-sidebar" />
      <div className="flex flex-1 flex-col justify-end gap-1 p-1.5">
        <div className="ml-auto h-1.5 w-2/3 rounded-full bg-bubble" />
        <div className="h-1.5 w-full rounded-full bg-line-strong" />
        <div className="h-3 w-full rounded-md border border-line bg-raised" />
      </div>
    </div>
  );
  return (
    <div className="flex h-20 overflow-hidden rounded-lg border border-line">
      {mode === "split" ? (
        <>
          {pane("light")}
          {pane("dark")}
        </>
      ) : (
        pane(mode)
      )}
    </div>
  );
}

/** Appearance → Theme. */
function ThemeField() {
  const theme = useUi((s) => s.theme);
  const setTheme = useSetTheme();
  const themes: Array<{
    id: ThemePref;
    label: string;
    icon: ReactNode;
    preview: "light" | "dark" | "split";
  }> = [
    { id: "light", label: "Light", icon: <Sun className="size-4" />, preview: "light" },
    { id: "dark", label: "Dark", icon: <Moon className="size-4" />, preview: "dark" },
    { id: "system", label: "Match system", icon: <Monitor className="size-4" />, preview: "split" },
  ];
  return (
    <Field>
      <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-3">
        {themes.map((t) => (
          <Choice
            key={t.id}
            label={t.label}
            selected={theme === t.id}
            onClick={() => setTheme(t.id)}
          >
            <ThemePreview mode={t.preview} />
            <span className="flex items-center gap-2 px-1 text-fg">
              {t.icon}
              {t.label}
            </span>
          </Choice>
        ))}
      </div>
    </Field>
  );
}

/** Appearance → Chat font. */
function ChatFontField() {
  const chatFont = useUi((s) => s.chatFont);
  const setChatFont = useSetChatFont();
  const fonts: Array<{ id: ChatFont; label: string; sample: string }> = [
    { id: "serif", label: "Serif", sample: "font-serif" },
    { id: "sans", label: "Sans", sample: "font-sans" },
    { id: "system", label: "System", sample: "[font-family:var(--ox-font-system)]" },
  ];
  return (
    <Field hint="Used for replies. Your own messages and the interface always use Inter.">
      <div role="radiogroup" aria-label="Chat font" className="flex flex-wrap gap-3">
        {fonts.map((f) => (
          <Choice
            key={f.id}
            label={f.label}
            selected={chatFont === f.id}
            onClick={() => setChatFont(f.id)}
          >
            <span
              className={cn(
                "flex h-14 items-center justify-center rounded-lg bg-sunken text-2xl text-fg",
                f.sample,
              )}
            >
              Aa
            </span>
            <span className="px-1 text-fg">{f.label}</span>
          </Choice>
        ))}
      </div>
    </Field>
  );
}

/** Appearance → Show tool steps (Phase 24). */
function ToolStepsField() {
  const t = useT();
  const value = useToolSteps();
  const set = useSetToolSteps();
  const options: Array<{ id: ToolSteps; label: string }> = [
    { id: "collapsed", label: t("settings.toolStepsCollapsed") },
    { id: "expanded", label: t("settings.toolStepsExpanded") },
  ];
  return (
    <Field hint={t("settings.toolStepsHint")}>
      <div role="radiogroup" aria-label={t("settings.toolSteps")} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            onClick={() => set(o.id)}
            className={cn(
              "h-9 rounded-lg border px-3 text-base transition-colors",
              value === o.id
                ? "border-accent text-fg ring-2 ring-accent-soft"
                : "border-line text-fg-muted hover:border-line-strong hover:text-fg",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Field>
  );
}

/** General → Language (in Appearance before Phase 32). */
function LanguageField() {
  const t = useT();
  const language = useUi((s) => s.language);
  const setLanguage = useSetLanguage();
  const options: Array<{ id: UiLanguage; label: string }> = [
    { id: "system", label: t("settings.languageSystem") },
    { id: "en", label: "English" },
    { id: "da", label: "Dansk" },
  ];
  return (
    <Field hint={t("settings.languageHint")}>
      <div role="radiogroup" aria-label={t("settings.language")} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={language === o.id}
            onClick={() => setLanguage(o.id)}
            className={cn(
              "h-9 rounded-lg border px-3 text-base transition-colors",
              language === o.id
                ? "border-accent text-fg ring-2 ring-accent-soft"
                : "border-line text-fg-muted hover:border-line-strong hover:text-fg",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Field>
  );
}

function AboutSection() {
  const [info, setInfo] = useState<PingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<AppMetrics | null>(null);
  useEffect(() => {
    let alive = true;
    commands
      .ping("Oxide")
      .then((r) => alive && setInfo(r))
      .catch((e: unknown) => alive && setError(String(e)));
    commands
      .appMetrics()
      .then((m) => alive && setMetrics(m))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="flex items-start gap-5">
      <OxideMark className="size-16 shrink-0" />
      {/* min-w-0: long report titles in My reports truncate instead of widening the page. */}
      <div className="min-w-0 flex-1 text-md">
        <p className="font-serif text-xl text-fg">Oxide</p>
        <p className="text-fg-muted" data-testid="about-version">
          {info
            ? `Version ${info.appVersion} · core ${info.coreVersion}`
            : error
              ? "Backend not reachable (browser preview)"
              : "Checking backend…"}
        </p>
        {metrics && (metrics.startupMs !== null || metrics.memoryBytes !== null) && (
          <p className="text-sm text-fg-subtle" data-testid="about-metrics">
            {[
              metrics.startupMs !== null && `Started in ${(metrics.startupMs / 1000).toFixed(1)} s`,
              metrics.memoryBytes !== null &&
                `${Math.round(metrics.memoryBytes / (1024 * 1024))} MB in use (Oxide itself; the window’s web view counts separately)`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        <p className="mt-4 max-w-md text-base text-fg-muted">
          A desktop AI assistant written in Rust on Tauri. Fonts: Inter, Source Serif 4 and
          JetBrains Mono (SIL Open Font License); KaTeX fonts for math (SIL OFL). Icons: Lucide
          (ISC). Syntax highlighting: Shiki (MIT).
        </p>
        <UpdatesCard />
        <div className="mt-6 flex flex-col gap-4">
          <ReportButtons />
          <MyReports />
        </div>
        {import.meta.env.DEV && <DemoChatButton />}
      </div>
    </div>
  );
}

/** Development builds: a 50-message chat with code, math and images, for checking rendering. */
function DemoChatButton() {
  const [modelId] = useNewChatModel();
  const create = useCreateDemoConversation();
  const navigate = useNavigate();
  return (
    <div className="mt-6 rounded-xl border border-dashed border-line-strong p-4">
      <p className="text-base font-medium text-fg">Developer tools</p>
      <p className="mt-1 text-sm text-fg-muted">
        Creates a 50-message chat with code, math, tables, images and a PDF. Nothing is sent to a
        model.
      </p>
      <button
        type="button"
        disabled={create.isPending}
        onClick={() => create.mutate(modelId, { onSuccess: (c) => navigate(`/chat/${c.id}`) })}
        className="mt-3 h-8 rounded-lg border border-line bg-raised px-3 text-sm text-fg hover:bg-hover disabled:opacity-50"
      >
        {create.isPending ? "Creating…" : "Create demo chat"}
      </button>
      {create.error && <p className="mt-2 text-sm text-danger">{errorMessage(create.error)}</p>}
    </div>
  );
}
