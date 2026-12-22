-- Phase 51: the Game Creator. `template`: the template a new game was made from (NULL for a
-- folder that was added).
ALTER TABLE games ADD COLUMN template TEXT;

-- Chats started for one game. A project's other chats belong to its game when it has only one.
CREATE TABLE game_chats (
    conversation_id TEXT PRIMARY KEY NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    game_id         TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE
);
CREATE INDEX game_chats_by_game ON game_chats(game_id);

-- Checkpoints of a game's folder. `summary` is what the list shows; `manifest` names every
-- file with its content's hash. The contents are in `<app data>/games/<id>/files`.
CREATE TABLE game_checkpoints (
    id         TEXT PRIMARY KEY NOT NULL,
    game_id    TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    label      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    summary    TEXT NOT NULL,
    manifest   TEXT NOT NULL
);
CREATE INDEX game_checkpoints_by_game ON game_checkpoints(game_id, created_at);
