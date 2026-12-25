import { useState } from "react";
import { FileText } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { ai, files } from "oxide";
import {
  CopyButton,
  EmptyState,
  Field,
  FileDrop,
  HistoryButton,
  SaveMenu,
  Select,
  TextArea,
  ToolShell,
  useDraft,
  useHistory,
  useRun,
} from "oxide/ui";

const LENGTHS = ["Short", "Medium", "Long"];

export default function App() {
  const run = useRun();
  const history = useHistory<string>();
  // Kept between visits.
  const [d, set] = useDraft({ text: "", length: "Short" });
  const [result, setResult] = useState("");

  const start = () =>
    void run.start(async (c) => {
      c.step("Summarizing");
      setResult("");
      const r = await ai.text({
        prompt: `Summarize this text (${d.length.toLowerCase()}), in its own language:\n\n${d.text}`,
        signal: c.signal,
        onText: (_delta, all) => setResult(all),
      });
      setResult(r.text);
      if (r.truncated) c.cutOff();
      await history.add({ title: d.text.slice(0, 60), note: d.length, data: r.text });
    });

  return (
    <ToolShell
      inputTitle="Text"
      inputActions={<HistoryButton history={history} onOpen={setResult} />}
      run={run}
      runLabel="Summarize"
      canRun={d.text.trim() !== ""}
      onRun={start}
      input={
        <>
          <FileDrop
            compact
            label="Open a text file"
            hint=".txt or .md, up to 5 MB"
            accept={[".txt", ".md"]}
            maxMb={5}
            onFiles={async ([file]) => file && set({ text: await files.readText(file) })}
          />
          <Field label="Text">
            <TextArea rows={12} value={d.text} onChange={(e) => set({ text: e.target.value })} />
          </Field>
          <Field label="Length">
            <Select
              value={d.length}
              options={LENGTHS}
              onChange={(e) => set({ length: e.target.value })}
            />
          </Field>
        </>
      }
      resultActions={
        result && (
          <>
            <SaveMenu options={[{ label: "Markdown", name: "summary.md", data: () => result }]} />
            <CopyButton text={result} />
          </>
        )
      }
    >
      {result ? (
        <div className="flex max-w-[720px] flex-col gap-3 text-[14px] leading-relaxed">
          <ReactMarkdown>{result}</ReactMarkdown>
        </div>
      ) : (
        <EmptyState icon={<FileText />} title="A summary of any text">
          Paste a text or open a file, and choose how long the summary may be.
        </EmptyState>
      )}
    </ToolShell>
  );
}
