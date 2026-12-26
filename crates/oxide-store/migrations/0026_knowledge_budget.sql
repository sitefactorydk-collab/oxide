-- Phase 54b: projects above 10,000 tokens (was 40,000) go into chats as an index. Settings are
-- saved whole, so the old default stands in them as if it had been chosen: move it along.
-- Any other number was the user's own and stays.
UPDATE settings
SET value = json_set(value, '$.projects.knowledgeBudget', 10000)
WHERE key = 'app'
  AND json_valid(value)
  AND json_extract(value, '$.projects.knowledgeBudget') = 40000;
