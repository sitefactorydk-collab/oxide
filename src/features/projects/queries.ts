import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  commands,
  type AttachmentSource,
  type ChatFolder,
  type Conversation,
  type KnowledgeFile,
  type NewProject,
  type PinRef,
  type Project,
  type ProjectPatch,
  type ProjectTemplate,
  type SaveTemplate,
} from "@/bindings";
import { errorMessage, unwrap } from "@/lib/api";
import { chatKeys, replaceConversation } from "@/features/chats/queries";
import { capabilityKeys } from "@/features/permissions/capabilities";
import { githubKeys } from "@/features/github/queries";
import { toolKeys } from "@/features/tools/queries";
import { workspaceKeys } from "@/features/workspace/queries";

export const projectKeys = {
  all: ["projects"] as const,
  list: () => [...projectKeys.all, "list"] as const,
  templates: () => [...projectKeys.all, "templates"] as const,
  allKnowledge: () => [...projectKeys.all, "knowledge"] as const,
  knowledge: (id: string) => [...projectKeys.all, "knowledge", id] as const,
  files: () => [...projectKeys.all, "file"] as const,
  file: (id: string) => [...projectKeys.all, "file", id] as const,
  folders: (id: string) => [...projectKeys.all, "folders", id] as const,
};

const NO_PROJECTS: Project[] = [];
const NO_TEMPLATES: ProjectTemplate[] = [];

/** The templates' place on the Projects page. */
export const TEMPLATES_PATH = "/projects?view=templates";

/** A patch that changes only the given fields. */
export function patchOf(change: Partial<ProjectPatch>): ProjectPatch {
  return { name: null, description: null, instructions: null, archived: null, ...change };
}

export function useProjects() {
  const q = useQuery({
    queryKey: projectKeys.list(),
    queryFn: () => unwrap(commands.listProjects()),
  });
  return { ...q, data: q.data ?? NO_PROJECTS };
}

export function useProject(id: string | undefined) {
  const q = useProjects();
  return { ...q, project: id ? q.data.find((p) => p.id === id) : undefined };
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ templateId, ...input }: NewProject & { templateId?: string }) =>
      unwrap(
        templateId ? commands.createProjectFrom(templateId, input) : commands.createProject(input),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

/** The project templates. What they hold is edited like a project, so ask again when shown. */
export function useTemplates() {
  const q = useQuery({
    queryKey: projectKeys.templates(),
    queryFn: () => unwrap(commands.listTemplates()),
    refetchOnMount: "always",
  });
  return { ...q, data: q.data ?? NO_TEMPLATES };
}

/** How a project differs from a template (asked anew each time). */
export function useTemplateChanges(projectId: string, templateId: string | null) {
  return useQuery({
    queryKey: [...projectKeys.templates(), "changes", projectId, templateId],
    queryFn: () => unwrap(commands.templateChanges(projectId, templateId ?? "")),
    enabled: templateId !== null,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useSaveTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveTemplate) => unwrap(commands.saveTemplate(input)),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: projectKeys.templates(), exact: true });
      void qc.invalidateQueries({ queryKey: projectKeys.knowledge(t.id) });
      // Its permissions may be others now.
      void qc.invalidateQueries({ queryKey: capabilityKeys.all });
      void qc.invalidateQueries({ queryKey: toolKeys.levelGrants("project", t.id) });
    },
  });
}

export function useDuplicateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.duplicateTemplate(id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.templates(), exact: true }),
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ProjectPatch }) =>
      unwrap(commands.updateProject(id, patch)),
    onSuccess: (p) => {
      qc.setQueryData<Project[]>(projectKeys.list(), (old) =>
        old?.map((x) => (x.id === p.id ? p : x)),
      );
      // It may be a template.
      void qc.invalidateQueries({ queryKey: projectKeys.templates(), exact: true });
      return qc.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteProject(id)),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: projectKeys.all });
      // Its chats are now outside any project; its memory items are gone.
      await qc.invalidateQueries({ queryKey: chatKeys.all });
      await qc.invalidateQueries({ queryKey: ["memory"] });
      // Its games left the shelf with it.
      await qc.invalidateQueries({ queryKey: ["games"] });
      // Its linked folders are gone from its chats.
      await qc.invalidateQueries({ queryKey: workspaceKeys.all });
    },
  });
}

/** Pins a project at the end of the sidebar's Pinned section, or unpins it. */
export function useSetProjectPinned() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) =>
      unwrap(commands.setProjectPinned(id, pinned)),
    onMutate: async ({ id, pinned }) => {
      await qc.cancelQueries({ queryKey: projectKeys.list() });
      const previous = qc.getQueryData<Project[]>(projectKeys.list());
      qc.setQueryData<Project[]>(projectKeys.list(), (old) =>
        old?.map((p) =>
          p.id === id
            ? { ...p, pinOrder: pinned ? (p.pinOrder ?? Number.MAX_SAFE_INTEGER) : null }
            : p,
        ),
      );
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(projectKeys.list(), ctx.previous);
    },
    onSuccess: (p) => {
      qc.setQueryData<Project[]>(projectKeys.list(), (old) =>
        old?.map((x) => (x.id === p.id ? p : x)),
      );
    },
  });
}

/**
 * Saves a new order for the Pinned section. The cached projects and chats get their new
 * places at once, so a row moved with the keyboard doesn't jump back while the save runs.
 */
export function useReorderPins() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (order: PinRef[]) => unwrap(commands.reorderPins(order)),
    onMutate: (order) => {
      const place = new Map(order.map((p, i) => [`${p.kind}:${p.id}`, i]));
      qc.setQueryData<Project[]>(projectKeys.list(), (old) =>
        old?.map((p) => {
          const i = place.get(`project:${p.id}`);
          return i === undefined ? p : { ...p, pinOrder: i };
        }),
      );
      qc.setQueryData<Conversation[]>(chatKeys.list(), (old) =>
        old?.map((c) => {
          const i = place.get(`chat:${c.id}`);
          return i === undefined ? c : { ...c, pinOrder: i };
        }),
      );
    },
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: projectKeys.list() });
      await qc.invalidateQueries({ queryKey: chatKeys.list() });
    },
  });
}

/** Moves a chat into a project, or out of one with `projectId: null`. */
export function useSetConversationProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, projectId }: { id: string; projectId: string | null }) =>
      unwrap(commands.setConversationProject(id, projectId)),
    onSuccess: (c: Conversation) => {
      replaceConversation(qc, c);
      void qc.invalidateQueries({ queryKey: chatKeys.all });
      // The chat gains or loses its project's folders.
      void qc.invalidateQueries({ queryKey: workspaceKeys.folders(c.id) });
    },
  });
}

const NO_FOLDERS: ChatFolder[] = [];

/** The folders linked to a project (Phase 33). Every chat in the project can use them. */
export function useProjectFolders(projectId: string | null | undefined) {
  const q = useQuery({
    queryKey: projectKeys.folders(projectId ?? ""),
    queryFn: () => unwrap(commands.projectFolders(projectId ?? "")),
    enabled: !!projectId,
  });
  return { ...q, data: q.data ?? NO_FOLDERS };
}

function useProjectFolderMutation<V>(projectId: string, run: (v: V) => Promise<ChatFolder[]>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (folders) => {
      qc.setQueryData(projectKeys.folders(projectId), folders);
      void qc.invalidateQueries({ queryKey: githubKeys.projects() });
      // Every chat in the project sees the change.
      return qc.invalidateQueries({ queryKey: workspaceKeys.all });
    },
  });
}

export function useAddProjectFolder(projectId: string) {
  return useProjectFolderMutation(projectId, (path: string) =>
    unwrap(commands.addProjectFolder(projectId, path)),
  );
}

export function useRemoveProjectFolder(projectId: string) {
  return useProjectFolderMutation(projectId, (path: string) =>
    unwrap(commands.removeProjectFolder(projectId, path)),
  );
}

export function useProjectKnowledge(projectId: string) {
  return useQuery({
    queryKey: projectKeys.knowledge(projectId),
    queryFn: () => unwrap(commands.projectKnowledge(projectId)),
  });
}

export function useKnowledgeFile(id: string | null) {
  return useQuery({
    queryKey: projectKeys.file(id ?? ""),
    queryFn: () => unwrap(commands.getKnowledgeFile(id ?? "")),
    enabled: id !== null,
  });
}

/** Result of adding several files: what was added and what was refused (with why). */
export interface AddFilesResult {
  added: KnowledgeFile[];
  failed: Array<{ name: string; error: string }>;
}

/** Adds files one after another, so one bad file doesn't stop the rest. */
export function useAddProjectFiles(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      sources: Array<{ name: string; source: () => Promise<AttachmentSource> }>,
    ): Promise<AddFilesResult> => {
      const result: AddFilesResult = { added: [], failed: [] };
      for (const s of sources) {
        try {
          const source = await s.source();
          result.added.push(await unwrap(commands.addProjectFile(projectId, source)));
        } catch (e) {
          result.failed.push({ name: s.name, error: errorMessage(e) });
        }
      }
      return result;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.knowledge(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });
}

export function useAddProjectText(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, text }: { name: string; text: string }) =>
      unwrap(commands.addProjectText(projectId, name, text)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.knowledge(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });
}

/** What goes when several rows of the Context window are removed at once. */
export interface ContextItems {
  /** Files by id. */
  files: string[];
  /** Linked folders by path (unlinked; nothing on the disk changes). */
  folders: string[];
}

/** Removes files and unlinks folders one after another, so one failure doesn't stop the rest. */
export function useRemoveContextItems(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ files, folders }: ContextItems) => {
      const result = { files: 0, folders: 0, errors: [] as string[] };
      for (const id of files) {
        try {
          await unwrap(commands.deleteKnowledgeFile(id));
          qc.removeQueries({ queryKey: projectKeys.file(id) });
          result.files += 1;
        } catch (e) {
          result.errors.push(errorMessage(e));
        }
      }
      for (const path of folders) {
        try {
          await unwrap(commands.removeProjectFolder(projectId, path));
          result.folders += 1;
        } catch (e) {
          result.errors.push(errorMessage(e));
        }
      }
      return result;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.knowledge(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.folders(projectId) });
      void qc.invalidateQueries({ queryKey: githubKeys.projects() });
      // Every chat in the project sees the change.
      void qc.invalidateQueries({ queryKey: workspaceKeys.all });
    },
  });
}

/** Marks a file to go into every chat in full, or takes the mark off. */
export function useSetKnowledgeAlways(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, always }: { id: string; always: boolean }) =>
      unwrap(commands.setKnowledgeAlways(id, always)),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.knowledge(projectId) }),
  });
}

export function useDeleteKnowledgeFile(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.deleteKnowledgeFile(id)),
    onSuccess: (_r, id) => {
      qc.removeQueries({ queryKey: projectKeys.file(id) });
      void qc.invalidateQueries({ queryKey: projectKeys.knowledge(projectId) });
    },
  });
}
