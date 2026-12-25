import { ImagePlus, X } from "lucide-react";
import { useEffect, useMemo } from "react";
import { FileDrop, IconButton, Notice, useModel } from "oxide/ui";

/** Screenshots for the model: pick them, drop them anywhere, or paste with Ctrl+V. */
export function Shots({
  images,
  onChange,
  disabled,
}: {
  images: File[];
  onChange: (f: File[]) => void;
  disabled: boolean;
}) {
  const model = useModel();
  const urls = useMemo(() => images.map((f) => URL.createObjectURL(f)), [images]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return (
    <div className="flex flex-col gap-2">
      {images.length > 0 && (
        <ul aria-label="Screenshots" className="flex flex-wrap gap-2">
          {images.map((f, i) => (
            <li key={`${f.name}-${i}`} className="relative">
              <img
                src={urls[i]}
                alt={f.name}
                className="h-14 w-20 rounded-[6px] border border-line object-cover"
              />
              <IconButton
                label={`Remove ${f.name}`}
                disabled={disabled}
                className="absolute -top-1.5 -right-1.5 size-5 border border-line bg-raised"
                onClick={() => onChange(images.filter((_, j) => j !== i))}
              >
                <X />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <FileDrop
        compact
        multiple
        icon={<ImagePlus />}
        label="Add screenshots"
        hint="Pick, drop or Ctrl+V"
        accept={["image/*", ".png", ".jpg", ".jpeg", ".webp", ".gif"]}
        disabled={disabled}
        onFiles={(f) => onChange([...images, ...f])}
      />
      {images.length > 0 && model.vision === false && (
        <Notice kind="warning">
          The model may not see images. Choose another one in Settings.
        </Notice>
      )}
    </div>
  );
}
