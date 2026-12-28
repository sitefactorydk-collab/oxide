import { Link, Navigate, useRoutes, type Location } from "react-router";
import { AppPage } from "@/features/apps/AppPage";
import { AppsPage } from "@/features/apps/AppsPage";
import { BuilderPage } from "@/features/builder/BuilderPage";
import { BenchmarksPage } from "@/features/benchmarks/BenchmarksPage";
import { RunDetailsPage } from "@/features/benchmarks/RunDetailsPage";
import { ChatPage } from "@/features/chat/ChatPage";
import { GamePage } from "@/features/games/GamePage";
import { GamesPage } from "@/features/games/GamesPage";
import { HomePage } from "@/features/home/HomePage";
import { LibraryPage } from "@/features/library/LibraryPage";
import { PluginsPage } from "@/features/plugins/PluginsPage";
import { ProjectPage } from "@/features/projects/ProjectPage";
import { ProjectsPage } from "@/features/projects/ProjectsPage";
import { TaskPage } from "@/features/scheduled/TaskPage";
import { StudioHome } from "@/features/studio/StudioShell";

/**
 * Page routes. `/settings/*` is not here: settings is a modal over whichever page was open,
 * so `AppLayout` renders these routes against that background location.
 */
export function PageRoutes({ location }: { location: string | Partial<Location> }) {
  return useRoutes(
    [
      { path: "/", element: <Navigate to="/new" replace /> },
      { path: "/new", element: <HomePage /> },
      { path: "/chat/:id", element: <ChatPage /> },
      { path: "/library/:tab?", element: <LibraryPage /> },
      // The library's tabs were pages of their own before (Phase 55).
      { path: "/chats", element: <Navigate to="/library/chats" replace /> },
      { path: "/projects", element: <ProjectsPage /> },
      { path: "/project/:id", element: <ProjectPage /> },
      { path: "/artifacts", element: <Navigate to="/library/artifacts" replace /> },
      { path: "/benchmarks", element: <BenchmarksPage /> },
      { path: "/benchmarks/runs/:id", element: <RunDetailsPage /> },
      { path: "/studio", element: <StudioHome /> },
      { path: "/studio/apps", element: <AppsPage /> },
      { path: "/studio/games", element: <GamesPage /> },
      { path: "/studio/games/:id", element: <GamePage /> },
      { path: "/apps", element: <Navigate to="/studio/apps" replace /> },
      { path: "/apps/:id", element: <AppPage /> },
      { path: "/apps/:id/build", element: <BuilderPage /> },
      { path: "/scheduled", element: <Navigate to="/library/scheduled" replace /> },
      { path: "/scheduled/:id", element: <TaskPage /> },
      { path: "/plugins", element: <PluginsPage /> },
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
