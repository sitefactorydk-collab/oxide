import { useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { SearchBox } from "@/components/SearchBox";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useDebounced } from "@/lib/useDebounced";
import { ArtifactsTab } from "./ArtifactsTab";
import { ChatsTab } from "./ChatsTab";
import { ToolbarSlot } from "./hooks";
import { RecentsTab } from "./RecentsTab";
import { ScheduledTab } from "./ScheduledTab";

const TABS = [
  { id: "recents", label: "Recents", to: "/library", Body: RecentsTab },
  { id: "artifacts", label: "Artifacts", to: "/library/artifacts", Body: ArtifactsTab },
  { id: "chats", label: "Chats", to: "/library/chats", Body: ChatsTab },
  { id: "scheduled", label: "Scheduled", to: "/library/scheduled", Body: ScheduledTab },
] as const;

/**
 * Your library (Phase 55): everything made in Oxide in one place, with a tab for what was used
 * last, the artifacts, the chats and the scheduled tasks. One search field serves all four and
 * keeps its text from tab to tab.
 */
export function LibraryPage() {
  const t = useT();
  const { tab: id = "recents" } = useParams();
  const tab = TABS.find((x) => x.id === id);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), 150);
  if (!tab) return <Navigate to="/library" replace />;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-library px-6 pb-10 pt-14">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1 className="font-serif text-2xl font-normal leading-tight tracking-tight text-fg">
            {t("nav.library")}
          </h1>
          <SearchBox label="Search the library" value={q} onChange={setQ} className="w-60" />
        </div>
        <div className="mb-7 mt-3 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <nav aria-label={t("nav.library")} className="flex gap-6">
            {TABS.map((x) => (
              <Link
                key={x.id}
                to={x.to}
                aria-current={x === tab ? "page" : undefined}
                className={cn(
                  "border-b-2 pb-0.5 pt-1 text-base transition-colors",
                  x === tab
                    ? "border-fg text-fg"
                    : "border-transparent text-fg-muted hover:text-fg",
                )}
              >
                {x.label}
              </Link>
            ))}
          </nav>
          <div ref={setSlot} className="flex flex-wrap items-center gap-2" />
        </div>
        <ToolbarSlot.Provider value={slot}>
          <tab.Body query={query} />
        </ToolbarSlot.Provider>
      </div>
    </div>
  );
}
