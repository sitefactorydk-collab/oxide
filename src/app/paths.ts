/**
 * The address of every page (Phase 56). `PageRoutes` must have a page for each, and the User
 * guide's tests check its links against them.
 */
export const PAGE_PATHS = [
  "/",
  "/new",
  "/chat/:id",
  "/library/:tab?",
  "/chats",
  "/projects",
  "/project/:id",
  "/template/:id",
  "/artifacts",
  "/benchmarks",
  "/benchmarks/runs/:id",
  "/studio",
  "/studio/apps",
  "/studio/games",
  "/studio/games/:id",
  "/apps",
  "/apps/:id",
  "/apps/:id/build",
  "/scheduled",
  "/scheduled/:id",
  "/plugins",
  "/guide/:page?",
] as const;

export type PagePath = (typeof PAGE_PATHS)[number];
