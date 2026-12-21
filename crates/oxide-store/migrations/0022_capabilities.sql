-- Phase 49: what the AI may use, per project (a chat's own levels live in `chat_tools`, and
-- the defaults in the app settings). A capability is `web`, `browser`, `chrome`, `computer`,
-- `sandbox`, `shell` or `python`; a level `off`, `on`, `limited` or `full`.
-- The old "everywhere" grants (`tool_grants`) are moved once at start (Store::migrate_permissions).
CREATE TABLE project_capabilities (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    capability TEXT NOT NULL,
    level      TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, capability)
);
