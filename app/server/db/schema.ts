import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * The database, as the designs require it.
 *
 * Two things shape this schema more than anything else:
 *
 * A job search is 30-50 applications, not one. So an application is a
 * first-class row with a status and its own history, and the profile is the
 * reusable thing behind all of them.
 *
 * Nothing on a resume may be unsupported. Facts are stored atomically in the
 * person's own words and bullets cite the facts they came from, so an
 * unsupported line is detectable rather than merely unlikely.
 */

const id = () => text('id').primaryKey();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

// ── Account ────────────────────────────────────────────────────────────────

/**
 * Mirrors the Clerk user. `id` is Clerk's `sub` (`user_2ab…`), which is text
 * and NOT a uuid — Supabase's `auth.uid()` returns null for it, so any RLS
 * policy must compare against the raw `sub` claim instead. Keeping this column
 * text is what makes that possible later.
 */
export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  /** Drives spelling in generated resumes. A US applicant should not get "organise". */
  locale: text('locale').notNull().default('en-CA'),
  /** From onboarding: internship | new_grad | experienced. */
  stage: text('stage'),
  targetField: text('target_field'),

  /*
   * `page_choice` exists on this table and is DELIBERATELY not declared here.
   *
   * Which they would rather have when the page limit and the detail on the
   * page cannot both be had: 'thin' holds the limit, 'depth' runs over, null
   * is somebody who has never been asked. See drizzle/0014_page_choice.sql.
   *
   * Left out because `getUser` is `db.select().from(users)`, and drizzle
   * builds an explicit column list from this definition — so declaring a
   * column the database does not have yet makes every query on this table
   * fail with 42703, and `getUser` is on the path of every signed-in page.
   * That would take the whole app down for the window between the deploy and
   * Alex applying the migration. `readPageChoice` reads it on its own and
   * tolerates its absence; it can move in here once 0014 is applied.
   */
  plan: text('plan').notNull().default('free'),
  /** One credit is one generation. An entire interview costs one, regardless of length. */
  credits: integer('credits').notNull().default(10),
  creditsResetAt: timestamp('credits_reset_at', { withTimezone: true }),

  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// ── Profile ────────────────────────────────────────────────────────────────

/**
 * The composed resume, which is DERIVED — entries, facts and rules are the
 * source of truth. Editing a fact marks this stale so it can be rebuilt rather
 * than drifting out of step with what the person actually said.
 */
export const profiles = pgTable('profiles', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  resumeStructure: jsonb('resume_structure').notNull().default({}),
  /** Bullet index -> the fact ids supporting it. An uncited bullet is a defect. */
  bulletSources: jsonb('bullet_sources').notNull().default([]),
  /** 0-100, shown on the profile page. Predicts how much hand-editing each tailor needs. */
  strength: integer('strength').notNull().default(0),
  composedAt: timestamp('composed_at', { withTimezone: true }),
  stale: boolean('stale').notNull().default(true),
  /**
   * Sections this person has been through since their last import.
   *
   * A tick in the rail used to mean "this section has something in it", which
   * an import satisfies for every section at once — so an uploaded resume
   * arrived fully ticked before anybody had read a word of it, claiming a check
   * nobody had made.
   *
   * It cannot be derived. Whether somebody has read their own Experience
   * section leaves no trace in the data: a bullet they approved is byte for
   * byte the bullet they never opened. So it is written down when they press
   * Save or Continue, and emptied by the next import, which is the only event
   * that makes every section unread again.
   */
  confirmedSections: jsonb('confirmed_sections').notNull().default([]),
  /**
   * The profile as it stood immediately before the last editorial pass.
   *
   * Polish is the one thing here that rewrites words somebody wrote, across
   * every entry at once, and it can run without being asked for — it fires
   * automatically when Download is pressed on a stale resume. There is no row
   * to put back and no cheap reversal: applying its corrections backwards would
   * turn every "stand-ups" into "standups", including the ones written
   * correctly in the first place. So the state goes in whole, and comes back
   * whole.
   *
   * Holds entries, facts, sections and the three profile fields the pass
   * writes. One pass only — the most recent — and it is cleared by the next
   * edit, because after that it is no longer safe to apply: restoring it would
   * take the edit with it.
   */
  undoSnapshot: jsonb('undo_snapshot'),
  /** When that snapshot was taken. Null means there is nothing to undo. */
  undoAt: timestamp('undo_at', { withTimezone: true }),
  updatedAt: updatedAt(),
}, (t) => ({
  userIdx: uniqueIndex('profiles_user_idx').on(t.userId),
}));

/** A job, project or degree. Facts hang off these. */
export const profileEntries = pgTable('profile_entries', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  title: text('title'),
  org: text('org'),
  /**
   * Where, in three parts.
   *
   * A resume normally prints "Toronto, ON" and adds the country only when the
   * application crosses a border — so the pieces are stored separately and the
   * rendering decides, rather than asking someone to guess the format.
   */
  city: text('city'),
  region: text('region'),
  country: text('country'),
  /** Kept for entries imported from a resume, where only a string was available. */
  location: text('location'),

  /**
   * When, as numbers.
   *
   * Free text produced a resume where one job read "May – Aug 2025" and the
   * next "Summer 2025" — inconsistency a reader notices and reads as
   * carelessness. Stored as parts, formatted in one place.
   */
  startMonth: integer('start_month'),
  startYear: integer('start_year'),
  endMonth: integer('end_month'),
  endYear: integer('end_year'),
  /** Still there, or still studying. Renders as "Present" / "Expected". */
  isCurrent: boolean('is_current').notNull().default(false),
  /** Fallback for imported entries whose dates could not be parsed. */
  datesDisplay: text('dates_display'),

  /** Where to see it. Projects mostly. */
  url: text('url'),
  /** Optional extras a section may carry — GPA, honours, employment type. */
  extra: jsonb('extra').notNull().default({}),
  /** 0 is most recent. Drives both resume order and which gaps get asked about first. */
  orderIndex: integer('order_index').notNull().default(0),
  /**
   * The lines the person wrote themselves, in their own words.
   *
   * These ARE the master resume — it renders from entries deterministically, so
   * what someone types appears immediately with no model involved and no
   * waiting. Facts are something else: detail gathered by the questions, used
   * to make tailoring better rather than to write the resume.
   */
  bullets: jsonb('bullets').notNull().default([]),
  /** Free text for what a project was built with; unused for jobs. */
  tech: text('tech'),
  source: text('source').notNull().default('interview'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  userKindIdx: index('profile_entries_user_kind_idx').on(t.userId, t.kind, t.orderIndex),
}));

/**
 * The sections this person's resume has, what they are called, and their order.
 *
 * A real table rather than a field on `profiles`, and the reason is the bug
 * this exists to fix: `profiles.resume_structure` is DERIVED — rebuilt from
 * rows on every save — so anything that lives only there is destroyed by the
 * next edit. That is not a hypothetical. Polish decided section names, wrote
 * them into that blob, and the next saveEntry wiped them; an uploaded Summary
 * showed up in the preview and vanished the first time somebody pressed Polish,
 * because no row anywhere held one.
 *
 * `content` carries the shapes that have nowhere else to live — a summary's
 * paragraph, a certifications list, a custom section's groups. Entry-shaped
 * sections keep their entries in `profile_entries` with `kind` set to this
 * row's `key`, which that column already allows: it is bare text with no
 * constraint, and the (user, kind, order) index already covers it.
 *
 * No rows means the conventional set, which is what the renderer has always
 * done — so nothing needed backfilling and an untouched profile is unaffected.
 */
export const profileSections = pgTable('profile_sections', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Matches profile_entries.kind for entry-shaped sections. */
  key: text('key').notNull(),
  /** What it is called on the page. The resume's own word for it. */
  label: text('label').notNull(),
  /** One of entries | inline | groups | list | prose. See lib/sections.ts. */
  shape: text('shape').notNull(),
  content: jsonb('content').notNull().default({}),
  /** Position on the page, 0 first. */
  orderIndex: integer('order_index').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  userKeyIdx: uniqueIndex('profile_sections_user_key_idx').on(t.userId, t.key),
  userOrderIdx: index('profile_sections_user_order_idx').on(t.userId, t.orderIndex),
}));

/**
 * One atomic thing the person told us, in their words.
 *
 * A real table rather than a jsonb array: appending to an array means
 * read-modify-write of the whole row, which loses a concurrent edit, and
 * coverage becomes a JS reduce instead of a GROUP BY. Facts are also
 * individually editable and deletable by the user, which an array cannot do.
 */
export const facts = pgTable('facts', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Null for facts about the person rather than one role — skills, contact details. */
  entryId: text('entry_id').references(() => profileEntries.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  text: text('text').notNull(),
  /**
   * Whether the text carries a real quantity. Computed server-side, never taken
   * from the model: a metric fact without a number must not close a metric gap,
   * and that single rule is most of what makes the follow-up questions sharp.
   */
  hasNumber: boolean('has_number').notNull().default(false),
  confidence: real('confidence').notNull().default(1),
  source: text('source').notNull().default('interview'),
  sourceTurnId: text('source_turn_id'),
  status: text('status').notNull().default('active'),
  createdAt: createdAt(),
}, (t) => ({
  entryIdx: index('facts_entry_idx').on(t.userId, t.entryId, t.category),
  categoryIdx: index('facts_category_idx').on(t.userId, t.category),
}));

// ── Interview ──────────────────────────────────────────────────────────────

export const interviewSessions = pgTable('interview_sessions', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('active'),
  phase: text('phase').notNull().default('identity'),
  phaseStartedAtTurn: integer('phase_started_at_turn').notNull().default(0),
  /** Stored so resuming costs no tokens — the question is already decided. */
  pendingQuestion: jsonb('pending_question'),
  /** Points the composed draft could not settle, carried back into the conversation. */
  openQuestions: jsonb('open_questions').notNull().default([]),
  turnCount: integer('turn_count').notNull().default(0),
  startedAt: createdAt(),
  updatedAt: updatedAt(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (t) => ({
  /**
   * At most one live interview per person, enforced rather than assumed.
   * Partial, so completed and abandoned sessions accumulate freely.
   */
  oneActive: uniqueIndex('interview_one_active_idx')
    .on(t.userId)
    .where(sql`${t.status} in ('active', 'paused')`),
}));

export const interviewTurns = pgTable('interview_turns', {
  id: id(),
  sessionId: text('session_id').notNull().references(() => interviewSessions.id, { onDelete: 'cascade' }),
  idx: integer('idx').notNull(),
  question: jsonb('question').notNull(),
  /** Kept verbatim even when extraction found nothing, so a bad turn loses nothing. */
  rawAnswer: text('raw_answer'),
  skipped: boolean('skipped').notNull().default(false),
  createdAt: createdAt(),
}, (t) => ({
  /** Doubles as the idempotency key — a double-submit cannot duplicate facts. */
  seq: uniqueIndex('interview_turns_seq_idx').on(t.sessionId, t.idx),
}));

// ── Applications ───────────────────────────────────────────────────────────

/**
 * The posting, archived.
 *
 * Listings come down within weeks and people need them back before an
 * interview, so the text is stored rather than linked. `requirements` is what
 * makes cross-posting analysis possible — counting demand for a skill across
 * everything someone saved, against what their profile actually says.
 */
export const jobPostings = pgTable('job_postings', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  company: text('company'),
  role: text('role'),
  location: text('location'),
  description: text('description'),
  sourceUrl: text('source_url'),
  /** Normalised skill/requirement strings, extracted once at save time. */
  requirements: jsonb('requirements').notNull().default([]),
  closesAt: timestamp('closes_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => ({
  userIdx: index('job_postings_user_idx').on(t.userId, t.createdAt),
}));

/**
 * One role you are pursuing. This is the row the whole app is organised around.
 *
 * `status` replaces the old single-session flag entirely: an interrupted
 * generation is a row in a state, not a boolean in browser storage.
 */
export const applications = pgTable('applications', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  postingId: text('posting_id').references(() => jobPostings.id, { onDelete: 'set null' }),
  /** draft | applied | interviewing | offer | rejected | withdrawn */
  status: text('status').notNull().default('draft'),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  /** Set when marked applied. Drives the follow-up nudge that keeps people coming back. */
  followUpDueAt: timestamp('follow_up_due_at', { withTimezone: true }),
  notes: text('notes'),
  /**
   * Deleted, but not gone.
   *
   * A hard delete would take the posting copy with it, and the form that takes
   * a posting promises the opposite in as many words: listings come down within
   * weeks and you will want it back the day before an interview. Undo also has
   * to be able to hand the whole thing back — resume versions included — and
   * re-inserting a row graph from a browser tab is not a thing to rely on.
   *
   * Null means live. Every read that lists or opens an application filters on
   * it; `restoreApplication` is the one function that deliberately does not.
   */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  userStatusIdx: index('applications_user_status_idx').on(t.userId, t.status, t.updatedAt),
  followUpIdx: index('applications_follow_up_idx').on(t.userId, t.followUpDueAt),
}));

/**
 * A generated resume. Every version is kept.
 *
 * An instruction edit inserts a new row pointing at its parent rather than
 * mutating — cheap, and it makes undo and comparison free.
 */
export const resumes = pgTable('resumes', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Null for a general resume with no target role. */
  applicationId: text('application_id').references(() => applications.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull().default('tailored'),
  structure: jsonb('structure').notNull(),
  matchScore: integer('match_score'),
  missingRequirements: jsonb('missing_requirements').notNull().default([]),
  log: jsonb('log').notNull().default([]),
  warnings: jsonb('warnings').notNull().default([]),
  /**
   * What the model guessed, back when it was asked.
   *
   * Left alone rather than reused: instruct rows still hold old guesses, and a
   * column holding two different kinds of number — some measured, some
   * imagined — cannot be read honestly by anything.
   */
  estimatedPages: integer('estimated_pages'),
  /**
   * How many pages the compiler actually wrote, or null when nobody counted.
   *
   * Null is ordinary: the measurement is skipped when a request runs short of
   * budget, and an older compile service sends no count at all. A page rule
   * reads null as "not measured" and never as a failure.
   */
  pageCount: integer('page_count'),
  /**
   * Entries the APP removed to reach a page limit, kept whole.
   *
   * Without this the resume is just the shortened version and nothing carries
   * the knowledge of what was taken. Somebody read a page showing one job,
   * typed "why is there just one", and the edit could not help — the other
   * three were not on the page, so there was nothing for it to see or restore.
   *
   * Deliberately NOT a diff against the profile, which was the first design and
   * is wrong twice over. Things go absent for several reasons and a diff cannot
   * tell them apart — it would offer to restore a job somebody deliberately
   * deleted, describing their own decision as a page-limit cut. And a profile
   * moves: restoring from it months later splices today's wording into a resume
   * tailored before it. What is stored here is what was on the page, as it was,
   * at the moment it was taken off.
   *
   * Only the app's own cuts. Anything a person removed by asking is their
   * business and is not offered back.
   */
  dropped: jsonb('dropped').notNull().default([]),
  /**
   * What the person said to keep, and the fitter may not spend.
   *
   * Kept with the application rather than with the version that read it,
   * because the promise is about the role, not about one page: a pin typed
   * into the change box has to survive the next tailor, which is the fit that
   * would otherwise take the same thing off a second time. Carried forward on
   * every save for the same reason `dropped` is.
   *
   * Nothing global lives here. "Keep Aegon on everything" is a rule, and rules
   * have their own table; this is one application's worth of promises.
   */
  pins: jsonb('pins').notNull().default([]),
  version: integer('version').notNull().default(1),
  parentResumeId: text('parent_resume_id'),
  /** running | complete | failed — what the recovery banner reads instead of localStorage. */
  status: text('status').notNull().default('running'),
  /** Cached compiled PDF, keyed by content hash so an unchanged resume never recompiles. */
  pdfPath: text('pdf_path'),
  createdAt: createdAt(),
}, (t) => ({
  appIdx: index('resumes_application_idx').on(t.applicationId, t.version),
  userIdx: index('resumes_user_idx').on(t.userId, t.createdAt),
}));

// ── Rules ──────────────────────────────────────────────────────────────────

/** Persistent preferences, applied to every generation. One row each so they can be toggled. */
export const rules = pgTable('rules', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  active: boolean('active').notNull().default(true),
  /**
   * Position, and therefore priority.
   *
   * The page has always said "Applied in this order" and the model was never
   * told the order meant anything — it received a numbered list and no statement
   * that 1 outranks 2. The prompt says so now.
   */
  orderIndex: integer('order_index').notNull().default(0),
  source: text('source').notNull().default('user'),
  /**
   * The app's reading of the rule, as something it can verify. Null for most.
   *
   * Derived once by a model from the sentence somebody typed, and kept BESIDE
   * their words rather than replacing them — the point of this feature is that
   * a preference is visible and theirs. See RuleCheck in app/lib/rules.ts.
   *
   * Null means guidance: a rule with no machine-checkable reading still goes to
   * the model, and the page says plainly that nothing is being verified.
   */
  check: jsonb('check'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  userIdx: index('rules_user_idx').on(t.userId, t.orderIndex),
}));

// ── Documents ──────────────────────────────────────────────────────────────

/** Uploaded files. Bytes live in object storage; only the pointer lives here. */
export const documents = pgTable('documents', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storagePath: text('storage_path').notNull(),
  /** Anthropic Files API id, so a PDF is uploaded once rather than on every call. */
  anthropicFileId: text('anthropic_file_id'),
  extractedAt: timestamp('extracted_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => ({
  userIdx: index('documents_user_idx').on(t.userId, t.kind),
}));

// ── Metering ───────────────────────────────────────────────────────────────

/**
 * Every model call, recorded.
 *
 * Written by the one function all Anthropic calls pass through, so a future
 * handler cannot silently skip metering. Also what the daily spend ceiling
 * reads — the mechanism that stops one script becoming a very expensive
 * morning.
 */
/**
 * Every attempt at the four things that can fail, and how each one ended.
 *
 * `usage_events` means "a model call completed and was billed" — that is what
 * makes it a usable spend ledger, and putting failures in it would break the
 * one table that currently tells the truth about cost. So this is separate,
 * and it answers a different question: what happened to the person.
 *
 * Six real users' tailors failed in September and the only way to find them
 * was to infer from ABSENCE — a billed usage event with no resume beside it.
 * Which stage failed, and whether the credit went back, could not be
 * recovered at all. That is the whole reason this exists.
 *
 * **A row is written when the attempt STARTS**, not when it fails. A request
 * the platform kills — a serverless timeout, an instance recycled mid-flight
 * — runs no catch block and would otherwise leave nothing at all, which is
 * exactly the failure worth seeing. An attempt with `finishedAt` still null
 * long after it began is one of those.
 *
 * **Nothing here carries the person's work.** No bullet, no posting, no
 * resume text, not even inside an error message — see `sanitise` in
 * lib/failures.ts. A failure log holding somebody's history is a second copy
 * of their resume in a table nobody audits.
 */
export const failures = pgTable('failures', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Which application it was about, where there was one. */
  applicationId: text('application_id').references(() => applications.id, { onDelete: 'cascade' }),
  /** tailor | instruct | compile | preview */
  kind: text('kind').notNull(),
  /**
   * How far it got: limits, model, unreadable, guard_unusable, honesty_emptied,
   * fit, compile, save — or `done` once it finished.
   *
   * The point of the table. A catch block cannot tell which of `fitToPages`
   * and `saveResume` threw into it, so the route updates this as it goes.
   */
  stage: text('stage').notNull(),
  /** app | model | user | upstream — whether anyone should act on it. */
  fault: text('fault'),
  /** The error's class and first line, with anything resume-shaped removed. */
  reason: text('reason'),
  /** Whether the credit went back. The first question anybody asks. */
  refunded: boolean('refunded').notNull().default(false),
  /** Null while in flight. A row still null long after is a killed request. */
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** Whether it ended well. Null while in flight. */
  ok: boolean('ok'),
  createdAt: createdAt(),
}, (t) => ({
  userIdx: index('failures_user_idx').on(t.userId, t.createdAt),
  /** For "what is failing lately", which reads across users. */
  recentIdx: index('failures_recent_idx').on(t.createdAt),
}));

export const usageEvents = pgTable('usage_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
  costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull(),
  resumeId: text('resume_id'),
  sessionId: text('session_id'),
  createdAt: createdAt(),
}, (t) => ({
  userIdx: index('usage_events_user_idx').on(t.userId, t.createdAt),
  /** For the global daily ceiling, which sums across all users. */
  dayIdx: index('usage_events_day_idx').on(t.createdAt),
}));

// ── Feedback ───────────────────────────────────────────────────────────────

/**
 * Raw bytes. Drizzle has no built-in `bytea`, and this is the whole of it.
 *
 * postgres.js hands a `bytea` back as a Buffer and takes one going in, so
 * there is no encoding step in either direction and what comes out is byte for
 * byte what went in — which the self-test checks rather than assumes.
 */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

/**
 * What somebody told us, and where they were standing when they said it.
 *
 * Reachable from every page, signed in or not — a stranger who bounced off the
 * landing page is exactly the person whose reason nobody ever learns, and a
 * form that needs an account cannot hear from them.
 *
 * **`user_id` is nullable, and that is the point.** Everything else in this
 * schema is owned by somebody; this is the one table whose rows may belong to
 * nobody. The cascade below means a row that DOES belong to somebody leaves
 * with their account, screenshots and all.
 *
 * **Nothing is auto-captured from their resume.** The page URL, the window
 * size, the browser string and the build — none of which is their work. The
 * message is theirs to write, and the one thing deliberately left uncaptured
 * is the console log, which in this app can quote a bullet.
 */
export const feedback = pgTable('feedback', {
  /**
   * Shown to the person as the reference for what they just sent, and printed
   * on the row in the inbox, so a message and a conversation about it can be
   * tied together without either side describing it.
   */
  id: id(),
  /** Null for a signed-out visitor. */
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  /**
   * Read off the page URL and then checked against their own applications, so
   * a made-up id is stored as null rather than as a pointer to someone else's.
   *
   * `set null` rather than cascade: a report about an application somebody has
   * since deleted is still a report worth reading.
   */
  applicationId: text('application_id').references(() => applications.id, { onDelete: 'set null' }),
  /** bug | idea | confusing | other */
  kind: text('kind').notNull(),
  message: text('message').notNull(),
  /** Optional, and only asked of someone signed out. Null otherwise. */
  email: text('email'),
  pageUrl: text('page_url'),
  userAgent: text('user_agent'),
  /** "1512x982 @2x" — enough to reproduce a layout bug, nothing more. */
  viewport: text('viewport'),
  /** The deploy, so a report can be tied to the code that was running. */
  appVersion: text('app_version'),
  /**
   * The most recent attempt row for this person, if one is recent enough to
   * plausibly be what they are writing about.
   *
   * The join that makes a one-line "it didn't work" answerable: the failures
   * table already knows which stage broke and whether the credit went back.
   */
  attemptId: bigint('attempt_id', { mode: 'number' }).references(() => failures.id, { onDelete: 'set null' }),
  /**
   * Who sent it, for rate limiting only: a signed-in id, or an HMAC of the
   * address. Never the address itself — a table of IPs is a different kind of
   * record than a table of bug reports.
   */
  sender: text('sender'),
  /** When it was read. Null is the inbox. */
  seenAt: timestamp('seen_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => ({
  /** The admin list: newest first, unread first. */
  recentIdx: index('feedback_recent_idx').on(t.createdAt),
  /** The rate-limit count, which is the only query on the hot path. */
  senderIdx: index('feedback_sender_idx').on(t.sender, t.createdAt),
}));

/**
 * The screenshots, in their own table so the inbox query stays small.
 *
 * In the database rather than in a bucket. Two reasons, both about tonight:
 * the app holds no storage credentials and talks to Postgres and nothing else,
 * so a bucket is a credential and a deploy variable before it is a feature;
 * and an image in a row leaves with the account by the same cascade as
 * everything else, where a bucket would need its own deletion path that has to
 * be remembered in `deleteUserData` forever. Images are shrunk in the browser
 * before they are sent, so a row is a few hundred kilobytes.
 */
export const feedbackShots = pgTable('feedback_shots', {
  id: id(),
  feedbackId: text('feedback_id').notNull().references(() => feedback.id, { onDelete: 'cascade' }),
  /** image/png or image/jpeg, checked against the bytes' own header. */
  contentType: text('content_type').notNull(),
  bytes: bytea('bytes').notNull(),
  /** Stored so the inbox can show a size without reading the image. */
  byteSize: integer('byte_size').notNull(),
  createdAt: createdAt(),
}, (t) => ({
  ofIdx: index('feedback_shots_of_idx').on(t.feedbackId),
}));
