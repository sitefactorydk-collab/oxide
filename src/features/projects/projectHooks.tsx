import { useState, type ReactNode } from "react";
import { useMatch, useNavigate } from "react-router";
import type { Project } from "@/bindings";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { ConfirmDialog, EditProjectDialog } from "./ProjectDialogs";
import { SaveTemplateDialog } from "./SaveTemplateDialog";
import { patchOf, useDeleteProject, useSetProjectPinned, useUpdateProject } from "./queries";

/** Pin, unpin, archive and unarchive a project, with feedback. */
export function useProjectActions(project: Project) {
  const pin = useSetProjectPinned();
  const update = useUpdateProject();
  const pinned = project.pinOrder !== null;
  const setArchived = (archived: boolean) =>
    update.mutateAsync({ id: project.id, patch: patchOf({ archived }) });
  return {
    pinned,
    togglePin: () =>
      pin
        .mutateAsync({ id: project.id, pinned: !pinned })
        .catch((e: unknown) => toast(errorMessage(e), "error")),
    toggleArchive: () => {
      const archived = !project.archived;
      setArchived(archived)
        .then(() =>
          toast(archived ? "Project archived" : "Project unarchived", "info", {
            label: "Undo",
            run: () => void setArchived(!archived),
          }),
        )
        .catch((e: unknown) => toast(errorMessage(e), "error"));
    },
  };
}

/**
 * The Edit details, Save as template and Delete dialogs of a project. Render `dialogs` once;
 * `edit()`, `saveTemplate()` and `remove()` open them. Deleting the project whose page is open goes back to Projects.
 */
export function useProjectDialogs(project: Project): {
  edit: () => void;
  saveTemplate: () => void;
  remove: () => void;
  dialogs: ReactNode;
} {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const del = useDeleteProject();
  const navigate = useNavigate();
  const onPage = useMatch(`/project/${project.id}`) !== null;
  return {
    edit: () => setEditing(true),
    saveTemplate: () => setSaving(true),
    remove: () => setConfirming(true),
    dialogs: (
      <>
        <EditProjectDialog project={project} open={editing} onOpenChange={setEditing} />
        <SaveTemplateDialog project={project} open={saving} onOpenChange={setSaving} />
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={`Delete “${project.name}”?`}
          body="Its instructions, knowledge files and project memory are deleted. Its chats stay, outside any project."
          confirmLabel="Delete project"
          onConfirm={() =>
            del.mutate(project.id, {
              onSuccess: () => {
                if (onPage) navigate("/projects");
              },
              onError: (e) => toast(errorMessage(e), "error"),
            })
          }
        />
      </>
    ),
  };
}
