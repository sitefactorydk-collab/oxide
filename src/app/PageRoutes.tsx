import type { ReactNode } from "react";
import { Link, Navigate, useRoutes, type Location } from "react-router";
import { AppPage } from "@/features/apps/AppPage";
import { AppsPage } from "@/features/apps/AppsPage";
import { BuilderPage } from "@/features/builder/BuilderPage";
import { BenchmarksPage } from "@/features/benchmarks/BenchmarksPage";
import { RunDetailsPage } from "@/features/benchmarks/RunDetailsPage";
import { ChatPage } from "@/features/chat/ChatPage";
import { GamePage } from "@/features/games/GamePage";
import { GamesPage } from "@/features/games/GamesPage";
import { GuidePage } from "@/features/guide/GuidePage";
import { HomePage } from "@/features/home/HomePage";
import { LibraryPage } from "@/features/library/LibraryPage";
import { PluginsPage } from "@/features/plugins/PluginsPage";
import { ProjectPage } from "@/features/projects/ProjectPage";
import { ProjectsPage } from "@/features/projects/ProjectsPage";
import { TemplatePage } from "@/features/projects/TemplatePage";
import { TaskPage } from "@/features/scheduled/TaskPage";
import { StudioHome } from "@/features/studio/StudioShell";
import { PAGE_PATHS, type PagePath } from "./paths";

const PAGES: Record<PagePath, ReactNode> = {
  "/": <Navigate to="/new" replace />,
  "/new": <HomePage />,
  "/chat/:id": <ChatPage />,
  "/library/:tab?": <LibraryPage />,
  // The library's tabs were pages of their own before (Phase 55).
  "/chats": <Navigate to="/library/chats" replace />,
  "/projects": <ProjectsPage />,
  "/project/:id": <ProjectPage />,
  "/template/:id": <TemplatePage />,
  "/artifacts": <Navigate to="/library/artifacts" replace />,
  "/benchmarks": <BenchmarksPage />,
  "/benchmarks/runs/:id": <RunDetailsPage />,
  "/studio": <StudioHome />,
  "/studio/apps": <AppsPage />,
  "/studio/games": <GamesPage />,
  "/studio/games/:id": <GamePage />,
  "/apps": <Navigate to="/studio/apps" replace />,
  "/apps/:id": <AppPage />,
  "/apps/:id/build": <BuilderPage />,
  "/scheduled": <Navigate to="/library/scheduled" replace />,
  "/scheduled/:id": <TaskPage />,
  "/plugins": <PluginsPage />,
  "/guide/:page?": <GuidePage />,
};

/**
 * Page routes. `/settings/*` is not here: settings is a modal over whichever page was open,
 * so `AppLayout` renders these routes against that background location.
 */
export function PageRoutes({ location }: { location: string | Partial<Location> }) {
  return useRoutes(
    [
      ...PAGE_PATHS.map((path) => ({ path, element: PAGES[path] })),
      { path: "*", element: <NotFound /> },
    ],
    location,
  );
}

function NotFound() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3">
      <p className="font-serif text-2xl text-fg">Nothing here</p>
      <Link to="/new" className="text-accent hover:underline">
        Go to a new chat
      </Link>
    </div>
  );
}
