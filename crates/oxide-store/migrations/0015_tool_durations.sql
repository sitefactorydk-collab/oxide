-- How long each tool call took, in milliseconds (NULL for calls logged before this, and for
-- tools the provider ran).
ALTER TABLE tool_usage ADD COLUMN duration_ms INTEGER;
