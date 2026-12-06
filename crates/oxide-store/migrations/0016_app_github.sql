-- Phase 29: Utility Apps on GitHub. An app linked to a repository remembers the account
-- used for it, the branch, the commit Oxide last pushed or pulled and each file's blob hash
-- at that commit (`files_json`: {"App.tsx": "<sha1>", …}), so “what changed” needs no
-- network. Tokens are in the keychain (`github:<login>`), never here.
CREATE TABLE app_github (
    app_id     TEXT PRIMARY KEY NOT NULL,
    account    TEXT NOT NULL,
    owner      TEXT NOT NULL,
    repo       TEXT NOT NULL,
    branch     TEXT NOT NULL,
    head_sha   TEXT,
    files_json TEXT NOT NULL DEFAULT '{}',
    synced_at  INTEGER
);

-- The signed-in GitHub accounts (the keychain can't list its entries).
CREATE TABLE github_accounts (
    login      TEXT PRIMARY KEY NOT NULL,
    name       TEXT,
    avatar_url TEXT,
    kind       TEXT NOT NULL,
    added_at   INTEGER NOT NULL
);
