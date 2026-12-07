import { useEffect, useState } from "react";
import type { ProviderKind } from "@/bindings";
import { useProviders } from "@/features/providers/queries";
import {
  DEFAULT_SETTINGS,
  useSetDictationSettings,
  useSettings,
} from "@/features/settings/queries";
import { Select, SettingRow, SettingsGroup, TextInput, Toggle } from "@/features/settings/ui";

/** Models that usually fit each kind of endpoint (typed models work too). */
const SUGGESTED: Record<ProviderKind, string[]> = {
  openai: ["whisper-1", "gpt-4o-mini-transcribe", "gpt-4o-transcribe", "whisper-large-v3-turbo"],
  lmstudio: ["whisper-1"],
  strata: ["whisper-1"],
  anthropic: [],
};

/** Settings → Models → Voice: dictation through an OpenAI-compatible speech-to-text endpoint. */
export function VoiceSection() {
  const { data } = useSettings();
  const d = (data ?? DEFAULT_SETTINGS).dictation;
  const set = useSetDictationSettings();
  const { data: providers } = useProviders();
  // Anthropic's API has no speech-to-text.
  const usable = providers.filter((p) => p.kind !== "anthropic");
  const chosen = usable.find((p) => p.id === d.providerId);
  const [model, setModel] = useState(d.model);
  const [language, setLanguage] = useState(d.language);
  useEffect(() => setModel(d.model), [d.model]);
  useEffect(() => setLanguage(d.language), [d.language]);

  return (
    <SettingsGroup>
      <Toggle
        label="Show the microphone in the composer"
        hint="Click it to talk, click again to stop; what you said is added to your message."
        more="The recording goes to the endpoint below and isn’t kept."
        checked={d.enabled}
        onChange={(enabled) => set({ enabled })}
      />
      <SettingRow
        label="Speech-to-text endpoint"
        description={
          <>
            Any OpenAI-compatible endpoint with <code>/audio/transcriptions</code>; its key is used.
          </>
        }
        more="OpenAI, Groq, or a local Whisper server added in Settings → Models → Providers."
        control={
          <Select
            aria-label="Speech-to-text endpoint"
            value={chosen?.id ?? ""}
            onChange={(e) => set({ providerId: e.target.value || null })}
          >
            <option value="">Not set up</option>
            {usable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        }
      />
      <SettingRow
        label="Model"
        description="Pick a suggestion or type the endpoint’s model name."
        control={
          <>
            <TextInput
              aria-label="Transcription model"
              list="dictation-models"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              onBlur={() => model.trim() !== d.model && set({ model: model.trim() })}
            />
            <datalist id="dictation-models">
              {(chosen ? SUGGESTED[chosen.kind] : SUGGESTED.openai).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </>
        }
      />
      <SettingRow
        label="Language of your speech"
        description={
          <>
            A two-letter code such as <code>da</code> or <code>en</code>; empty lets the model
            detect it.
          </>
        }
        control={
          <TextInput
            aria-label="Speech language"
            placeholder="Detect it"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            onBlur={() => language.trim() !== d.language && set({ language: language.trim() })}
            className="w-32"
          />
        }
      />
    </SettingsGroup>
  );
}
