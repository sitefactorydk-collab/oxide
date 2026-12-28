import { Trash2 } from "lucide-react";
import type { ArtifactSummary } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import { ArtifactThumb } from "./ArtifactThumb";
import { LineText } from "./ChatLine";
import { coverClass, lineClass } from "./styles";
import { useOpenArtifact } from "./useOpenArtifact";

/** An artifact as a row: its title, what it is, and a picture of it. */
export function ArtifactLine({
  summary,
  meta,
  onDelete,
}: {
  summary: ArtifactSummary;
  meta: string;
  onDelete?: () => void;
}) {
  const open = useOpenArtifact();
  const { artifact } = summary;
  return (
    <li className={cn("group relative", lineClass)}>
      <button type="button" onClick={() => open(artifact)} className={coverClass}>
        <LineText title={artifact.title} meta={meta} />
      </button>
      {onDelete && <DeleteButton title={artifact.title} onClick={onDelete} />}
      <ArtifactThumb
        artifact={artifact}
        size="row"
        className="h-[54px] w-[103px] shrink-0 rounded-lg"
      />
    </li>
  );
}

export function DeleteButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <span className="relative z-10 shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      <IconButton size="sm" label={`Delete ${title}`} onClick={onClick}>
        <Trash2 className="size-4" />
      </IconButton>
    </span>
  );
}
