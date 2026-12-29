import type { ResumeStructure } from './types';
import { textOf } from './ruleCheck';

/**
 * Which of a posting's requirements are already on a resume.
 *
 * Shown on the application page while the tailor is still writing, so it has
 * to cost nothing and arrive with the page: no model call, just the posting's
 * own extracted requirements checked against the words on the profile. A match
 * that needed a model would add to the very wait it is there to fill.
 *
 * **Word-for-word, with three loosenings and no more:**
 *
 *   - Spacing and hyphens. "Power BI", "PowerBI" and "Power-BI" are one tool.
 *   - Spelling. The tailor writes Canadian English, so "visualisation" and
 *     "modelling" on a resume meet "visualization" and "modeling" in a posting.
 *   - Other names for the same thing, in ALIASES. "LLM" on a resume is
 *     generative AI; "MS Excel" in a posting is Excel.
 *
 * What it will not do is count a RELATED skill. Power BI is not Tableau, and
 * PostgreSQL is not the word SQL. That is why the screen says "not found on
 * your resume" rather than "you don't have it": a literal check can honestly
 * claim the first and never the second.
 */

export interface RequirementMatch {
  /** Found on the resume, in the posting's own order. */
  have: string[];
  /** Not found, in the posting's own order. */
  missing: string[];
}

/**
 * Other ways a resume says the same thing a posting asked for.
 *
 * Directional on purpose: a key is what the POSTING asked for, and its values
 * are what satisfy it. LLM work is generative AI, but a resume that says
 * "generative AI" may mean image models, so it does not satisfy a posting that
 * asks for LLMs. Same thing, different name — never a neighbouring skill.
 */
const ALIASES: Record<string, string[]> = {
  'generative ai': ['genai', 'gen ai', 'llm', 'large language model'],
  llm: ['large language model'],
  llms: ['llm', 'large language model'],
  'large language model': ['llm'],
  'large language models': ['llm'],
  ai: ['artificial intelligence'],
  'artificial intelligence': ['ai'],
  ml: ['machine learning'],
  'machine learning': ['ml'],
  nlp: ['natural language processing'],
  'natural language processing': ['nlp'],
  javascript: ['js'],
  postgres: ['postgresql'],
  postgresql: ['postgres'],
  'node.js': ['nodejs'],
  nodejs: ['node.js'],
  aws: ['amazon web services'],
  'amazon web services': ['aws'],
  gcp: ['google cloud'],
  'google cloud': ['gcp'],
  kubernetes: ['k8s'],
  k8s: ['kubernetes'],
  'ci/cd': ['ci cd', 'continuous integration'],
  rest: ['restful'],
  'rest api': ['restful'],
  /*
   * Spellings of the same product, and acronyms of the same phrase.
   *
   * Every one of these was a gap reported on the insights page while the
   * profile said the same thing the other way round: React against "Reactjs",
   * SDLC against "software development life cycle", VS Code against "Vscode".
   * They are the same thing written differently — never a neighbouring skill,
   * which is the line this table does not cross. PyTorch still does not
   * satisfy a posting asking for deep learning.
   */
  react: ['reactjs', 'react.js'],
  reactjs: ['react'],
  'react.js': ['react'],
  vue: ['vuejs', 'vue.js'],
  vuejs: ['vue'],
  'vue.js': ['vue'],
  'vs code': ['vscode', 'visual studio code'],
  vscode: ['vs code', 'visual studio code'],
  'visual studio code': ['vs code', 'vscode'],
  sdlc: ['software development life cycle', 'software development lifecycle'],
  'software development life cycle': ['sdlc'],
  'software development lifecycle': ['sdlc'],
  qa: ['quality assurance'],
  'quality assurance': ['qa'],
  azure: ['microsoft azure'],
  'microsoft azure': ['azure'],
};

export function matchRequirements(
  structure: ResumeStructure | null | undefined,
  requirements: string[],
): RequirementMatch {
  const haystack = structure ? textOf(structure).map((t) => t.text).join('\n') : '';
  const have: string[] = [];
  const missing: string[] = [];
  for (const requirement of requirements) {
    const found = haystack !== '' && waysOfWriting(requirement).some((way) => patternFor(way).test(haystack));
    (found ? have : missing).push(requirement);
  }
  return { have, missing };
}

/**
 * The gaps still open after somebody edited the resume by hand.
 *
 * Both figures on the review panel — the match score and "they ask for 13
 * things you have not mentioned" — were written by the tailor and then carried
 * forward unchanged through every edit. So a resume could gain PyTorch by
 * instruction and still be told PyTorch was missing, and a whole job could be
 * removed without either number moving. On screen that reads as the app not
 * having looked, which is exactly what was happening.
 *
 * Composed the same way the tailor composes it, so an edited resume and a
 * freshly tailored one are measured by one rule:
 *
 *   - a gap the model named survives only while it is still literally absent,
 *   - plus any requirement a literal check cannot now find.
 *
 * The model's own wording is kept where it survives ("Feature Engineering /
 * Loss Function Design experience" says more than "feature engineering"), and
 * a literal gap it already covers is not added twice.
 */
export function gapsAfterEdit(
  carried: string[],
  structure: ResumeStructure,
  requirements: string[],
): string[] {
  const haystack = textOf(structure)
    .map((t) => t.text)
    .join('\n');
  const onTheResume = (term: string) =>
    term.trim() !== '' && waysOfWriting(term).some((way) => patternFor(way).test(haystack));

  const kept = carried.filter((gap) => !onTheResume(gap));
  const found = matchRequirements(structure, requirements).missing.filter(
    (gap) => !kept.some((named) => named.toLowerCase().includes(gap.toLowerCase())),
  );
  return [...kept, ...found];
}

/**
 * The match score moved by what the edit actually changed.
 *
 * The score is the MODEL's judgement — how well this resume reads against this
 * posting — and an edit does not get one of those, because asking would put a
 * second model call on a free, instant action. So the number is not recomputed;
 * it is nudged, by the only part of it anybody can measure without asking.
 *
 * Closing one of twenty requirements moves it five points, opening one moves it
 * back five. Deliberately modest: the alternative was a frozen number that had
 * already been contradicted by the list of gaps printed directly beneath it,
 * and a score that moves with its own evidence beats one that cannot move at
 * all. When nothing measurable changed, neither does the score.
 */
export function rescore(
  stored: number | null,
  before: string[],
  after: string[],
  requirements: string[],
): number | null {
  if (stored === null || requirements.length === 0) return stored;
  const closed = before.length - after.length;
  if (closed === 0) return stored;
  const moved = stored + (closed / requirements.length) * 100;
  return Math.max(0, Math.min(100, Math.round(moved)));
}

/**
 * The requirement, its aliases, and its forms without a vendor prefix or plural.
 *
 * Exported because the guard needs the same reading of a technical term: it was
 * deciding whether a skill had been dropped by exact string, so a model that
 * wrote "Git/GitHub" for "Git, GitHub" or "Data Pipelines/ETL" for "Data
 * Pipelines" had its skills "restored" into a duplicate.
 */
export function waysOfWriting(requirement: string): string[] {
  const term = requirement.trim().toLowerCase();
  if (!term) return [];
  const ways = new Set([term, ...(ALIASES[term] ?? [])]);
  // "MS Excel", "Microsoft Word": the product, whoever made it.
  const vendor = /^(?:ms|microsoft)\s+(.+)$/.exec(term);
  if (vendor) ways.add(vendor[1]);
  // "REST APIs" asked for; "REST API" written. Not below four letters, where
  // stripping an s turns "aws" into something else, and never a double s.
  if (term.length >= 4 && term.endsWith('s') && !term.endsWith('ss')) ways.add(term.slice(0, -1));
  /*
   * A version on the end: "C++20" is C++, "Python 3" is Python.
   *
   * Nobody writes the version in a posting and plenty of people write it in a
   * profile, so the most specific thing somebody can say about a skill made it
   * invisible. Measured: a real AI Engineer posting asking for "c/c++", "llm"
   * and "rag" matched NOTHING on a project whose tech line reads "C++20, CUDA,
   * PyTorch, LangGraph, MCP, pgvector" — and `patternFor('c++')` matches
   * "c/c++" perfectly well. The version was the whole difference.
   *
   * Only where the digits are clearly a version and not part of the name,
   * which is the whole difficulty: S3, EC2, ES6, log4j and SHA256 are names
   * that happen to end in a number, and stripping those turns "S3" into "s".
   * So either a separator sits before the digits ("Python 3", "Java 17") or
   * the name ends in punctuation that no identifier would ("C++20", ".NET 6").
   * Everything else keeps its digits.
   */
  const versioned = /^(.*?)[\s-]*(\d+(?:\.\d+)*)$/.exec(term);
  if (versioned) {
    const base = versioned[1].trim();
    const separated = /[\s-]/.test(term.slice(base.length, term.length - versioned[2].length));
    if (base.length >= 2 && (separated || /[^a-z0-9]$/.test(base))) ways.add(base);
  }
  return [...ways];
}

/**
 * One way of writing a term, as a pattern that finds only that term.
 *
 * The boundaries are hand-rolled rather than `\b`, because `\b` fails exactly
 * where technical terms live: it cannot see the end of "C++" or "C#", and it
 * happily finds the "C" inside "C++". Here a match may not touch another letter,
 * digit, plus or hash on either side.
 */
export function patternFor(way: string): RegExp {
  const body = way
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/i[sz](e|ed|es|ing|ation|ations|er|ers)(?![a-z])/g, 'i[sz]$1')
    .replace(/y[sz](e|ed|es|ing|er|ers)(?![a-z])/g, 'y[sz]$1')
    .replace(/el{1,2}(ing|ed|er|ers)(?![a-z])/g, 'el{1,2}$1')
    // A separator that may not be there at all. "Power BI" is written "PowerBI"
    // and "back-end" is written "backend" — and when a requirement term is
    // checked against the bullet it came from, a hyphen that only exists on one
    // side reads as a different word. That cost a good rewrite once: "worked
    // across mobile, backend, and web" became "front-end (mobile, web) and
    // back-end development" — the same fact in the posting's vocabulary, which
    // is the whole job — and the honesty check called it an invented claim.
    .replace(/[\s-]+/g, '[\\s\\-]*');
  // A plural on the resume still counts: "APIs" for "API". Not on one- and
  // two-letter terms, where an s makes a different word ("C" and "CS").
  const plural = way.length >= 3 && /[a-z]$/.test(way) && !way.endsWith('s') ? 's?' : '';
  return new RegExp(`(?<![a-z0-9+#])${body}${plural}(?![a-z0-9+#])`, 'i');
}

/**
 * The gaps that survive a look at everything the person has said, merged.
 *
 * Pulled out of the query so it can be tested without a database — the three
 * bugs it fixes were all invisible in SQL and all visible on screen:
 *
 *   - The gap list was filtered with `haystack.includes(requirement)`, a bare
 *     substring test, while every other screen in the app used `waysOfWriting`
 *     and `patternFor`. So "Nodejs" was a gap over a profile saying "Node.js",
 *     and "Microsoft Excel" was a gap over a profile saying "Excel" — the
 *     substring test only works in one direction and that is the other one.
 *   - Demand is counted per spelling, so "Azure" and "Microsoft Azure" arrived
 *     as two rows with the postings split between them. On screen that is one
 *     gap listed twice, each understating itself.
 *   - Nothing read the person's skills section at all; that half is the
 *     haystack the caller builds, not this.
 *
 * Measured on a real account: 303 gaps became 292, with nodejs, reactjs,
 * "software development life cycle" and vscode gone, and Azure and GCP each
 * one row at the right demand.
 */
export function narrowGaps<T extends { requirement: string; demand: number }>(
  rows: readonly T[],
  haystack: string,
): { requirement: string; demand: number }[] {
  const merged = new Map<string, { requirement: string; demand: number }>();
  for (const row of rows) {
    const ways = waysOfWriting(row.requirement);
    if (ways.some((way) => patternFor(way).test(haystack))) continue;
    /*
     * Keyed on the first of a term's known spellings, so every spelling of
     * one thing lands on one key whichever of them the posting used.
     */
    const key = [...ways].sort()[0] ?? row.requirement.toLowerCase();
    const held = merged.get(key);
    if (!held) {
      merged.set(key, { requirement: row.requirement, demand: row.demand });
      continue;
    }
    // The fuller spelling makes the better label: "Google Cloud" over "GCP".
    if (row.requirement.length > held.requirement.length) held.requirement = row.requirement;
    /*
     * The larger of the two, never the sum. Both rows may be counting the same
     * posting, and a gap claiming more postings than exist is a worse error
     * than one claiming too few.
     */
    held.demand = Math.max(held.demand, row.demand);
  }
  return [...merged.values()].sort((a, b) => b.demand - a.demand);
}
