import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import { MOVED_TO_PLUGINS } from "./sections";

export { MOVED_TO_PLUGINS };

export interface SettingsLocationState {
  /** Page shown behind the settings modal and restored on close. */
  from?: string;
}

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

/** The part of a settings path after `/settings/` (`capabilities/chrome`, `voice`, or ""). */
export function settingsSubpath(pathname: string): string {
  return pathname.replace(/^\/settings\/?/, "");
}

/**
 * Opens `/settings/<target>` over the current page, remembering where to return. `target` is a
 * page (`capabilities`), a page and part (`capabilities/chrome`), or an id from before Phase 32
 * (`chrome`, `advanced`): the dialog resolves it, opens the page and scrolls to the part.
 * Sections that moved to the Plugins page open it, filtered to that kind; `plugins` opens it.
 */
export function useOpenSettings(): (target?: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (target = "general") => {
      const moved = MOVED_TO_PLUGINS[target];
      if (moved) {
        navigate(`/plugins?kind=${moved}`);
        return;
      }
      if (target === "plugins") {
        navigate("/plugins");
        return;
      }
      const state = location.state as SettingsLocationState | null;
      const from = isSettingsPath(location.pathname) ? (state?.from ?? "/new") : location.pathname;
      navigate(`/settings/${target}`, {
        state: { from } satisfies SettingsLocationState,
        replace: isSettingsPath(location.pathname),
      });
    },
    [navigate, location.pathname, location.state],
  );
}
