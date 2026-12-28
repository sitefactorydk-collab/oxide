import { Check, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { SearchKeyKind, WebSearchProvider } from "@/bindings";
import {
  DEFAULT_SETTINGS,
  useSetWebSearchSettings,
  useSettings,
} from "@/features/settings/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { settingsInputClass } from "@/features/settings/classes";
import { useSearchKeys, useSetSearchKey, useTestSearch } from "./queries";
import { RadioRows, RowButton, SettingRow, SettingsGroup, Toggle } from "@/features/settings/ui";

const PROVIDERS: Array<{ id: WebSearchProvider; label: string; hint: string }> = [
  { id: "none", label: "Off", hint: "Models get no web search tool (web fetch still works)." },
  { id: "brave", label: "Brave Search", hint: "Brave Search API. Needs an API key." },
  { id: "tavily", label: "Tavily", hint: "Search made for AI agents. Needs an API key." },
  { id: "searxng", label: "SearXNG", hint: "Your own SearXNG instance, with JSON output on." },
];

/** Settings → Capabilities → Web search: which service `web_search` uses, keys and a test. */
export function WebSearchSection() {
  const { data } = useSettings();
  const ws = (data ?? DEFAULT_SETTINGS).webSearch;
  const set = useSetWebSearchSettings();
  const keys = useSearchKeys();
  const setKey = useSetSearchKey();
  const test = useTestSearch();
  const [typed, setTyped] = useState("");
  const [url, setUrl] = useState(ws.searxngUrl);
  useEffect(() => setUrl(ws.searxngUrl), [ws.searxngUrl]);
  useEffect(() => {
    setTyped("");
    test.reset();
    // Reset when the service changes only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.provider]);

  const keyKind: SearchKeyKind | null =
    ws.provider === "brave" ? "brave" : ws.provider === "tavily" ? "tavily" : null;
  const hint = keyKind ? keys.data?.[keyKind] : null;

  return (
    <>
      <SettingsGroup
        title="Search service"
        description="Web search can be switched off per chat in the menu beside the model. Web fetch (reading a page by URL) needs no service."
      >
        <RadioRows<WebSearchProvider>
          label="Search service"
          value={ws.provider}
          onChange={(provider) => set({ provider })}
          options={PROVIDERS}
        />
        {keyKind && (
          <SettingRow
            label="API key"
            description={hint ? `Saved (${hint}).` : "Stored in your system’s keychain."}
            control={
              <>
                <input
                  type="password"
                  aria-label="API key"
                  autoComplete="off"
                  placeholder={hint ? `Saved (${hint})` : "Paste your key"}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  className={cn(settingsInputClass, "w-56")}
                />
                <RowButton
                  primary
                  disabled={typed.trim() === "" || setKey.isPending}
                  onClick={() =>
                    setKey.mutate(
                      { service: keyKind, key: typed.trim() },
                      { onSuccess: () => setTyped("") },
                    )
                  }
                >
                  Save key
                </RowButton>
                {hint && (
                  <RowButton onClick={() => setKey.mutate({ service: keyKind, key: null })}>
                    Remove
                  </RowButton>
                )}
              </>
            }
          >
            {setKey.error && <p className="text-sm text-danger">{errorMessage(setKey.error)}</p>}
          </SettingRow>
        )}
        {ws.provider === "searxng" && (
          <SettingRow
            label="SearXNG URL"
            description={
              <>
                Oxide calls <code>/search?format=json</code>; enable <code>json</code> under{" "}
                <code>search.formats</code> in the instance’s settings.yml.
              </>
            }
            control={
              <input
                type="url"
                aria-label="SearXNG URL"
                placeholder="http://localhost:8888"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onBlur={() => url !== ws.searxngUrl && set({ searxngUrl: url.trim() })}
                className={cn(settingsInputClass, "w-64")}
              />
            }
          />
        )}
        {ws.provider !== "none" && (
          <SettingRow
            label="Test"
            description="Runs one search with these settings."
            control={
              <RowButton
                disabled={test.isPending}
                onClick={() =>
                  test.mutate({
                    settings: { ...ws, searxngUrl: url.trim() },
                    key: typed.trim() || null,
                  })
                }
              >
                {test.isPending && <Loader2 className="animate-spin" />}
                Test search
              </RowButton>
            }
          >
            {test.data && (
              <p role="status" className={cn("text-sm", test.data.ok ? "text-fg" : "text-danger")}>
                {test.data.ok && <Check className="mr-1 inline size-4 text-success" />}
                {test.data.message}
                {test.data.sample.length > 0 && (
                  <span className="text-fg-subtle"> {test.data.sample.join(" · ")}</span>
                )}
              </p>
            )}
            {test.error && <p className="text-sm text-danger">{errorMessage(test.error)}</p>}
          </SettingRow>
        )}
      </SettingsGroup>
      <SettingsGroup title="Anthropic">
        <Toggle
          label="Use Anthropic’s web search on Anthropic models"
          hint="Anthropic runs the search itself (billed by Anthropic per search)."
          more="When off, Anthropic models use the service above like the others."
          checked={ws.anthropicNative}
          onChange={(anthropicNative) => set({ anthropicNative })}
        />
      </SettingsGroup>
    </>
  );
}
