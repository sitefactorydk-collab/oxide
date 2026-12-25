import { ArrowDown, ArrowUp, FolderPlus, Trash2, Undo2 } from "lucide-react";
import { Badge, Button, Field, IconButton, Select, TextArea, TextInput } from "oxide/ui";
import {
  addSection,
  changePage,
  listOf,
  movePage,
  removeSection,
  renameSection,
  shiftPage,
  shiftSection,
  strangeInPage,
  strangeInSite,
  type Place,
  type Site,
} from "./site";

const quiet =
  "w-full rounded-[6px] border border-transparent bg-transparent px-1.5 text-fg outline-none placeholder:text-fg-subtle hover:border-line focus:border-accent disabled:hover:border-transparent";

/** Something the model wrote that needs a look; it goes when it is corrected. */
function Mark({ wrong }: { wrong: string | null }) {
  return wrong ? (
    <p className="px-[7px] py-0.5">
      <Badge tone="bad">{wrong}</Badge>
    </p>
  ) : null;
}

/** Everything that goes into the files, to rename, reorder, move and leave out. */
export function Review({
  site,
  locked,
  onChange,
}: {
  site: Site;
  locked: boolean;
  onChange: (next: Site) => void;
}) {
  const places: Array<{ value: string; label: string }> = [
    ...site.sections.map((s, i) => ({ value: String(i), label: s.name || `Section ${i + 1}` })),
    { value: "optional", label: "Optional" },
    { value: "out", label: "Left out" },
  ];
  const place = (v: string): Place => (v === "optional" || v === "out" ? v : Number(v));

  const list = (at: Place, name: string) => {
    const pages = listOf(site, at);
    if (pages.length === 0) {
      return <p className="px-3.5 py-3 text-[13px] text-fg-muted">No pages here.</p>;
    }
    return (
      <ul aria-label={name}>
        {pages.map((p, i) => (
          <li
            key={p.url}
            className="flex flex-wrap items-start gap-x-2 gap-y-1 border-b border-line px-2 py-2 last:border-b-0"
          >
            <div className="min-w-[220px] flex-1">
              <input
                aria-label={`Title of ${p.url}`}
                value={p.title}
                disabled={locked}
                onChange={(e) => onChange(changePage(site, at, i, { title: e.target.value }))}
                className={`${quiet} h-7 text-[13px] font-medium ${at === "out" ? "text-fg-muted" : ""}`}
              />
              {at !== "out" && (
                <textarea
                  aria-label={`Description of ${p.url}`}
                  value={p.description}
                  disabled={locked}
                  placeholder="What one finds on the page"
                  rows={1}
                  onChange={(e) =>
                    onChange(changePage(site, at, i, { description: e.target.value }))
                  }
                  className={`${quiet} field-sizing-content block resize-none py-0.5 text-[13px] leading-snug text-fg-muted`}
                />
              )}
              {at !== "out" && <Mark wrong={strangeInPage(site, p)} />}
              <p className="truncate px-[7px] text-[12px] text-fg-muted select-text" title={p.url}>
                {p.url.replace(/^https?:\/\/[^/]+/, "") || "/"}
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              {at === "out" ? (
                <Button
                  size="sm"
                  disabled={locked}
                  onClick={() =>
                    onChange(movePage(site, at, i, site.sections.length ? 0 : "optional"))
                  }
                >
                  <Undo2 /> Put in
                </Button>
              ) : (
                <>
                  <IconButton
                    label={`Move ${p.title} up`}
                    disabled={locked || i === 0}
                    onClick={() => onChange(shiftPage(site, at, i, -1))}
                  >
                    <ArrowUp />
                  </IconButton>
                  <IconButton
                    label={`Move ${p.title} down`}
                    disabled={locked || i === pages.length - 1}
                    onClick={() => onChange(shiftPage(site, at, i, 1))}
                  >
                    <ArrowDown />
                  </IconButton>
                  <span className="ml-1 w-40">
                    <Select
                      aria-label={`Section of ${p.title}`}
                      className="h-7 text-[13px]"
                      value={String(at)}
                      disabled={locked}
                      onChange={(e) => onChange(movePage(site, at, i, place(e.target.value)))}
                      options={places}
                    />
                  </span>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  };

  const box = "rounded-[12px] border border-line bg-raised";
  const head = "flex min-h-10 items-center gap-1 border-b border-line py-1 pr-2 pl-2";
  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-4">
      <Field label="Name of the site" error={strangeInSite(site, site.title)}>
        <TextInput
          value={site.title}
          disabled={locked}
          onChange={(e) => onChange({ ...site, title: e.target.value })}
        />
      </Field>
      <Field
        label="Summary"
        hint="One or two sentences: what the site is and offers."
        error={strangeInSite(site, site.summary)}
      >
        <TextArea
          rows={2}
          value={site.summary}
          disabled={locked}
          onChange={(e) => onChange({ ...site, summary: e.target.value })}
        />
      </Field>
      {site.sections.map((s, i) => (
        <section key={i} aria-label={s.name || `Section ${i + 1}`} className={box}>
          <div className={head}>
            <input
              aria-label={`Name of section ${i + 1}`}
              value={s.name}
              disabled={locked}
              onChange={(e) => onChange(renameSection(site, i, e.target.value))}
              className={`${quiet} h-7 min-w-0 flex-1 text-[14px] font-medium`}
            />
            <span className="shrink-0 px-1 text-[12px] text-fg-muted tabular-nums">
              {s.pages.length}
            </span>
            <IconButton
              label={`Move section ${i + 1} up`}
              disabled={locked || i === 0}
              onClick={() => onChange(shiftSection(site, i, -1))}
            >
              <ArrowUp />
            </IconButton>
            <IconButton
              label={`Move section ${i + 1} down`}
              disabled={locked || i === site.sections.length - 1}
              onClick={() => onChange(shiftSection(site, i, 1))}
            >
              <ArrowDown />
            </IconButton>
            <IconButton
              label={`Delete section ${i + 1}`}
              title="Delete the section; its pages go to Left out"
              disabled={locked}
              onClick={() => onChange(removeSection(site, i))}
            >
              <Trash2 />
            </IconButton>
          </div>
          <Mark wrong={strangeInSite(site, s.name)} />
          {list(i, `Pages in ${s.name || `section ${i + 1}`}`)}
        </section>
      ))}
      <Button
        size="sm"
        className="self-start"
        disabled={locked}
        onClick={() => onChange(addSection(site))}
      >
        <FolderPlus /> Add a section
      </Button>
      <section aria-label="Optional" className={box}>
        <div className={head}>
          <h3 className="flex-1 px-1.5 text-[14px] font-medium">Optional</h3>
          <span className="px-1 text-[12px] text-fg-muted tabular-nums">
            {site.optional.length}
          </span>
        </div>
        <p className="px-3.5 pt-2.5 text-[12px] text-fg-muted">
          In llms.txt too, but assistants may skip these when they have little room.
        </p>
        {list("optional", "Optional pages")}
      </section>
      <section aria-label="Left out" className={box}>
        <div className={head}>
          <h3 className="flex-1 px-1.5 text-[14px] font-medium">Left out</h3>
          <span className="px-1 text-[12px] text-fg-muted tabular-nums">{site.out.length}</span>
        </div>
        {list("out", "Pages left out")}
      </section>
      {site.skipped.length > 0 && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-fg-muted">
            {site.skipped.length === 1
              ? "1 address couldn't be read"
              : `${site.skipped.length} addresses couldn't be read`}
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {site.skipped.map((s) => (
              <li key={s.url} className="break-words">
                {s.url}
                <span className="block text-[12px] text-fg-muted">{s.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
