import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";

export interface SettingsLocationState {
  /** Page shown behind the settings modal and restored on close. */
  from?: string;
}

/** Settings sections that moved to the Plugins page (Phase 28), and its filter for each. */
export const MOVED_TO_PLUGINS: Partial<Record<string, string>> = {
  connectors: "connectors",
  extensions: "extensions",
  skills: "skills",
};

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

/**
 * Opens `/settings/<section>` over the current page, remembering where to return. Sections
 * that moved to the Plugins page open it, filtered to that kind.
 */
export function useOpenSettings(): (section?: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (section = "general") => {
      const moved = MOVED_TO_PLUGINS[section];
      if (moved) {
        navigate(`/plugins?kind=${moved}`);
        return;
      }
      const state = location.state as SettingsLocationState | null;
      const from = isSettingsPath(location.pathname) ? (state?.from ?? "/new") : location.pathname;
      navigate(`/settings/${section}`, {
        state: { from } satisfies SettingsLocationState,
        replace: isSettingsPath(location.pathname),
      });
    },
    [navigate, location.pathname, location.state],
  );
}
