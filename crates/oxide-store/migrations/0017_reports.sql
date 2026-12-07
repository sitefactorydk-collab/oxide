-- Phase 31: bug reports and feature requests sent from this Oxide as GitHub issues, for
-- My reports. The issue itself lives on GitHub; its state is read from there on Refresh.
CREATE TABLE sent_reports (
    number     INTEGER NOT NULL,
    repo       TEXT NOT NULL,
    url        TEXT NOT NULL,
    kind       TEXT NOT NULL,
    title      TEXT NOT NULL,
    account    TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (repo, number)
);
