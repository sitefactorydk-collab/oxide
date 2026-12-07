import { Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { ModelInfo, ProviderModels } from "@/bindings";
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
import { allModels, isUsable } from "./models";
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
