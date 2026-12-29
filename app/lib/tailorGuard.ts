import { NOTHING_ASKED, type Asked } from './asked';
import { parseDates } from './entryFormat';
import { patternFor, waysOfWriting } from './requirementMatch';
import { splitTerms, withoutAside } from './names';
import type { ResumeStructure } from './types';

/**
 * What the tailoring pass is not allowed to quietly take away.
 *
 * Read the provenance before trusting the premise. This was written after a
 * tailored resume appeared to lose a fifteen-month job, and that turned out to
 * be wrong: the person had deleted the entry themselves while testing, and the
 * model had tailored faithfully from a profile that no longer held it. Entry
 * deletion is a hard delete with no audit trail, which is why it took reading
 * timestamps to find out.
 *
 * So the headline case here — a tailored resume losing a whole entry — has
 * never been observed. It is a precaution, kept because the prompt forbids it
 * (rules 2 and 3 in systemPrompt.ts), because a model that is merely asked will
 * eventually not comply, and because the cost of being wrong is asymmetric: a
 * restore that should not have happened leaves a duplicate anybody can see and
 * delete, while a deletion nobody catches is a hole in an employment history.
 *
 * Two of the things it fixes ARE observed and were verified separately:
 *
 *   - Section names. The tailor's schema has no field for `sections` and sets
 *     additionalProperties false, so the model cannot return the naming polish
 *     chose however well it behaves. Every tailored resume was losing it —
 *     visible as "WORK EXPERIENCE" on a master resume and "EXPERIENCE" on the
 *     tailored copy of the very same resume.
 *   - Dropped skills. A real polish run lost "Ms PowerPoint" from a skills
 *     list; the same recovery lives in polish.ts for the same reason.
 *
 * Reverting a changed date or a tidied employer name is likewise precautionary,
 * and is the half worth keeping most: a missing job is visible the moment
 * somebody reads their own resume, while a date moved by three months looks
 * right, reads right, and is found by a background check.
 *
 * The guard only ever moves the resume back toward the profile. It restores and
 * it reverts; it never deletes, never trims, never invents a third thing.
 */

type Experience = ResumeStructure['experience'][number];
type Project = ResumeStructure['projects'][number];
type Education = ResumeStructure['education'][number];

export interface Repair {
  /**
   * Decides where it surfaces and how loudly. See surfaceRepairs.
   *
   * `asked` is not a repair at all — it is the guard standing down because the
   * person asked for this, recorded so the change log can say so. `unclear` is
   * the opposite: a removal was worded, was not clear enough to act on, and the
   * person needs to know that and be given the words that would work.
   */
  kind: 'entry' | 'bullets' | 'field' | 'skill' | 'extra' | 'asked' | 'unclear';
  /** One sentence, addressed to the person, ready to render. */
  message: string;
  /** The same event in the change log's voice. */
  logLine: string;
}

export interface TailorGuardResult {
  structure: ResumeStructure;
  repairs: Repair[];
  /**
   * Nothing in what came back could be matched to the profile.
   *
   * Not a repair — a failure. The guard's restores are a safety net under a
   * tailoring that mostly worked; when EVERY entry has to be restored, there
   * was no tailoring, and `structure` below is simply the profile again. One
   * real run did this: the model wrote a full resume (3,315 output tokens),
   * none of it arrived in a shape this file could read, and the untouched
   * profile was saved as a tailored resume with eleven "put back" warnings and
   * a credit spent. The caller refunds and says so instead.
   */
  unusable: boolean;
  /**
   * Entries the guard put back, by the name they answer to.
   *
   * So the model's own account can be checked against what actually happened.
   * One screen said "Removed the Aegon entry as instructed" on the left while
   * the right said it had been put back — the log is the only one of the two
   * nobody verifies.
   */
  restored: string[];
}

// ── comparing ──────────────────────────────────────────────────────────────

/** Letters and digits only — the same comparison polish.ts makes, for the same reason. */
function norm(text: string | null | undefined): string {
  return (text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * What the model returned, as an object, whatever it sent.
 *
 * A forced tool call does not guarantee the shape inside it: a nested object
 * can arrive as a JSON string holding the same thing. Everything downstream
 * reads `raw.experience` and finds nothing, so a whole tailored resume reads as
 * an empty one — which is exactly how a real tailor came to be saved as the
 * person's own untouched profile. Parsing here costs nothing and turns a silent
 * emptiness into either a resume or an honest failure.
 */
export function normaliseTailored(tailored: unknown): unknown {
  if (typeof tailored !== 'string') return tailored;
  try {
    return JSON.parse(tailored);
  } catch {
    return null;
  }
}

/**
 * A date range reduced to what it says rather than how it was typed.
 *
 * "May – Aug 2025", "May 2025 – Aug 2025" and "05/2025 – 08/2025" are one key.
 * The model is forbidden from changing dates and mostly does not, but it does
 * reformat them — and a reformat read as a deletion would put a duplicate job
 * on somebody's resume. Anything unparseable falls back to its letters, so an
 * odd range still matches itself.
 */
function dateKey(dates: string | null | undefined): string {
  const parts = parseDates(dates);
  if (!parts.startYear && !parts.endYear) return norm(dates);
  return [
    parts.startYear ?? '',
    parts.startMonth ?? '',
    parts.isCurrent ? 'now' : parts.endYear ?? '',
    parts.isCurrent ? '' : parts.endMonth ?? '',
  ].join('-');
}

type Match<T> = (source: T, tailored: T) => boolean;

/**
 * Equality on every named part, where an empty part never matches.
 *
 * Without that, two entries which both omit a location match on "" and the
 * wrong one is declared a survivor — which is the failure this module exists to
 * catch, produced by the module itself.
 */
const byParts =
  <T,>(...parts: ((item: T) => string)[]): Match<T> =>
  (a, b) =>
    parts.every((part) => {
      const key = part(a);
      return key !== '' && key === part(b);
    });

/** One name inside the other: "Resumi" tailored to "Resumi — Resume Tailoring Platform". */
const byContainedName: Match<Project> = (a, b) => {
  const x = norm(a.name);
  const y = norm(b.name);
  // Long enough that containment means something — "api" sits inside "rapidapi".
  return x.length >= 6 && y.length >= 6 && (x.includes(y) || y.includes(x));
};

/**
 * How far each field is trusted as identity, strongest first.
 *
 * Dates and employer names are the two things rule 2 forbids changing AND that
 * no tailoring decision wants to change — there is no job-specific better
 * version of "Aegon". Titles are the opposite: the model is explicitly allowed
 * to rewrite them, and did ("Wealth Manager" became "Wealth Manager (Client
 * Services & Financial Planning)"). So a title match is worthless as identity
 * and a title mismatch says nothing at all.
 *
 * Dates alone is deliberately not a rung. Two unrelated jobs sharing
 * "2023 – 2024" is ordinary; an employer rename is a rule-2 violation and rare.
 * That rung carries the location with it or it does not run.
 */
const EXPERIENCE_LADDER: Match<Experience>[] = [
  byParts((x) => norm(x.org), (x) => dateKey(x.dates)),
  byParts((x) => norm(x.org)),
  byParts((x) => dateKey(x.dates), (x) => norm(x.location)),
];

const PROJECT_LADDER: Match<Project>[] = [
  byParts((p) => norm(p.name)),
  byContainedName,
  byParts((p) => dateKey(p.dates), (p) => norm(p.tech)),
];

// Degree is never a key: composeDegree bolts the credential, honours and GPA
// onto the field of study, so the string is composite and any part can move.
const EDUCATION_LADDER: Match<Education>[] = [
  byParts((e) => norm(e.school), (e) => dateKey(e.dates)),
  byParts((e) => norm(e.school)),
];

/**
 * Pairs tailored entries back to the source entries they came from.
 *
 * Greedy, strongest rung first, and every match is consumed: a source entry
 * claims at most one tailored entry and a tailored entry answers for at most
 * one source entry. Without consumption two roles at the same employer collapse
 * onto each other and the second never reads as deleted — which is the shape of
 * a promotion, and the shape of the bug.
 *
 * A rung completes across every entry before the next is tried, so a weaker key
 * can never claim an entry a stronger one was going to want.
 */
export function pairUp<T>(source: T[], tailored: T[], ladder: Match<T>[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const claimed = new Set<number>();

  for (const matches of ladder) {
    for (let s = 0; s < source.length; s += 1) {
      if (pairs.has(s)) continue;
      const t = tailored.findIndex((item, i) => !claimed.has(i) && matches(source[s], item));
      if (t === -1) continue;
      pairs.set(s, t);
      claimed.add(t);
    }
  }

  return pairs;
}

/**
 * Puts back what is missing, beside the neighbour it had.
 *
 * Not at its old index — the model has reordered by then and the index means
 * nothing. Not at the end either: appended, a fifteen-month role reads as the
 * least important thing on the page, and if it was the most recent job the
 * section stops making chronological sense.
 *
 * Beside its neighbour, because the master resume is already in the person's
 * order: buildResume sorts a section by recency when every entry is dated and
 * keeps the order they gave when they are not. Anchoring on a surviving
 * neighbour inherits whichever rule applied, without imposing a sort on a
 * section the model deliberately reordered.
 *
 * Each restored entry becomes an anchor for the next, so two consecutive
 * deletions come back in the order they were in.
 */
export function restoreMissing<T>(
  source: T[],
  tailored: T[],
  pairs: Map<number, number>,
  /**
   * Whether an entry that did not come back should be put back.
   *
   * Absent — every caller before instructions existed — means yes, always,
   * which is what the tailor path still does. An entry the person asked to
   * remove is reported separately in `removed`, and must NOT be filtered out of
   * `source` by the caller instead: an entry missing from the source list reads
   * as a stray further down and earns a "this is not in your profile" warning
   * for the very thing they asked to delete.
   */
  keep?: (item: T) => boolean,
): { entries: T[]; missing: T[]; removed: T[] } {
  const from = new Map<number, number>();
  for (const [s, t] of pairs) from.set(t, s);

  // Slots carry where they came from rather than being tracked by identity:
  // every splice invalidates a cached index, and two entries can legitimately
  // look identical.
  const out = tailored.map((item, t) => ({ item, from: from.get(t) ?? -1 }));
  const missing: T[] = [];
  const removed: T[] = [];

  for (let s = 0; s < source.length; s += 1) {
    if (out.some((slot) => slot.from === s)) continue;
    if (keep && !keep(source[s])) {
      removed.push(source[s]);
      continue;
    }
    missing.push(source[s]);

    let at = -1;
    for (let before = s - 1; before >= 0 && at < 0; before -= 1) {
      const i = out.findIndex((slot) => slot.from === before);
      if (i >= 0) at = i + 1;
    }
    for (let after = s + 1; after < source.length && at < 0; after += 1) {
      const i = out.findIndex((slot) => slot.from === after);
      if (i >= 0) at = i;
    }
    out.splice(at < 0 ? out.length : at, 0, { item: source[s], from: s });
  }

  /*
   * Back into the order they are printed in, which is not the tailor's to
   * decide.
   *
   * Measured across eleven resumes from one run: three of them printed a
   * project still marked "Present" BELOW one that finished in August, and
   * several put MealApp above Resumi where the profile has Resumi first. The
   * model reorders by relevance — a reasonable instinct, and wrong, because a
   * reader checks a resume's dates run downwards and reads a break in them as
   * carelessness. The profile's order is already the right one: it came from
   * inPrintOrder, which sorts on real date parts rather than on the display
   * string a model sees.
   *
   * A stray — something that came back matching nothing in the source — keeps
   * its place after whatever preceded it rather than being swept to the end.
   * It earns its own warning elsewhere, and moving it as well would make that
   * warning harder to understand, not easier.
   */
  let last = -1;
  const ordered = out.map((slot) => {
    if (slot.from >= 0) last = slot.from;
    return { ...slot, at: slot.from >= 0 ? slot.from : last + 0.5 };
  });
  ordered.sort((a, b) => a.at - b.at);

  return { entries: ordered.map((slot) => slot.item), missing, removed };
}

// ── reconciling a matched pair ─────────────────────────────────────────────

/**
 * Words that describe what somebody was hired to be.
 *
 * Titles are rewritten by design and that is fine. Seniority is the exception:
 * an internship rewritten as a job is a claim about what they were hired to do,
 * and unlike everything else here it is a pure token test with no judgement in
 * it.
 */
const JUNIOR = /\b(intern|internship|co-?op|trainee|apprentice|assistant|junior|jr|student|volunteer)\b/i;

function reverted(
  kind: 'dates' | 'employer' | 'school' | 'location' | 'title',
  what: string,
  to: string,
  /** Where it was set back to. An edit compares against the version on screen. */
  from: string,
): Repair {
  const nouns: Record<typeof kind, string> = {
    dates: 'dates',
    employer: 'employer name',
    school: 'school name',
    location: 'location',
    title: 'title',
  };
  return {
    kind: 'field',
    message:
      kind === 'title'
        ? `The title on ${what} had been changed in a way that reads more senior, so it was set back to what ${from} says: ${to}.`
        : `The ${nouns[kind]} on ${what} had been changed, so ${nouns[kind] === 'dates' ? 'they were' : 'it was'} set back to what ${from} says: ${to}.`,
    logLine: `${what}: ${nouns[kind]} set back to ${to}; the tailoring had changed ${nouns[kind] === 'dates' ? 'them' : 'it'}.`,
  };
}

const jobLabel = (x: { title?: string; org?: string; dates?: string }) =>
  [x.title, x.org && `at ${x.org}`].filter(Boolean).join(' ') || 'a role';

/**
 * Trimming bullets is what tailoring is for. Trimming all of them is a deletion
 * that left the sign up, and a heading with nothing under it is worse than
 * either keeping the entry or cutting it.
 */
function keepBullets(
  source: string[],
  tailored: unknown,
  what: string,
  repairs: Repair[],
  from: string,
  /**
   * Whether an empty entry is allowed to stay empty.
   *
   * True when the person worded a removal. Blanket protection is the mistake
   * that stopped "remove the Aegon job" working, and it would stop "remove the
   * coursework line" the same way.
   */
  allowEmpty: boolean,
): string[] {
  const kept = asList<string>(tailored).filter((b) => typeof b === 'string' && b.trim());
  if (kept.length > 0 || source.length === 0 || allowEmpty) return kept;
  repairs.push({
    kind: 'bullets',
    message: `${what} came back with no bullet points at all, so the ones from ${from} were kept. Trim them yourself if the resume runs long.`,
    logLine: `${what}: every bullet had been removed, leaving a heading over nothing. Restored from ${from}.`,
  });
  return source;
}

// ── the pass ───────────────────────────────────────────────────────────────

/**
 * Everything the tailoring returned, checked against everything it was given.
 *
 * `tailored` is typed unknown rather than ResumeStructure on purpose: the type
 * is a claim about a tool schema, not about what actually arrives, and a
 * structure whose `experience` is a bare string would otherwise throw inside a
 * `.map` on the server — after the credit has been spent.
 */
export function validateTailored(
  source: ResumeStructure,
  tailored: unknown,
  /**
   * What the source is, in the person's words. A tailor compares against the
   * profile; an instruction edit compares against the version on screen, and
   * telling somebody their bullets were "restored from your profile" when they
   * came from the previous version is simply untrue.
   */
  options: {
    sourceLabel?: string;
    /**
     * What the person asked for in their own words.
     *
     * Absent on the tailor path, where nobody typed anything, and the guard
     * then behaves exactly as it did before instructions were read at all.
     */
    asked?: Asked;
    /**
     * Everything else the person's own record says, for the skills check.
     *
     * Their answered facts, which are part of their record and not part of
     * the structure — Figma was in the facts and in no skills line, and a
     * tailor that lists it for a design posting is reporting rather than
     * inventing. Absent means the structure alone is the vocabulary.
     */
    alsoSaid?: string;
    /**
     * The posting, for deciding whether a skill the tailor left out mattered.
     *
     * Absent means every omission is treated as worth putting back, which is
     * how this behaved before and is the safe reading when there is nothing
     * to judge relevance against.
     */
    posting?: string;
  } = {},
): TailorGuardResult {
  const repairs: Repair[] = [];
  const from = options.sourceLabel ?? 'your profile';
  const asked = options.asked ?? NOTHING_ASKED;
  const raw = (normaliseTailored(tailored) ?? {}) as Partial<ResumeStructure>;

  /** The guard standing down, recorded so the change log can say so. */
  const asAsked = (logLine: string): Repair => ({ kind: 'asked', message: logLine, logLine });

  /**
   * A refusal that says what would have worked.
   *
   * A backstop now rather than the main path: a wording that means two things
   * is put to the person as a question before anything runs. This is what
   * catches a removal neither the app nor the model queried.
   */
  const unclear = (name: string, noun: string): Repair => ({
    kind: 'unclear',
    message: `You asked for ${name} to go, but not clearly enough to act on, so it was put back. "Remove the ${name} ${noun}" will do it.`,
    logLine: `${name}: put back — the instruction read as a removal but was not clear enough to act on.`,
  });

  // ── experience ──
  const srcJobs = asList<Experience>(source.experience);
  const outJobs = asList<Experience>(raw.experience).filter((e) => e && typeof e === 'object');
  const jobPairs = pairUp(srcJobs, outJobs, EXPERIENCE_LADDER);

  const reconciledJobs = outJobs.map((out, t) => {
    const s = [...jobPairs].find(([, ti]) => ti === t)?.[0];
    if (s === undefined) return out;
    const src = srcJobs[s];
    const fixed: Experience = { ...out };
    const what = jobLabel(src);

    /*
     * Reverted, not merely flagged — unless they asked for it.
     *
     * A dropped job is visible the moment somebody reads their own resume; a
     * date quietly moved by three months looks right, reads right, and is found
     * by a background check. So a date changes only when the instruction named
     * this entry AND stated the date that came back; anything else is set back.
     */
    if (dateKey(out.dates) !== dateKey(src.dates)) {
      if (asked.allowsDates(src.org, asText(out.dates))) {
        fixed.dates = asText(out.dates);
        repairs.push(asAsked(`${what}: dates changed to ${fixed.dates}, as you asked.`));
      } else {
        repairs.push(reverted('dates', what, src.dates, from));
        fixed.dates = src.dates;
      }
    } else {
      fixed.dates = src.dates;
    }
    if (norm(out.org) !== norm(src.org)) repairs.push(reverted('employer', what, src.org, from));
    fixed.org = src.org;
    if (norm(out.location) !== norm(src.location) && norm(src.location)) {
      repairs.push(reverted('location', what, src.location, from));
    }
    fixed.location = src.location;

    if (JUNIOR.test(src.title ?? '') && !JUNIOR.test(asText(out.title))) {
      repairs.push(reverted('title', what, src.title, from));
      fixed.title = src.title;
    }

    fixed.bullets = keepBullets(asList<string>(src.bullets), out.bullets, what, repairs, from, asked.askedForRemoval);
    return fixed;
  });

  const jobs = restoreMissing(srcJobs, reconciledJobs, jobPairs, (job) => !asked.removes('experience', job.org));
  for (const gone of jobs.removed) {
    repairs.push(asAsked(`${jobLabel(gone)}: removed, as you asked.`));
  }
  for (const lost of jobs.missing) {
    if (asked.nearlyRemoves(lost.org)) {
      repairs.push(unclear(lost.org, 'job'));
      continue;
    }
    repairs.push({
      kind: 'entry',
      message: `The tailoring dropped your ${jobLabel(lost)}${lost.dates ? ` (${lost.dates})` : ''} and it has been put back as ${from} has it. Read it over — it will not sound like the entries around it.`,
      logLine: `${jobLabel(lost)}: this role was dropped from the tailored version. Restored from ${from}, unedited.`,
    });
  }

  // ── projects ──
  const srcProjects = asList<Project>(source.projects);
  const outProjects = asList<Project>(raw.projects).filter((p) => p && typeof p === 'object');
  const projectPairs = pairUp(srcProjects, outProjects, PROJECT_LADDER);

  const reconciledProjects = outProjects.map((out, t) => {
    const s = [...projectPairs].find(([, ti]) => ti === t)?.[0];
    if (s === undefined) return out;
    const src = srcProjects[s];
    const fixed: Project = { ...out };
    const what = src.name || 'a project';
    if (dateKey(out.dates) !== dateKey(src.dates)) {
      if (asked.allowsDates(src.name, asText(out.dates))) {
        fixed.dates = asText(out.dates);
        repairs.push(asAsked(`${what}: dates changed to ${fixed.dates}, as you asked.`));
      } else {
        repairs.push(reverted('dates', what, src.dates, from));
        fixed.dates = src.dates;
      }
    } else {
      fixed.dates = src.dates;
    }
    // The schema asks for the link to come back untouched. Asking is not
    // enforcing, and a link is not something tailoring has an opinion about.
    fixed.url = src.url;
    fixed.bullets = keepBullets(asList<string>(src.bullets), out.bullets, what, repairs, from, asked.askedForRemoval);
    return fixed;
  });

  const projects = restoreMissing(
    srcProjects,
    reconciledProjects,
    projectPairs,
    (project) => !asked.removes('projects', project.name),
  );
  for (const gone of projects.removed) {
    repairs.push(asAsked(`${gone.name}: removed, as you asked.`));
  }
  for (const lost of projects.missing) {
    if (asked.nearlyRemoves(lost.name)) {
      repairs.push(unclear(lost.name, 'project'));
      continue;
    }
    repairs.push({
      kind: 'entry',
      message: `The tailoring dropped your ${lost.name} project and it has been put back as ${from} has it.`,
      logLine: `${lost.name}: this project was dropped from the tailored version. Restored from ${from}, unedited.`,
    });
  }

  // ── education ──
  const srcSchools = asList<Education>(source.education);
  const outSchools = asList<Education>(raw.education).filter((e) => e && typeof e === 'object');
  const schoolPairs = pairUp(srcSchools, outSchools, EDUCATION_LADDER);

  const reconciledSchools = outSchools.map((out, t) => {
    const s = [...schoolPairs].find(([, ti]) => ti === t)?.[0];
    if (s === undefined) return out;
    const src = srcSchools[s];
    const fixed: Education = { ...out };
    const what = src.school || 'your education';
    if (dateKey(out.dates) !== dateKey(src.dates)) {
      if (asked.allowsDates(src.school, asText(out.dates))) {
        fixed.dates = asText(out.dates);
        repairs.push(asAsked(`${what}: dates changed to ${fixed.dates}, as you asked.`));
      } else {
        repairs.push(reverted('dates', what, src.dates, from));
        fixed.dates = src.dates;
      }
    } else {
      fixed.dates = src.dates;
    }
    if (norm(out.school) !== norm(src.school)) repairs.push(reverted('school', what, src.school, from));
    fixed.school = src.school;
    fixed.location = src.location;
    // A degree is a credential, not a pitch. There is no job-specific better
    // way to say "Bachelor of Engineering in Software Engineering".
    fixed.degree = src.degree;
    /*
     * Education gets the floor the other two always had.
     *
     * It did not, and that is what cost a real coursework line: every bullet on
     * the resume was deleted at once, experience and projects were handed back
     * theirs, and education — the one section with nothing underneath it — kept
     * the emptiness.
     */
    fixed.bullets = keepBullets(asList<string>(src.bullets), out.bullets, what, repairs, from, asked.askedForRemoval);
    return fixed;
  });

  const schools = restoreMissing(srcSchools, reconciledSchools, schoolPairs);
  for (const lost of schools.missing) {
    repairs.push({
      kind: 'entry',
      message: `The tailoring dropped ${lost.degree || 'your degree'} at ${lost.school} and it has been put back.`,
      logLine: `${lost.school}: this qualification was dropped from the tailored version. Restored from ${from}.`,
    });
  }

  // ── skills ──
  //
  // Reordering and regrouping is licensed; dropping is not, and skills are what
  // a recruiter keyword-scans. Recovered at term level rather than group level,
  // because the grouping is the tailor's to decide and the terms are not.
  const srcSkills = asList<ResumeStructure['skills'][number]>(source.skills);
  const outSkills = asList<ResumeStructure['skills'][number]>(raw.skills)
    .filter((g) => g && typeof g === 'object' && asText(g.items).trim())
    .map((g) => ({ category: asText(g.category) || 'Skills', items: asText(g.items) }));

  /*
   * "Still there" is a reading, not a string comparison.
   *
   * This used to ask whether the exact normalised term came back. It does not
   * survive ordinary regrouping: a model that wrote "Git/GitHub" for "Git,
   * GitHub", or "Data Pipelines/ETL" for "Data Pipelines", was judged to have
   * dropped the originals — and the repair then appended them to whichever
   * group happened to be last. That is how Git, GitHub, Vercel and Cloudflare
   * Workers ended up filed under "AI & Data", and how "Data Pipelines" came to
   * be listed twice on the same resume.
   *
   * `waysOfWriting` and `patternFor` are the same readers the requirement match
   * uses, so "C++" is found, "Go" is not found inside "Google", and a term
   * inside a combined item counts as present.
   */
  // Shared, and bracket-aware: a comma inside "(Vercel, Cloudflare)" does not
  // end a term. See names.ts — this was written out by hand in eleven places.

  /**
   * The line a source group was renamed to, judged by what is still on it.
   *
   * A renamed line keeps its terms — that is what makes it the same line — so
   * the one holding most of them is the one to put a missing term back on.
   * Null when nothing holds any of them, which means the line really is gone
   * and a new one is the honest answer.
   */
  const renamedTo = (
    group: ResumeStructure['skills'][number],
    into: ResumeStructure['skills'],
  ) => {
    const mine = splitTerms(asText(group.items)).filter((t) => norm(t));
    let best: { group: (typeof into)[number]; held: number } | null = null;
    for (const candidate of into) {
      const items = splitTerms(asText(candidate.items));
      const held = mine.filter((term) =>
        items.some((item) => waysOfWriting(term).some((way) => patternFor(way).test(item))),
      ).length;
      if (held > 0 && (!best || held > best.held)) best = { group: candidate, held };
    }
    return best?.group ?? null;
  };
  const written = outSkills.map((g) => g.items).join(', ');
  /*
   * Whether the tailored lines still list this skill, gloss or no gloss.
   *
   * "GitHub Actions (CI/CD)" written back as "GitHub Actions" is the same
   * skill with its parenthetical dropped, and an exact test read it as
   * missing — so the full original was appended alongside, and the resume
   * printed "GitHub Actions" and "GitHub Actions (CI/CD)" on one line.
   */
  const stillThere = (term: string) =>
    [term, withoutAside(term)]
      .filter(Boolean)
      .some((form) => waysOfWriting(form).some((way) => patternFor(way).test(written)));

  /*
   * A skill they have never claimed, taken off.
   *
   * The repair below this is one-directional and always has been: it puts
   * back what the tailoring dropped and says nothing about what the tailoring
   * ADDED. Reproduced on demand — a model returning a "Cloud & DevOps" line
   * holding Kubernetes, Terraform and AWS SageMaker, none of them anywhere in
   * the profile, came through this function with zero repairs.
   *
   * The vocabulary is the person's whole record: their skills, every word of
   * their own entries, and the facts they have answered. Categories are NOT
   * checked — grouping and naming a group is the tailor's to decide, and a
   * category is a heading rather than a claim.
   *
   * An item is kept if the record says it, OR if it is a compound whose every
   * part the record says: "Git/GitHub" merges two sourced terms and is not an
   * invention, and refusing it would make regrouping impossible.
   */
  const vocabulary = [
    ...srcSkills.map((g) => `${asText(g.category)} ${asText(g.items)}`),
    ...asList<any>(source.experience).map((e) => [e?.title, e?.org, ...(e?.bullets ?? [])].join(' ')),
    ...asList<any>(source.projects).map((p) => [p?.name, p?.tech, ...(p?.bullets ?? [])].join(' ')),
    ...asList<any>(source.education).map((e) => [e?.degree, e?.school, ...(e?.bullets ?? [])].join(' ')),
    asText(source.summary),
    options.alsoSaid ?? '',
  ].join(' \n ');

  const theirs = (term: string) => waysOfWriting(term).some((way) => patternFor(way).test(vocabulary));
  const partsOf = (item: string) =>
    item.split(/[\/&+()]|,| and /i).map((t) => t.trim()).filter(Boolean);

  /*
   * What survives of one item, which is not always all or nothing.
   *
   * "Data Pipelines/ETL" came back for a profile holding "Data Pipelines" and
   * no ETL anywhere. Dropping the item takes a real skill off with the
   * invented one; keeping it prints a claim they never made. So the item is
   * rewritten to the half that is theirs, and only the other half is
   * reported.
   */
  const asClaimed = (item: string): { keep: string; dropped: string[] } => {
    if (theirs(item)) return { keep: item, dropped: [] };
    const parts = partsOf(item);
    if (parts.length < 2) return { keep: '', dropped: [item] };
    const mine = parts.filter((part) => theirs(part));
    if (mine.length === parts.length) return { keep: item, dropped: [] };
    return { keep: mine.join('/'), dropped: parts.filter((part) => !theirs(part)) };
  };

  const invented: string[] = [];
  for (const group of outSkills) {
    const kept: string[] = [];
    for (const item of splitTerms(group.items)) {
      const { keep, dropped } = asClaimed(item);
      if (keep) kept.push(keep);
      invented.push(...dropped);
    }
    group.items = kept.join(', ');
  }

  const skills = outSkills.length ? outSkills.map((g) => ({ ...g })) : srcSkills.map((g) => ({ ...g }));
  const lostTerms: string[] = [];
  const droppedTerms: string[] = [];
  const setAside: string[] = [];

  /*
   * How much of the person's skills vocabulary survived the tailoring.
   *
   * The difference between an editorial choice and a malfunction. Choosing
   * which skills to lead with for a posting IS the tailor's job, and a guard
   * that reverses every omission is not protecting anybody — it is overruling
   * the thing it is guarding. But a pass that returns four terms out of fifty
   * has not made a choice, it has failed, and that is the case this was
   * written for: a real run lost "Ms PowerPoint" with no reason to.
   *
   * The bar is deliberately low, because it is not the main protection. A
   * term the posting actually asks for comes back whatever this says, so the
   * only thing riding on it is what happens to terms nobody wanted — and
   * dropping half of those is a defensible edit, where keeping a quarter of
   * somebody's vocabulary is not a resume for this job, it is a failure.
   */
  const everyTerm = srcSkills.flatMap((g) => splitTerms(asText(g.items))).filter((t) => norm(t));
  const survived = everyTerm.filter((t) => stillThere(t)).length;
  const malfunctioned = everyTerm.length >= 8 && survived < everyTerm.length * 0.25;

  /** Whether this posting asks for the thing, in any of its spellings. */
  const wanted = (term: string) => {
    const against = options.posting ?? '';
    if (!against.trim()) return true;
    return [term, withoutAside(term)]
      .filter(Boolean)
      .some((form) => waysOfWriting(form).some((way) => patternFor(way).test(against)));
  };

  if (outSkills.length) {
    // Group by group, so a term goes home rather than to the end. Regrouping is
    // the tailor's to decide; losing somebody's PowerPoint is not.
    for (const group of srcSkills) {
      const gone = splitTerms(asText(group.items)).filter((t) => norm(t) && !stillThere(t));
      /*
       * A skill the person asked to lose stays lost.
       *
       * Looser than the rule for a whole entry on purpose: the worst a wrong
       * grant does here is take one word out of a comma list, in plain view,
       * where the worst a wrong grant does to an entry is delete a job.
       */
      const licensed = gone.filter((term) => asked.removesSkill(term));
      droppedTerms.push(...licensed);
      const unlicensed = gone.filter((term) => !asked.removesSkill(term));

      /*
       * A term the tailor left out, left out.
       *
       * Every omission used to come back, and on a trading-floor posting that
       * meant forcing "Prompt Engineering, Large Language Models (LLMs),
       * Claude, AI Agents" onto a resume the tailor had deliberately cleared
       * of them — six terms, named in the change log as having been "put
       * back", filling a section on the page the fitter is always short of.
       * The same mechanism kept re-adding Excel, PowerPoint and Microsoft 365
       * to technical roles.
       *
       * So an omission stands unless keeping it mattered: the posting asks
       * for the term by name, or the tailoring dropped so much of the
       * vocabulary that it was not selecting at all. The rest is reported as
       * a choice rather than a repair, because it is one.
       */
      const missing = malfunctioned ? unlicensed : unlicensed.filter((term) => wanted(term));
      setAside.push(...unlicensed.filter((term) => !missing.includes(term)));
      if (!missing.length) continue;
      lostTerms.push(...missing);
      /*
       * Where a put-back term goes when its line has been RENAMED.
       *
       * The old answer was to create a line with the source's category name,
       * and it produced the orphan on a real resume: the tailor renamed
       * "AI & Data" to "AI & ML" for a machine-learning posting, two of that
       * line's terms were judged missing, and the repair appended a second
       * line — "AI & Data: AI-Assisted Development Tools" — stranded at the
       * bottom under Tools & Practices. One category, printed twice, the
       * second time with one item under it.
       *
       * So a new line is the last resort rather than the default. The term
       * goes to the line that already holds the most of its old companions,
       * which is where a renamed line is: same terms, different heading.
       */
      const home =
        skills.find((g) => norm(g.category) === norm(group.category)) ?? renamedTo(group, skills);
      if (home) home.items = [home.items, ...missing].filter(Boolean).join(', ');
      else skills.push({ category: asText(group.category) || 'Skills', items: missing.join(', ') });
    }
  }

  /*
   * The same term twice, taken out.
   *
   * "Data Pipelines" was printed twice on one resume by an older version of
   * the repair above, and those rows are still read back by edits. Cheap
   * insurance either way: a reader who sees one item listed twice reads the
   * whole page as careless, and a repair that appends can always collide with
   * something a regroup moved.
   *
   * First occurrence wins, so the tailor's ordering survives.
   *
   * A gloss counts as the same term: "GitHub Actions" beside "GitHub Actions
   * (CI/CD)" is one skill printed twice, which is exactly what the put-back
   * produced before `stillThere` learned to look past a bracket. The longer
   * spelling is the one kept, because it is the person's own.
   *
   * Still NOT matched: "Vercel" against "Cloud Platforms (Vercel,
   * Cloudflare)". One term listing another inside it is a judgement about
   * what a line means, and that pair is in the person's own profile, where it
   * belongs to them.
   */
  const withoutRepeats = (groups: ResumeStructure['skills']) => {
    const key = (item: string) => norm(withoutAside(item)) || norm(item);

    // The spelling to print for each term: the longest one written anywhere,
    // so a gloss survives wherever the tailor happened to put the short form.
    const fullest = new Map<string, string>();
    for (const group of groups) {
      for (const item of splitTerms(asText(group.items))) {
        const k = key(item);
        if (!k) continue;
        const best = fullest.get(k);
        if (!best || item.length > best.length) fullest.set(k, item);
      }
    }

    const printed = new Set<string>();
    return groups
      .map((group) => ({
        ...group,
        items: splitTerms(asText(group.items))
          .map((item) => {
            const k = key(item);
            if (!k || printed.has(k)) return '';
            printed.add(k);
            return fullest.get(k) ?? item;
          })
          .filter(Boolean)
          .join(', '),
      }))
      .filter((group) => group.items.trim());
  };

  if (droppedTerms.length) {
    repairs.push(asAsked(`Skills: removed ${droppedTerms.join(', ')}, as you asked.`));
  }

  if (invented.length) {
    repairs.push({
      kind: 'skill',
      message: `${invented.length === 1 ? 'A skill was' : `${invented.length} skills were`} listed that ${from} does not mention, so ${invented.length === 1 ? 'it was' : 'they were'} taken off: ${invented.join(', ')}.`,
      logLine: `Skills: removed ${invented.join(', ')} — not in ${from}.`,
    });
  }

  if (lostTerms.length) {
    repairs.push({
      kind: 'skill',
      message: `${lostTerms.length} of your skills were missing from the tailored version and have been put back.`,
      logLine: `Skills: put back ${lostTerms.length} ${lostTerms.length === 1 ? 'term' : 'terms'} the tailoring dropped — ${lostTerms.join(', ')}.`,
    });
  }

  /*
   * Skills left out on purpose, reported as a choice rather than reversed.
   *
   * These used to be forced back onto the page with a line saying they had
   * been "put back", which was the app overruling the selection it had just
   * asked for. They are still the person's skills and still in their profile;
   * they are not on THIS resume, and the log says so plainly so nobody has to
   * compare two versions to find out.
   */
  if (setAside.length) {
    repairs.push({
      kind: 'skill',
      message: '',
      logLine:
        `Skills: left out ${setAside.length} ${setAside.length === 1 ? 'term' : 'terms'} this posting does not ask for — ` +
        `${setAside.join(', ')}. They stay in your profile.`,
    });
  }

  // ── the rest ──
  // `returned`, not `from`: `from` is now the label for where restores come
  // from, and a parameter of the same name would quietly shadow it here.
  const keepList = (returned: unknown, fallback: string[] | undefined, what: string): string[] | undefined => {
    const src = fallback ?? [];
    // Nothing on the profile means nothing on the tailored copy.
    //
    // This used to hand back whatever the model sent when there was no source
    // list to check against — and the tailor's schema still has these fields,
    // so it can fill one in. That is an invented credential on somebody's
    // resume, which is the one failure this whole guard exists to prevent.
    // Certifications stored as entries leave this field empty, so it stopped
    // being a corner case and started being everybody who has any.
    if (!src.length) return fallback;
    // Never asked for is not the same as dropped.
    //
    // The tailoring schema no longer carries these — the model was filling them
    // in, and everything it filled in was thrown away here anyway. Without this
    // line, an absent field reads as a deletion and every single tailor reports
    // "your certifications were missing and have been put back". These fields
    // were optional even before that, so an omission was never proof of a loss.
    /*
     * `returned`, and this is the whole bug.
     *
     * The parameter was renamed to `returned` precisely so it would not shadow
     * the `from` label in the enclosing scope — and the body was left reading
     * `from`. That is a string, never undefined, so the early return above
     * never fired; `asList` of a string is an empty list, so `out` was always
     * empty and EVERY item counted as missing. The result was a line on every
     * tailor, for every person with certifications or awards, saying they had
     * been dropped and restored when nothing had happened to them at all.
     *
     * The type system could not help: both are in scope, both are readable,
     * and one of them happens to be a string.
     */
    if (returned === undefined) return src;
    const out = asList<string>(returned).filter((v) => typeof v === 'string' && v.trim());
    const missing = src.filter((v) => !out.some((o) => norm(o) === norm(v)));
    if (!missing.length) return out;
    repairs.push({
      kind: 'entry',
      message: `Your ${what} were missing from the tailored version and have been put back.`,
      logLine: `${what}: ${missing.length} missing ${missing.length === 1 ? 'item' : 'items'} restored from your profile.`,
    });
    return [...out, ...missing];
  };

  // Same rule for the summary: a tailored copy does not grow a section the
  // master resume does not have. The person decides what sections they have.
  /*
   * Four ways this can go, and the person's own words decide two of them.
   *
   * A tailored copy still does not grow a section the master resume lacks —
   * that rule stopped four tailors in a row logging "Added a summary…" on a
   * resume with no summary on it. But "add a summary" is somebody asking for
   * one, and dropping it silently was the app refusing a request without
   * saying so.
   */
  const returnedSummary = asText(raw.summary).trim();
  const hadSummary = Boolean(source.summary?.trim());
  let summary: string | undefined;
  if (hadSummary && returnedSummary) {
    summary = returnedSummary;
  } else if (hadSummary && asked.dropsSummary) {
    summary = undefined;
    repairs.push(asAsked('Summary: removed, as you asked.'));
  } else if (hadSummary) {
    summary = source.summary;
    repairs.push({
      kind: 'entry',
      message: 'Your summary was missing from the tailored version and has been put back.',
      logLine: `Summary: dropped by the tailoring and restored from ${from}.`,
    });
  } else if (returnedSummary && asked.wantsSummary) {
    summary = returnedSummary;
    repairs.push(asAsked('Summary: added, as you asked.'));
  } else {
    summary = undefined;
  }

  // An entry that answers to nothing in the profile is reported and kept. The
  // asymmetry is deliberate: restoring only ever adds something removable,
  // while deleting on a bad match destroys real work.
  const strays = outJobs.length - jobPairs.size;
  if (strays > 0) {
    repairs.push({
      kind: 'extra',
      message: `There ${strays === 1 ? 'is an entry' : `are ${strays} entries`} in this resume that ${strays === 1 ? 'is' : 'are'} not in your profile. Check ${strays === 1 ? 'it' : 'them'} before you send this.`,
      logLine: `${strays} experience ${strays === 1 ? 'entry does' : 'entries do'} not correspond to anything in your profile.`,
    });
  }

  const restored = [
    ...jobs.missing.map((job) => job.org),
    ...projects.missing.map((project) => project.name),
    ...schools.missing.map((school) => school.school),
  ].filter((name): name is string => typeof name === 'string' && Boolean(name.trim()));

  return {
    repairs,
    restored,
    /*
     * Not one entry answered to anything in the source.
     *
     * Every restore above fired, so `structure` below is the source copied back
     * with a pile of "we put this back" notices attached. That is not a tailored
     * resume, and saving it as one is how somebody paid a credit for their own
     * profile under a new filename.
     */
    /*
     * Removals the person asked for do not count against this.
     *
     * A one-job resume plus "remove that job" pairs nothing and has a source
     * entry, which read as a failed edit and returned a 502 — refusing the
     * request and blaming the model for it.
     */
    unusable:
      jobPairs.size + projectPairs.size + schoolPairs.size === 0 &&
      srcJobs.length + srcProjects.length + srcSchools.length - jobs.removed.length - projects.removed.length > 0,
    structure: {
      // Nothing the tailored copies carry that the source does not.
      name: source.name,
      contact: source.contact,
      summary,
      education: schools.entries,
      experience: jobs.entries,
      projects: projects.entries,
      skills: withoutRepeats(skills),
      certifications: keepList(raw.certifications, source.certifications, 'certifications'),
      awards: keepList(raw.awards, source.awards, 'awards'),
      // The tailor's schema has no field for these and forbids extra ones, so
      // the model cannot return them however well it behaves — and every
      // tailored resume was silently losing the section names polish chose.
      // Visible as "WORK EXPERIENCE" on the master and "EXPERIENCE" on the
      // tailored copy of the same resume.
      sections: source.sections,
    },
  };
}

/**
 * Splits repairs into the two places the screen already has for them.
 *
 * A restore is both a thing to check before sending and an edit that was made,
 * so most go in both or the two panels contradict each other. Recovered skill
 * terms are the exception: worth recording, not worth stopping over.
 *
 * Guard lines lead the log. The point of a restore notice is lost at item
 * fourteen of sixteen.
 */
/**
 * The model's own account, minus the parts of it that did not happen.
 *
 * It writes the change log, and nothing checked it: one edit logged "Removed
 * the Aegon (Wealth Manager) entry from Experience as instructed" beside a
 * panel saying the entry had been put back. Both sentences on one screen, one
 * of them false. A line claiming a removal of something that was restored is
 * dropped — the restore notice beside it already says what happened.
 */
export function withoutUndoneClaims(lines: string[], restored: string[]): string[] {
  const names = restored.filter((name) => name.trim());
  if (!names.length) return lines;
  return lines.filter((line) => {
    if (!/\b(remov\w*|delet\w*|dropp?\w*|cut|excluded|omitted)\b/i.test(line)) return true;
    return !names.some((name) => patternFor(name).test(line));
  });
}

export function surfaceRepairs(repairs: Repair[]): { warnings: string[]; log: string[] } {
  return {
    // `asked` joins `skill` in the log only: the guard standing down because
    // somebody asked it to is not something to check before sending.
    // A repair with no message is log-only by design — a deliberate omission
    // is worth recording and is not something to check before sending.
    warnings: repairs
      .filter((r) => r.kind !== 'skill' && r.kind !== 'asked')
      .map((r) => r.message)
      .filter(Boolean),
    log: repairs.map((r) => r.logLine),
  };
}

/** An entry whose dates on a saved resume no longer match the profile. */
export interface StaleDate {
  /** What to call the entry, in the person's own words. */
  what: string;
  /** What the saved version prints. */
  onThePage: string;
  /** What the profile says now. */
  inProfile: string;
}

/**
 * Entries whose dates a later profile edit has left behind.
 *
 * A saved resume version is a snapshot, and the only thing that reconciles it
 * with the profile is the guard — which runs on a tailor or an edit and
 * nowhere else. So correcting a date in the profile leaves every version that
 * already exists printing the old one, and the only way to find out is to
 * apply some unrelated edit and watch the dates change. Reported from one real
 * account: *"an existing version keeps the old dates after the profile is
 * fixed, until some edit is applied."*
 *
 * Reporting rather than rewriting, and that is a deliberate choice about
 * something the person may already have sent. Silently restating the dates on
 * a version they emailed last week would make the app's copy disagree with the
 * PDF in somebody's inbox, with nothing saying it had happened. A line that
 * says which dates have moved leaves the decision where it belongs.
 *
 * Matched on employer, project name and school — never on dates, which are the
 * thing being compared. An entry renamed since it was saved is not reported,
 * because nothing can tell it from a different entry; that is the same limit
 * `droppedKey` documents, and the same data-model gap behind it.
 */
export function staleDates(
  profile: ResumeStructure | null | undefined,
  saved: ResumeStructure | null | undefined,
): StaleDate[] {
  if (!profile || !saved) return [];
  const out: StaleDate[] = [];

  const compare = <T,>(
    savedList: T[] | undefined,
    profileList: T[] | undefined,
    nameOf: (item: T) => string,
    datesOf: (item: T) => string | null | undefined,
  ) => {
    for (const entry of savedList ?? []) {
      const name = norm(nameOf(entry));
      if (!name) continue;
      const source = (profileList ?? []).find((candidate) => norm(nameOf(candidate)) === name);
      if (!source) continue;
      const theirs = asText(datesOf(source));
      const printed = asText(datesOf(entry));
      // Only a real difference. A reformat is not a stale date, and the whole
      // point of dateKey is that "May – Aug 2025" and "May 2025 – Aug 2025"
      // are the same range typed two ways.
      if (!theirs || !printed || dateKey(theirs) === dateKey(printed)) continue;
      out.push({ what: nameOf(entry), onThePage: printed, inProfile: theirs });
    }
  };

  compare(saved.experience, profile.experience, (e) => e.org ?? '', (e) => e.dates);
  compare(saved.projects, profile.projects, (p) => p.name ?? '', (p) => p.dates);
  compare(saved.education, profile.education, (e) => e.school ?? '', (e) => e.dates);

  return out;
}

/**
 * The sentence shown when a version's dates have been left behind.
 *
 * Returns a LIST, so a caller appending it to `warnings` cannot spread a
 * string into its own characters — which typechecks, and is how one real
 * resume's change log came to be stored one letter per row.
 *
 * Names them. "Some dates are out of date" sends somebody comparing two
 * screens; the whole value of noticing is in saying which.
 */
export function staleDatesLines(stale: readonly StaleDate[]): string[] {
  if (!stale.length) return [];
  const named = stale.map((s) => `${s.what} (${s.onThePage}, now ${s.inProfile})`).join('; ');
  return [
    `Your profile's dates have changed since this version was saved: ${named}. ` +
      'This version still prints the old ones — tailor again, or apply any change, and they are set back to what your profile says.',
  ];
}
