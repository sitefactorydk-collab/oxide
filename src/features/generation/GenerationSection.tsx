import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Film, ImageIcon, Music, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  commands,
  type GenerationEndpoint,
  type GenerationKind,
  type GenerationTest,
} from "@/bindings";
import { useProviders } from "@/features/providers/queries";
import {
  DEFAULT_SETTINGS,
  useSetGenerationSettings,
  useSettings,
} from "@/features/settings/queries";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { settingsInputClass } from "@/features/settings/classes";
import {
  RowButton,
  Select,
  SettingRow,
  SettingsGroup,
  SettingsIntro,
  TextInput,
} from "@/features/settings/ui";

const generationKeys = {
  keys: ["generation", "keys"] as const,
  models: (kind: GenerationKind, ep: GenerationEndpoint) =>
    ["generation", "models", kind, ep.providerId, ep.baseUrl] as const,
};

/** Models that usually fit each kind (typed models work too). */
const SUGGESTED: Record<GenerationKind, string[]> = {
  image: [
    "gpt-image-2",
    "gpt-image-1.5",
    "gpt-image-1-mini",
    "dall-e-3",
    "imagen-4.0-generate-001",
  ],
  video: ["sora-2", "sora-2-pro"],
  music: ["ace-step"],
};

const GROUPS: { kind: GenerationKind; title: string; icon: LucideIcon; hint: string }[] = [
  {
    kind: "image",
    title: "Image generation",
    icon: ImageIcon,
    hint: "Used by generate_image in chats: /images/generations, and /images/edits when it starts from images in the chat.",
  },
  {
    kind: "video",
    title: "Video generation",
    icon: Film,
    hint: "Used by generate_video in chats. Works with the /videos job API, or with /videos/generations that answers with the finished file.",
  },
  {
    kind: "music",
    title: "Music generation",
    icon: Music,
    hint: "Used by generate_music in chats for songs and instrumentals: POST /music/generations (one request, one finished file; it may take minutes when the server is busy).",
  },
];

function useGenerationKeys() {
  return useQuery({
    queryKey: generationKeys.keys,
    queryFn: () => unwrap(commands.generationKeys()),
  });
}

/** Settings → Models → Media generation: an endpoint and model per kind of generation. */
export function GenerationSection() {
  const { data } = useSettings();
  const g = (data ?? DEFAULT_SETTINGS).generation;
  const [open, setOpen] = useState<GenerationKind | null>("image");
  return (
    <>
      <SettingsIntro>
        Every endpoint here speaks the OpenAI-compatible API: OpenAI, Gemini’s and Groq’s compatible
        endpoints, LM Studio, LocalAI, vLLM and other servers. Pick one from Settings → Models →
        Providers or give a URL. Generating costs money, so each chat asks before it runs a
        generation tool. Text comes from the chat’s own model (Providers and Models).
      </SettingsIntro>
      <SettingsGroup title="Endpoints" label="Generation endpoints">
        {GROUPS.map((group) => (
          <GroupCard
            key={group.kind}
            group={group}
            endpoint={g[group.kind]}
            open={open === group.kind}
            onToggle={() => setOpen((o) => (o === group.kind ? null : group.kind))}
          />
        ))}
      </SettingsGroup>
    </>
  );
}

function GroupCard({
  group,
  endpoint,
  open,
  onToggle,
}: {
  group: (typeof GROUPS)[number];
  endpoint: GenerationEndpoint;
  open: boolean;
  onToggle: () => void;
}) {
  const Icon = group.icon;
  const ready = endpoint.model !== "" && (endpoint.providerId !== null || endpoint.baseUrl !== "");
  return (
    <section aria-label={group.title} className="py-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2.5 text-left hover:bg-hover"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <span className="text-md text-fg">{group.title}</span>
        <span
          className={cn(
            "ml-auto truncate rounded-md px-2 py-0.5 font-mono text-xs",
            ready ? "bg-sunken text-fg-muted" : "text-fg-subtle",
          )}
        >
          {ready ? endpoint.model : "Not set up"}
        </span>
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 text-fg-subtle transition-transform", open && "rotate-90")}
        />
      </button>
      {open && <GroupForm kind={group.kind} hint={group.hint} endpoint={endpoint} />}
    </section>
  );
}

function GroupForm({
  kind,
  hint,
  endpoint,
}: {
  kind: GenerationKind;
  hint: string;
  endpoint: GenerationEndpoint;
}) {
  const set = useSetGenerationSettings();
  const { data: providers } = useProviders();
  const usable = providers.filter((p) => p.kind !== "anthropic");
  const save = (patch: Partial<GenerationEndpoint>) => set({ [kind]: { ...endpoint, ...patch } });

  const [model, setModel] = useState(endpoint.model);
  const [url, setUrl] = useState(endpoint.baseUrl);
  useEffect(() => setModel(endpoint.model), [endpoint.model]);
  useEffect(() => setUrl(endpoint.baseUrl), [endpoint.baseUrl]);

  const reachable = endpoint.providerId !== null || endpoint.baseUrl !== "";
  const [listing, setListing] = useState(false);
  const models = useQuery({
    queryKey: generationKeys.models(kind, endpoint),
    queryFn: () => unwrap(commands.generationModels(kind, endpoint)),
    enabled: listing && reachable,
  });
  const suggestions = [...new Set([...(models.data ?? []), ...SUGGESTED[kind]])];

  const [test, setTest] = useState<GenerationTest | null>(null);
  const runTest = useMutation({
    mutationFn: () =>
      unwrap(
        commands.testGeneration(kind, { ...endpoint, model: model.trim(), baseUrl: url.trim() }),
      ),
    onSuccess: setTest,
    onError: (e) => setTest({ ok: false, message: errorMessage(e) }),
  });

  const listId = `generation-models-${kind}`;
  return (
    <div className="mb-2 ml-7 flex flex-col divide-y divide-line border-t border-line">
      <p className="py-3 text-sm text-fg-subtle">{hint}</p>
      <SettingRow
        label="Endpoint"
        description="An endpoint from Settings → Models → Providers; its URL and key are used."
        control={
          <Select
            aria-label={`${kind} endpoint`}
            value={endpoint.providerId ?? ""}
            onChange={(e) => save({ providerId: e.target.value || null })}
            className="w-52"
          >
            <option value="">{url.trim() ? "Custom URL (below)" : "Not set up"}</option>
            {usable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        }
      />
      <SettingRow
        label="Custom URL (optional)"
        description={
          <>
            An OpenAI-compatible base URL ending in <code>/v1</code>, instead of the endpoint’s.
          </>
        }
        control={
          <TextInput
            aria-label={`${kind} custom URL`}
            placeholder="https://…/v1"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onBlur={() => url.trim() !== endpoint.baseUrl && save({ baseUrl: url.trim() })}
            className="w-52"
          />
        }
      />
      <SettingRow
        label="Model"
        description={
          models.isError
            ? `The models couldn’t be listed: ${errorMessage(models.error)}`
            : models.data
              ? `The endpoint lists ${models.data.length} models; pick one or type a name.`
              : "Pick a suggestion, list the endpoint’s models, or type a name."
        }
        control={
          <>
            <TextInput
              id={`generation-model-${kind}`}
              aria-label={`${kind} model`}
              list={listId}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              onBlur={() => model.trim() !== endpoint.model && save({ model: model.trim() })}
              className="w-40"
            />
            <RowButton
              disabled={!reachable || models.isFetching}
              onClick={() => {
                setListing(true);
                if (listing) void models.refetch();
              }}
            >
              {models.isFetching ? "Loading…" : "List models"}
            </RowButton>
            <datalist id={listId}>
              {suggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </>
        }
      />
      <KeyField kind={kind} />
      <SettingRow
        label="Test"
        description="Checks the model against the endpoint’s model list; nothing is generated."
        control={
          <RowButton
            disabled={runTest.isPending}
            onClick={() => {
              setTest(null);
              runTest.mutate();
            }}
          >
            {runTest.isPending ? "Testing…" : "Test"}
          </RowButton>
        }
      >
        {test && (
          <span role="status" className={cn("text-sm", test.ok ? "text-fg-muted" : "text-danger")}>
            {test.message}
          </span>
        )}
      </SettingRow>
    </div>
  );
}

/** A key of this kind's own, kept in the keychain. */
function KeyField({ kind }: { kind: GenerationKind }) {
  const qc = useQueryClient();
  const keys = useGenerationKeys();
  const saved = keys.data?.includes(kind) ?? false;
  const [key, setKey] = useState("");
  const setSaved = useMutation({
    mutationFn: (value: string | null) => unwrap(commands.setGenerationKey(kind, value)),
    onSuccess: () => {
      setKey("");
      void qc.invalidateQueries({ queryKey: generationKeys.keys });
      void qc.invalidateQueries({ queryKey: ["generation", "models", kind] });
    },
  });
  return (
    <SettingRow
      label="API key (optional)"
      description={
        setSaved.isError
          ? errorMessage(setSaved.error)
          : "Overrides the endpoint’s own key for this kind of generation only."
      }
      control={
        <>
          <input
            id={`generation-key-${kind}`}
            aria-label={`${kind} API key`}
            type="password"
            autoComplete="off"
            placeholder={saved ? "•••• saved in the keychain" : "Use the endpoint’s key"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            className={cn(settingsInputClass, "w-44")}
          />
          <RowButton
            disabled={key.trim() === "" || setSaved.isPending}
            onClick={() => setSaved.mutate(key.trim())}
          >
            Save key
          </RowButton>
          {saved && (
            <RowButton disabled={setSaved.isPending} onClick={() => setSaved.mutate(null)}>
              Remove
            </RowButton>
          )}
        </>
      }
    />
  );
}
