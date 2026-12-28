import { useEffect } from "react";
import { useNavigate } from "react-router";
import { isUsable } from "@/features/models/models";
import { useModels } from "@/features/models/queries";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";

const button = "text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg";

/** One quiet line on New chat while no model can be used (Phase 56). */
export function NoModelHint() {
  const { data: lists, isPending, error, refetch } = useModels();
  const openSettings = useOpenSettings();
  const navigate = useNavigate();
  const t = useT();
  const missing = !isPending && !lists.some((l) => l.models.some(isUsable));

  // Someone who starts LM Studio in another window sees its models on coming back.
  useEffect(() => {
    if (!missing) return;
    const look = () => void refetch();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [missing, refetch]);

  if (!missing) return null;
  return (
    <div
      role="status"
      className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center text-base text-fg-muted"
    >
      <span>
        {error ? t("home.modelsFailed", { error: errorMessage(error) }) : t("home.noModel")}
      </span>
      <button type="button" className={button} onClick={() => openSettings("models/providers")}>
        {t("home.noModelSettings")}
      </button>
      <button type="button" className={button} onClick={() => navigate("/guide/quick-start")}>
        {t("home.noModelGuide")}
      </button>
    </div>
  );
}
