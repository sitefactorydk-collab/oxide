-- Phase 35: tool grants per chat, per project and everywhere, with a state each.
-- `allowed` runs without asking; `ask` is an explicit "no" that overrides broader grants.
-- A unit is a tool (`server/tool`, `builtin/<name>`) or a whole connector (`server/*`).
-- Existing chat grants ("Allow always for this chat") become `allowed`.
ALTER TABLE chat_tool_grants ADD COLUMN state TEXT NOT NULL DEFAULT 'allowed';

CREATE TABLE project_tool_grants (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    unit       TEXT NOT NULL,
    state      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, unit)
);

CREATE TABLE tool_grants (
    unit       TEXT PRIMARY KEY,
    state      TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
