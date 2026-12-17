import { Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { Effort, ModelInfo, ProviderModels } from "@/bindings";
import { ContextSettingsFields, WindowField } from "@/features/context/ContextSettingsFields";
import {
  NumberSetting,
  RowButton,
  Select,
  SettingBlock,
  SettingRow,
  SettingsGroup,
  Toggle,
} from "@/features/settings/ui";
import { useSetModelSettings, useSettings, DEFAULT_SETTINGS } from "@/features/settings/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { EFFORT_LABELS, allModels, isUsable } from "./models";
import { useModels, useRefreshModels } from "./queries";

const MIN_BUDGET = 1024;
const MAX_BUDGET = 64000;

/** Settings → Models → Models: picker options, titles, thinking budget, and every endpoint's models. */
export function ModelsSection() {
  const { data: settings } = useSettings();
  const models = (settings ?? DEFAULT_SETTINGS).models;
  const setModels = useSetModelSettings();
  const { data: lists, isPending, error } = useModels();
  const refresh = useRefreshModels();
  const usable = allModels(lists).filter(isUsable);

  return (
    <>
      <SettingsGroup title="Model picker">
        <Toggle
          label="Show models without tool calling"
          hint="They appear greyed out in the model picker and can’t be picked."
          more="Oxide’s tools need native tool calling."
          checked={models.showUnsupported}
          onChange={(showUnsupported) => setModels({ showUnsupported })}
        />
        <Toggle
          label="Name chats automatically"
          hint="After the first reply, a small model suggests a short title."
          more="Chats you renamed keep their name."
          checked={models.autoTitle}
          onChange={(autoTitle) => setModels({ autoTitle })}
        />
        <SettingRow
          label="Title model"
          description="The model that writes the titles."
          disabled={!models.autoTitle}
          control={
            <Select
              aria-label="Title model"
              value={models.titleModel ?? ""}
              disabled={!models.autoTitle}
              onChange={(e) => setModels({ titleModel: e.target.value || null })}
            >
              <option value="">Automatic (a small model from the chat’s provider)</option>
              {usable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({providerName(lists, m)})
                </option>
              ))}
            </Select>
          }
        />
      </SettingsGroup>
      <SettingsGroup title="Claim check">
        <SettingRow
          label="Claim reviewer"
          description="After a reply that playtested and then wrote a result into a Markdown file, this model checks each claim against the playtests."
          more="Off by default. Any model you have works; a strong cloud model is a good pick while the chat runs a local one. Its findings show under the reply, and the chat's model gets one more turn to fix the file or say why the claim holds. It costs one request per such reply."
          control={
            <Select
              aria-label="Claim reviewer"
              value={models.claimReviewer ?? ""}
              onChange={(e) => setModels({ claimReviewer: e.target.value || null })}
            >
              <option value="">Off</option>
              {usable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({providerName(lists, m)})
                </option>
              ))}
            </Select>
          }
        />
      </SettingsGroup>
      <SettingsGroup title="Thinking">
        <BudgetField
          value={models.thinkingBudget}
          onChange={(thinkingBudget) => setModels({ thinkingBudget })}
        />
      </SettingsGroup>
      <ContextSettingsFields
        models={usable}
        modelLabel={(m) => `${m.label} (${providerName(lists, m)})`}
      />
      <SettingsGroup
        title="Available models"
        description="Refresh also re-checks tool support for servers that don’t report it (Strata), with one tiny request per model."
        action={
          <RowButton onClick={() => refresh.mutate()} disabled={refresh.isPending}>
            {refresh.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Refresh
          </RowButton>
        }
      >
        {refresh.error && (
          <SettingBlock>
            <p className="text-danger">{errorMessage(refresh.error)}</p>
          </SettingBlock>
        )}
        {isPending && (
          <SettingBlock>
            <p className="text-fg-muted">Loading models…</p>
          </SettingBlock>
        )}
        {error && (
          <SettingBlock>
            <p className="text-danger">Couldn’t list models: {errorMessage(error)}</p>
          </SettingBlock>
        )}
        {lists.map((list) => (
          <ProviderModelList key={list.providerId} list={list} />
        ))}
      </SettingsGroup>
    </>
  );
}

function providerName(lists: ProviderModels[], m: ModelInfo): string {
  return lists.find((l) => l.providerId === m.providerId)?.providerName ?? m.providerId;
}

function ProviderModelList({ list }: { list: ProviderModels }) {
  const usable = list.models.filter(isUsable).length;
  return (
    <section aria-label={`${list.providerName} models`} className="flex flex-col gap-2 py-4">
      <div className="flex items-baseline justify-between">
        <h4 className="text-base font-medium text-fg">{list.providerName}</h4>
        {list.models.length > 0 && (
          <span className="text-sm text-fg-subtle">
            {usable} of {list.models.length} with tool calling
          </span>
        )}
      </div>
      {list.error && <p className="text-sm text-fg-muted">{list.error}</p>}
      {list.models.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-raised">
          {list.models.map((m) => (
            <li
              key={m.id}
              className={cn("flex items-center gap-3 px-3 py-2", !isUsable(m) && "opacity-55")}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-base text-fg">{m.label}</div>
                {m.label !== m.model && (
                  <div className="truncate font-mono text-xs text-fg-subtle">{m.model}</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <WindowField model={m} />
                <Badge on={m.capabilities.tools}>
                  {m.capabilities.tools ? "Tools" : "No tools"}
                </Badge>
                {m.capabilities.thinking !== "none" && <Badge on>Thinking</Badge>}
                <ImagesToggle model={m} />
                <EffortField model={m} />
                {m.capabilities.pdfs && <Badge on>PDFs</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * "Images" / "No images" for a model; click to say whether it sees images (for servers
 * that don't report it, like Strata). Computer use and image attachments follow it.
 */
function ImagesToggle({ model }: { model: ModelInfo }) {
  const { data: settings } = useSettings();
  const images = (settings ?? DEFAULT_SETTINGS).models.images;
  const set = useSetModelSettings();
  const override = images.find((o) => o.model === model.id);
  const sees = override?.images ?? model.capabilities.images;
  const rest = images.filter((o) => o.model !== model.id);
  return (
    <span className="flex items-center">
      <button
        type="button"
        aria-pressed={sees}
        aria-label={`${model.label} can see images`}
        title={
          sees
            ? "Oxide sends images to this model. Click if it can't see images."
            : "Oxide doesn't send images to this model. Click if it can see images."
        }
        onClick={() => set({ images: [...rest, { model: model.id, images: !sees }] })}
        className={cn(
          "rounded-md px-1.5 py-0.5 text-xs hover:opacity-80",
          sees ? "bg-accent-soft text-accent" : "bg-sunken text-fg-subtle",
        )}
      >
        {sees ? "Images" : "No images"}
        {override && " (set)"}
      </button>
      {override && (
        <button
          type="button"
          aria-label={`Reset whether ${model.label} can see images`}
          title="Reset to what the server reports"
          onClick={() => set({ images: rest })}
          className="rounded-md px-1 text-xs text-fg-subtle hover:bg-hover hover:text-fg"
        >
          ×
        </button>
      )}
    </span>
  );
}

/** Sets of effort levels to pick from (beside Automatic and None). */
const EFFORT_PRESETS: Effort[][] = [
  ["low", "medium", "high"],
  ["low", "medium", "xhigh"],
  ["low", "medium", "high", "xhigh"],
  ["low", "medium", "high", "xhigh", "max"],
];

const levelsText = (levels: Effort[]) => levels.map((l) => EFFORT_LABELS[l]).join(" · ");

/**
 * The effort levels a model takes: what Oxide worked out (Automatic), none, or a set picked
 * by hand, for models whose levels Oxide guessed wrong or couldn't find (Strata's own names).
 */
function EffortField({ model }: { model: ModelInfo }) {
  const { data: settings } = useSettings();
  const effort = (settings ?? DEFAULT_SETTINGS).models.effort;
  const set = useSetModelSettings();
  const override = effort.find((o) => o.model === model.id);
  const rest = effort.filter((o) => o.model !== model.id);
  const current = model.capabilities.effort;
  const value = override ? override.levels.join(",") || "none" : "auto";
  const presets = EFFORT_PRESETS.map((p) => p.join(","));
  return (
    <Select
      aria-label={`${model.label} effort levels`}
      title="The effort levels the composer offers for this model"
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === "auto") set({ effort: rest });
        else
          set({
            effort: [
              ...rest,
              { model: model.id, levels: v === "none" ? [] : (v.split(",") as Effort[]) },
            ],
          });
      }}
      className="h-7 w-auto max-w-52 py-0 text-xs"
    >
      <option value="auto">
        {override
          ? "Effort: automatic"
          : current.length
            ? `Effort: ${levelsText(current)} (auto)`
            : "Effort: none (auto)"}
      </option>
      <option value="none">Effort: none</option>
      {value !== "auto" && value !== "none" && !presets.includes(value) && override && (
        <option value={value}>Effort: {levelsText(override.levels)}</option>
      )}
      {EFFORT_PRESETS.map((p, i) => (
        <option key={presets[i]} value={presets[i]}>
          Effort: {levelsText(p)}
        </option>
      ))}
    </Select>
  );
}

function Badge({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-md px-1.5 py-0.5 text-xs",
        on ? "bg-accent-soft text-accent" : "bg-sunken text-fg-subtle",
      )}
    >
      {children}
    </span>
  );
}

/** Number field that saves a clamped value when the user leaves it. */
function BudgetField({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <NumberSetting
      label="Thinking budget (tokens)"
      hint={`For models that take a budget when extended thinking is on. ${MIN_BUDGET.toLocaleString("en")}–${MAX_BUDGET.toLocaleString("en")}.`}
      more="Models that decide for themselves ignore it."
      value={value}
      min={MIN_BUDGET}
      max={MAX_BUDGET}
      step={1024}
      onChange={onChange}
    />
  );
}
