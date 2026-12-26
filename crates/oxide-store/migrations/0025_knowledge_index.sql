-- Phase 54b: a project's files as an index. Files marked `always` go into every chat in full,
-- also when the rest of the project's files are only listed.
ALTER TABLE project_files ADD COLUMN always INTEGER NOT NULL DEFAULT 0 CHECK (always IN (0, 1));
