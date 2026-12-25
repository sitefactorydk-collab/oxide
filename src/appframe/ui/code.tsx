import { lazy, Suspense, type CSSProperties } from "react";

// Oxide's own editor (colours, line numbers, Ctrl+F); it loads when first shown.
const Editor = lazy(() =>
  import("@/features/builder/CodeEditor").then((m) => ({ default: m.CodeEditor })),
);

/** Code with colours, line numbers and find. Read only without `onChange`. */
export function CodeView({
  name,
  value,
  onChange,
  onSave,
}: {
  /** The file's name: its ending says the language. */
  name: string;
  value: string;
  onChange?: (value: string) => void;
  /** Ctrl+S. */
  onSave?: () => void;
}) {
  return (
    // The editor's font is Oxide's here too, whatever the app does with `font-mono`.
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={{ "--font-mono": "var(--ox-font-mono)" } as CSSProperties}
    >
      <Suspense
        fallback={
          <pre className="m-0 flex-1 overflow-auto bg-sunken p-3 font-[family-name:var(--ox-font-mono)] text-[13px] leading-[20px] text-fg">
            {value}
          </pre>
        }
      >
        <Editor
          path={name}
          value={value}
          readOnly={!onChange}
          onChange={onChange ?? (() => {})}
          onSave={onSave}
        />
      </Suspense>
    </div>
  );
}
