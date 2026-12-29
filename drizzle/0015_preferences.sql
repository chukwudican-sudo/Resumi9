-- Settings a person chooses, and the skills a past polish run rewrote.
--
-- Two unrelated additions in one file because both are applied by hand and
-- both are read defensively until they are: the code that uses them treats a
-- missing column as "nothing set" (42703), so applying this late changes
-- nothing for the worse and applying it changes nothing for anybody who has
-- not chosen.

-- 1. Preferences. One jsonb column rather than a column per setting, so the
--    next setting does not need its own migration. Validated in
--    lib/preferences.ts on the way in AND out; anything not recognised there
--    reads as unset. NULL is "never chosen", which is the state almost
--    everybody is in and which keeps today's behaviour exactly.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "preferences" jsonb;

-- 2. Their skills as they were before the last polish rewrote them.
--
--    Polish used to replace every skill fact with the model's own grouping —
--    new headings, merged spellings, and anything over three words dropped as
--    "prose". It no longer touches skills at all. But the only copy of what a
--    person had before is `undo_snapshot`, and that is an undo buffer: it is
--    thrown away on their very next save. Measured at the time of writing, 4 of
--    27 profiles still had one. This keeps theirs, durably, so the Technical
--    Skills page can show what changed and offer it back. Nothing is restored
--    automatically — the person decides.
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "pre_polish_skills" jsonb;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "pre_polish_at" timestamp with time zone;

-- The skill facts out of each snapshot that still exists, as the stored
-- "Category: items" strings. Only where none has been kept already, so running
-- this twice keeps the first copy.
UPDATE "profiles"
SET
  "pre_polish_skills" = (
    SELECT COALESCE(jsonb_agg(f ->> 'text'), '[]'::jsonb)
    FROM jsonb_array_elements("undo_snapshot" -> 'facts') AS f
    WHERE f ->> 'category' = 'skill'
  ),
  "pre_polish_at" = "undo_at"
WHERE "undo_snapshot" IS NOT NULL
  AND jsonb_typeof("undo_snapshot" -> 'facts') = 'array'
  AND "pre_polish_skills" IS NULL;
