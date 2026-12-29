-- Which somebody would rather have when their page limit and the detail on
-- their resume cannot both be had.
--
-- The app can reach a one-page rule on almost any resume by cutting every
-- entry back to a single line, and for some people that is exactly right — an
-- application form that will not take two pages, an employer who said one
-- page. For others "one page" meant "keep it tight" and a page of one-line
-- entries is worse than running over. Nothing in the resume tells those two
-- apart, so the app stops, says what each costs, and remembers the answer.
--
-- Three states and all three matter. NULL is not a default, it is a person who
-- has never been asked, and it is the state almost everybody is in: the app
-- keeps the detail, runs over, and puts the choice to them. 'thin' holds the
-- limit however thin the page gets. 'depth' keeps the detail and runs over —
-- the same outcome as NULL, but chosen, so it stops being offered.
--
-- On `users` beside locale and stage, because it is a preference about how
-- their resumes are made rather than a fact about their work history.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "page_choice" text;

-- The app only ever writes these two, and a typo should not become a third.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_page_choice_known'
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_page_choice_known"
      CHECK ("page_choice" IS NULL OR "page_choice" IN ('thin', 'depth'));
  END IF;
END $$;
