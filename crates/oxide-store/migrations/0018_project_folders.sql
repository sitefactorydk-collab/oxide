-- Phase 33: folders linked to a project. Every chat in the project gets them (merged into
-- its workspace by `Store::chat_workspace`). `path` is resolved like a chat folder's.
CREATE TABLE project_folders (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    name       TEXT NOT NULL,
    added_at   INTEGER NOT NULL,
    PRIMARY KEY (project_id, path)
);
