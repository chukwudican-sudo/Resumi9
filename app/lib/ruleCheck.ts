import type { ResumeStructure } from './types';
import { contentFor, planSections } from './sections';
import type { CheckableRule, RuleResult } from './rules';
import { unmatchedNames } from './pins';

/** A piece of free text, and enough about where it came from to go and fix it. */
interface Located {
  /** "your Droady bullet", "your Education entry". Reads inside a sentence. */
  where: string;
  text: string;
}

/**
 * Every piece of free text in a resume, with its provenance.
 *
 * **Not `readableText`, and that is deliberate.** `proofread.ts` already walks a
 * whole structure and looks like the thing to reuse — but it drops dates and
 * URLs on purpose (an address looks misspelled to any spellchecker), it keeps no
 * record of which field a hit came from, and it interleaves section names as
 * literal lines. A search for a banned word run over its output would match the
 * line `SKILLS` and report a hit nobody can act on.
 *
 * This is a different job. A banned-word search has no reason to skip a date or
 * a URL, and "found in your Droady bullet" is a fix somebody can make where
 * "found somewhere" is a puzzle.
 *
 * What it DOES reuse is the layer underneath: `planSections` and `contentFor`
 * already express "every section, known or custom, with all of its text" once,
 * and are already shared by two other walkers for exactly that reason. Only the
 * name and the contact block sit outside them.
 */
export function textOf(structure: ResumeStructure): Located[] {
  const out: Located[] = [];
  const add = (where: string, text?: string | null) => {
    const t = (text ?? '').trim();
    if (t) out.push({ where, text: t });
  };

  add('your name', structure.name);
  for (const [field, value] of Object.entries(structure.contact ?? {})) {
    add(`your ${field}`, value as string | undefined);
  }

  for (const section of planSections(structure)) {
    const content = contentFor(structure, section);
    const where = section.label;

    switch (content.shape) {
      case 'entries':
        for (const e of content.entries) {
          const at = e.heading ? `your ${nameOf(e.heading, e.sub)} entry` : `your ${where} section`;
          add(at, e.heading);
          add(at, e.headingRight);
          add(at, e.sub);
          add(at, e.subRight);
          add(at, e.url);
          e.bullets.forEach((b) => add(`a bullet on ${at}`, b));
        }
        break;

      case 'inline':
        for (const e of content.entries) {
          const at = e.name ? `your ${e.name} entry` : `your ${where} section`;
          add(at, e.name);
          add(at, e.tech);
          add(at, e.url);
          add(at, e.dates);
          e.bullets.forEach((b) => add(`a bullet on ${at}`, b));
        }
        break;

      case 'groups':
        for (const g of content.groups) {
          add(`your ${g.category || where} group`, g.category);
          add(`your ${g.category || where} group`, g.items);
        }
        break;

      case 'list':
        content.items.forEach((i) => add(`your ${where} section`, i));
        break;

      case 'prose':
        add(`your ${where}`, content.text);
        break;
    }
  }

  return out;
}

/**
 * What to call an entry so somebody can find it.
 *
 * The heading alone is not always enough: for a job it is the TITLE, so two
 * engineering roles both come back as "your Software Engineer entry" and the
 * message names neither. The second line usually settles it — but only
 * sometimes, because the slot means different things by section. For experience
 * it holds the employer; for education it holds the whole degree.
 *
 * Length is the tell, and it is a better one than it looks: a short second line
 * is a name (Droady, Ontario Tech) and identifies the entry, while a long one is
 * a description (Bachelor of Engineering in Software Engineering) and only
 * makes the sentence worse.
 */
function nameOf(heading: string, sub: string): string {
  const second = sub.trim();
  return second && second.length <= 40 ? `${heading} at ${second}` : heading;
}

/** Every bullet in the resume, wherever bullets live. */
function bulletsOf(structure: ResumeStructure): Located[] {
  return textOf(structure).filter((t) => t.where.startsWith('a bullet on '));
}

/**
 * Finds a word somebody typed, and only that word.
 *
 * The same escaped-literal-inside-`\b` pattern `correctText` uses, for the same
 * reason its comment gives: without the boundary, forbidding "SQL" would flag
 * every mention of PostgreSQL. Case-insensitive, because a rule about a word is
 * about the word, not about how it was capitalised on the day.
 */
function mentions(haystack: string, term: string): boolean {
  const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return false;
  return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
}

/**
 * What each rule did to this resume.
 *
 * Arithmetic, not a self-report. The model is never asked whether it obeyed —
 * this codebase has been burned by that before, when a tailor dropped a
 * fifteen-month job and its own change log mentioned the role in none of its
 * sixteen entries. A rule that can be checked is checked; a rule that cannot
 * says so.
 *
 * Costs nothing, so it runs on every render rather than being stored. A rule
 * written today is applied to a resume tailored last week, and nothing can go
 * stale.
 */
export function runChecks(
  structure: ResumeStructure,
  rules: CheckableRule[],
  /**
   * What the rendered PDF actually came to, when it has been measured.
   *
   * Null means nobody counted — the compile service is older than this build,
   * or the measurement did not fit in the request's budget. A rule about length
   * then reads as guidance, never as a failure: telling somebody their resume
   * broke a rule because the app did not check is worse than saying nothing.
   */
  measured: {
    pages?: number | null;
    /**
     * Their page-length setting, when it is what decides.
     *
     * Settings decide page length once somebody has chosen there, so a rule
     * that also sets a page count is not the one in force — and checking the
     * resume against it would mark a two-page resume as failing a one-page
     * rule the app was told, in settings, not to apply. Absent means no
     * setting has been chosen and the rule is still the one in force.
     */
    pageSetting?: { words: string } | null;
  } = {},
): RuleResult[] {
  const fields = textOf(structure);
  const bullets = bulletsOf(structure);

  return rules.map((rule): RuleResult => {
    const base = { ruleId: rule.id, text: rule.text };
    if (!rule.check) return { ...base, verdict: 'guidance' };

    /*
     * Every kind is handled by name, and an unrecognised one is guidance.
     *
     * This was an if for forbidden_text and then a fall-through that treated
     * everything else as a bullet-length check, reading `check.limit` off it.
     * The moment a third kind existed, a one-page rule would have failed every
     * bullet longer than one character — and `check` is untyped jsonb, so a
     * kind written by a newer build can reach an older one at any time.
     */
    switch (rule.check.kind) {
      case 'forbidden_text': {
        for (const term of rule.check.terms) {
          const hit = fields.find((f) => mentions(f.text, term));
          if (hit) {
            return {
              ...base,
              verdict: 'fail',
              evidence: `“${term}” is in ${hit.where}.`,
              fix: `Rewrite ${hit.where} without the word “${term}”.`,
            };
          }
        }
        return { ...base, verdict: 'pass' };
      }

      /*
       * The one check that should never fail, and says so when it does.
       *
       * The fitter is told the same names and may not spend them, so a
       * failure here means something else took it off — a tailor that
       * dropped it and a guard that could not match it back, or a person
       * removing it from their profile while the rule still names it. Worth
       * reporting for exactly that reason: it is the app disagreeing with
       * itself, and silence would hide it.
       */
      case 'always_include': {
        /*
         * Resolved the way the fitter resolves it, not by looking for the
         * rule's own words in the resume.
         *
         * A rule reading "Always include the Aegon Wealth Manager experience
         * entry" stores that whole phrase as its name. Searched for
         * literally, it appears nowhere: the employer is "Aegon" and the
         * title is "Wealth Manager (Client Services & Financial Planning)".
         * So the panel on the application said Aegon and Droady were not on a
         * resume carrying both — the app contradicting itself about the one
         * thing it had promised to keep.
         */
        const missing = unmatchedNames(rule.check, structure);
        if (!missing.length) return { ...base, verdict: 'pass' };
        return {
          ...base,
          verdict: 'fail',
          evidence:
            missing.length === 1
              ? `${missing[0]} is not on this resume.`
              : `${missing.join(', ')} are not on this resume.`,
          fix: `Ask for ${missing.join(' and ')} back in the change box, or take ${missing.length === 1 ? 'it' : 'them'} out of this rule.`,
        };
      }

      case 'max_bullet_chars': {
        const limit = rule.check.limit;
        const over = bullets.filter((b) => b.text.length > limit);
        if (!over.length) return { ...base, verdict: 'pass' };
        return {
          ...base,
          verdict: 'fail',
          evidence:
            over.length === 1
              ? `One bullet runs to ${over[0].text.length} characters.`
              : `${over.length} bullets run over ${limit} characters.`,
          fix: `Shorten every bullet to under ${limit} characters.`,
        };
      }

      case 'max_pages': {
        if (measured.pageSetting) {
          return {
            ...base,
            verdict: 'guidance',
            evidence: `Page length is set in your account settings (${measured.pageSetting.words}), so this rule's page count is not the one used.`,
          };
        }
        const limit = rule.check.limit;
        const pages = measured.pages;
        if (typeof pages !== 'number') return { ...base, verdict: 'guidance' };
        if (pages <= limit) return { ...base, verdict: 'pass' };
        return {
          ...base,
          verdict: 'fail',
          evidence: `This version runs to ${pages} ${pages === 1 ? 'page' : 'pages'}.`,
          fix: `Cut it down to ${limit} ${limit === 1 ? 'page' : 'pages'}.`,
        };
      }

      default:
        return { ...base, verdict: 'guidance' };
    }
  });
}
