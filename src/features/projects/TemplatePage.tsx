import { Plus } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { PrimaryButton } from "@/components/PageHeader";
import { NewProjectDialog } from "./NewProjectDialog";
import { TemplateSide } from "./ProjectSide";
import { TemplateMenu } from "./TemplatesList";
import { TEMPLATES_PATH, useTemplates } from "./queries";

/** A template: what it holds, each a row that opens to edit it. */
export function TemplatePage() {
  const { id = "" } = useParams();
  const { data, isPending } = useTemplates();
  const [using, setUsing] = useState(false);
  const template = data.find((t) => t.project.id === id);

  if (isPending) return <div className="flex-1" />;
  if (!template) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="font-serif text-2xl text-fg">Template not found</p>
        <Link to={TEMPLATES_PATH} className="text-accent hover:underline">
          Back to templates
        </Link>
      </div>
    );
  }
  const { project } = template;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-thread px-6 py-10">
        <header className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="break-words font-serif text-2xl font-normal tracking-tight text-fg">
              {project.name}
            </h1>
            {project.description && (
              <p className="mt-1 text-md text-fg-muted">{project.description}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <TemplateMenu template={template} />
            <PrimaryButton onClick={() => setUsing(true)}>
              <Plus />
              Use template
            </PrimaryButton>
          </div>
        </header>
        <section aria-label="In this template">
          <TemplateSide project={project} />
        </section>
        <p className="mt-6 text-base text-fg-muted">
          A new project gets a copy of all this. Changes here don’t reach projects that exist
          already.
        </p>
      </div>
      <NewProjectDialog open={using} onOpenChange={setUsing} templateId={project.id} />
    </div>
  );
}
