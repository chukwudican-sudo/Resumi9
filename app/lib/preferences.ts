import { DEFAULT_PAGE_TARGET, type CheckableRule } from './rules';

/**
 * How somebody wants their resumes made, as they set it on the account page.
 *
 * Stored as one jsonb column (`users.preferences`, migration 0015) so a new
 * setting does not need a migration of its own. Every field is optional and
 * ABSENT means "never chosen" — which is not the same as choosing Resumi's
 * default, and the difference shows up in exactly one place: a page rule.
 *
 * Validated on the way in and on the way out. The column is written only by
 * `savePreferences`, but it is jsonb, and a value that is not one of the ones
 * below is treated as absent rather than trusted.
 */
export interface Preferences {
  /**
   * Page length. A number of pages, `'none'` for no limit at all, or
   * `'default'` for Resumi's own default chosen on purpose.
   */
  pageLimit?: PageLimitSetting;
  /** Most skills lines a tailored resume prints. */
  skillsLines?: number;
  /** Most skill terms a tailored resume prints, across all its lines. */
  skillsTerms?: number;
}

export type PageLimitSetting = 1 | 2 | 3 | 'none' | 'default';

export const PAGE_LIMIT_OPTIONS: readonly PageLimitSetting[] = ['default', 1, 2, 3, 'none'];

/**
 * Resumi's own skills cap, said as Resumi's.
 *
 * Four lines and about two dozen terms. Measured across 293 real tailored
 * resumes the median printed 46 terms and the worst 140 — one posting for a
 * trade desk support role got 105, 45 of them under a single heading. A
 * recruiter reads that as keyword stuffing, and it buries the six or seven
 * things the employer actually asked for. Four lines of six or so is what
 * fits on one printed line each and still covers a technical profile.
 */
export const DEFAULT_SKILLS_LINES = 4;
export const DEFAULT_SKILLS_TERMS = 24;

/** The bounds a setting must fall inside, or it is ignored. */
export const SKILLS_LINES_RANGE = { min: 1, max: 8 } as const;
export const SKILLS_TERMS_RANGE = { min: 5, max: 60 } as const;

/** Whatever was stored, reduced to the settings this file recognises. */
export function readPreferences(raw: unknown): Preferences {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Preferences = {};
  if ((PAGE_LIMIT_OPTIONS as readonly unknown[]).includes(value.pageLimit)) {
    out.pageLimit = value.pageLimit as PageLimitSetting;
  }
  const lines = Number(value.skillsLines);
  if (Number.isInteger(lines) && lines >= SKILLS_LINES_RANGE.min && lines <= SKILLS_LINES_RANGE.max) {
    out.skillsLines = lines;
  }
  const terms = Number(value.skillsTerms);
  if (Number.isInteger(terms) && terms >= SKILLS_TERMS_RANGE.min && terms <= SKILLS_TERMS_RANGE.max) {
    out.skillsTerms = terms;
  }
  return out;
}

/** The skills cap in force: theirs where they set one, Resumi's otherwise. */
export function skillsCap(prefs: Preferences): { lines: number; terms: number; theirs: boolean } {
  return {
    lines: prefs.skillsLines ?? DEFAULT_SKILLS_LINES,
    terms: prefs.skillsTerms ?? DEFAULT_SKILLS_TERMS,
    theirs: prefs.skillsLines !== undefined || prefs.skillsTerms !== undefined,
  };
}

/** Where the page limit in force came from. */
export type PageLimitSource = 'setting' | 'rule' | 'default';

export interface EffectivePageLimit {
  /** Pages it may run to. Infinity when they chose no limit. */
  target: number;
  /** Whether there is no limit at all. */
  none: boolean;
  /** Whether a person set this, as opposed to Resumi supplying it. */
  theirs: boolean;
  source: PageLimitSource;
  /**
   * The page count their RULES ask for, whether or not it is the one in force.
   *
   * Null when no rule sets one. This is what the account page reads to show a
   * conflict: a rule saying one page and a setting saying two is two places
   * disagreeing about the same thing, and the person should see that rather
   * than discover which one quietly won.
   */
  ruleLimit: number | null;
}

/** The smallest page count any of their rules sets, or null. */
export function ruleLimitOf(rules: readonly CheckableRule[]): number | null {
  const limits = rules
    .map((r) => (r.check?.kind === 'max_pages' ? r.check.limit : null))
    .filter((n): n is number => typeof n === 'number' && n > 0);
  return limits.length ? Math.min(...limits) : null;
}

/**
 * The page limit in force, and why.
 *
 * Settings decide. Two places setting page length was a rule nobody could
 * see — a rule saying one page, a setting saying two, and only the app knowing
 * which it obeyed. So once somebody chooses here, this is the answer and their
 * rules are not consulted for length.
 *
 * Until they have chosen, a rule they already wrote is honoured — and that is
 * shown on the account page as the thing in force, with the choice beside it.
 * Reading it any other way would change the length of every resume for
 * everybody who wrote "keep it to one page" the day this shipped, without a
 * word to any of them.
 */
export function effectivePageLimit(prefs: Preferences, rules: readonly CheckableRule[]): EffectivePageLimit {
  const ruleLimit = ruleLimitOf(rules);
  const setting = prefs.pageLimit;

  if (setting === 'none') return { target: Number.POSITIVE_INFINITY, none: true, theirs: true, source: 'setting', ruleLimit };
  if (typeof setting === 'number') return { target: setting, none: false, theirs: true, source: 'setting', ruleLimit };
  if (setting === 'default') {
    return { target: DEFAULT_PAGE_TARGET, none: false, theirs: false, source: 'default', ruleLimit };
  }
  if (ruleLimit !== null) return { target: ruleLimit, none: false, theirs: true, source: 'rule', ruleLimit };
  return { target: DEFAULT_PAGE_TARGET, none: false, theirs: false, source: 'default', ruleLimit };
}

/**
 * Whether their rules and their setting disagree about page length.
 *
 * Only a disagreement when both exist and say different things. A rule that
 * sets the limit because nothing else has is not in conflict with anything —
 * it is just the thing in force, and the account page says so.
 */
export function pageLimitConflict(limit: EffectivePageLimit): boolean {
  return limit.ruleLimit !== null && limit.source !== 'rule' && limit.target !== limit.ruleLimit;
}

/** "one page", "2 pages", "no page limit". */
export function pageLimitWords(target: number): string {
  if (!Number.isFinite(target)) return 'no page limit';
  return target === 1 ? 'one page' : `${target} pages`;
}
