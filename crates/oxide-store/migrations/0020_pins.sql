-- Phase 36: one Pinned section for projects and chats, and archived chats.
-- `pin_order` is shared by both tables (lowest first); NULL means not pinned.
-- Chats starred before this phase become pinned, in the order the sidebar showed them
-- (most recently updated first). The `starred` column stays but is no longer used.
ALTER TABLE projects ADD COLUMN pin_order INTEGER;
ALTER TABLE conversations ADD COLUMN pin_order INTEGER;
ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));

UPDATE conversations
SET pin_order = (
    SELECT COUNT(*) FROM conversations AS c2
    WHERE c2.starred = 1
      AND (c2.updated_at > conversations.updated_at
           OR (c2.updated_at = conversations.updated_at AND c2.seq > conversations.seq))
)
WHERE starred = 1;
