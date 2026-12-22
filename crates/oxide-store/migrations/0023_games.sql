-- Phase 50: the shelf of games in Creative Studio. A game is an ordinary folder of the user's
-- (`folder`, resolved like a project's folders) and the page that starts it (`entry`, relative,
-- `/`-separated). It belongs to a project and leaves the shelf with it; its files are never
-- touched. `picture_at`: when the card's picture was last captured.
CREATE TABLE games (
    id             TEXT PRIMARY KEY NOT NULL,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    folder         TEXT NOT NULL UNIQUE,
    entry          TEXT NOT NULL,
    title          TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    last_played_at INTEGER,
    picture_at     INTEGER
);
CREATE INDEX games_by_project ON games(project_id);
