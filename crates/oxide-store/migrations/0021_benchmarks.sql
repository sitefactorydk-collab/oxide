-- Phase 37: benchmarks run inside Oxide.
-- `projects.kind`: `user` (the user's own) or `benchmark` (Oxide's benchmark project, hidden
-- from the sidebar, the Projects page, Recents and search; its chats open from Benchmarks).
ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'user';

-- One row per run. The score is kept whole as JSON (`RunScore`), with a few columns for
-- sorting. `import_key` stops a `score.json` from being imported twice.
CREATE TABLE benchmark_runs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
    model TEXT NOT NULL,
    label TEXT NOT NULL,
    kit TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    approval_timeout_secs INTEGER NOT NULL,
    thinking INTEGER NOT NULL DEFAULT 0 CHECK (thinking IN (0, 1)),
    effort TEXT,
    note TEXT,
    imported INTEGER NOT NULL DEFAULT 0 CHECK (imported IN (0, 1)),
    import_key TEXT UNIQUE,
    accuracy REAL,
    reliability REAL,
    wall_secs REAL,
    score TEXT
);
CREATE INDEX benchmark_runs_started ON benchmark_runs (started_at);
CREATE INDEX benchmark_runs_label ON benchmark_runs (label);
