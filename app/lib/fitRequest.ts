/**
 * Reading "make it fit on one page" out of a sentence.
 *
 * This exists because the app asks for it and then could not do it. A failing
 * page rule puts "Ask it to fix this — free" under the resume, and that button
 * prefills the box with `Cut it down to 1 page.` — a sentence the edit path
 * cannot carry out, and was never able to:
 *
 *   - `readInstruction` reads "cut" as MAYBE, never as a removal, so nothing
 *     is licensed. Every project or bullet the model drops to make room is put
 *     straight back by the guard, and the net change is nothing. The person
 *     presses a button the app drew and is told "Nothing was changed — that
 *     instruction came back with no edit in it."
 *   - On the pass where something does stick, it is the bullet TRIMS, because
 *     shortening a sentence is not dropping one. So the resume keeps its
 *     length and loses its best lines.
 *
 * `examples.ts` already knew. Its own comment says fitting to a page is
 * "the app's job, not an instruction", and it deliberately stopped suggesting
 * it — while `ruleCheck.ts` went on prefilling exactly that instruction into
 * exactly that box. Two halves of the app disagreeing, with the person in the
 * middle pressing the button.
 *
 * So the app does it, the way it does a restore and a section move: `fitToPages`
 * already ranks what may go against the posting, already refuses to spend a pin,
 * already measures real pages with the real compiler, and already says what it
 * took. No model call, which is the other thing the button promises — it says
 * "free".
 */

/** How many pages were asked for, and whether the sentence asked anything else. */
export interface FitRequest {
  /** The page count the person named. */
  target: number;
  /** The sentence was nothing but this, so no model call is needed. */
  only: boolean;
}

const NUMBER: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5,
};

/**
 * Asking for a length, in the ways the app itself words it and people do.
 *
 * The app's own prefill — "Cut it down to 1 page." — is the first thing this
 * has to read, because it is the one wording guaranteed to arrive.
 */
const WANTS_LENGTH =
  /\b(?:cut|cutting|trim|trimming|get|getting|keep|keeping|make|making|fit|fitting|shorten|shortening|squeeze|squeezing|reduce|reducing|condense|condensing)\b/i;

/** A page count, written either way. */
const PAGE_COUNT = /\b(one|two|three|four|five|[1-5])\s+pages?\b/i;

/**
 * Words that may be left over and still mean nothing else was asked.
 *
 * Deliberately NOT a name, a section word, or a verb that acts on something:
 * "fit it on one page by dropping the NeuralCore project" asks for two things,
 * and the second is a removal the ordinary path now licenses correctly. Only a
 * sentence that is PURELY about length earns the no-model-call path.
 */
const FILLER =
  /\b(?:please|pls|can|could|would|you|i|we|my|me|it|its|this|that|the|a|an|to|into|onto|on|down|so|and|also|just|now|ok|okay|thanks|thank|resume|cv|page|pages|one|two|three|four|five|[1-5]|still|only|single|max|maximum|under|within|at|most|all|everything|whole|entire|fits?|fitting|long|length|total|is|are|was|were|am|be|been|has|have|had)\b/gi;

/**
 * What a sentence asks to fit into, or null.
 *
 * `only` is what decides whether the app may act alone, and it is strict on
 * purpose: a sentence that also names an entry goes to the ordinary edit path,
 * where the removal reader can license the named part of it.
 */
export function readFit(text: string): FitRequest | null {
  const words = (text ?? '').trim();
  if (!words) return null;

  // A question about length is not a request to change it.
  if (words.trimEnd().endsWith('?')) return null;

  /*
   * A length word has to be there. "the one page rule" and "it is two pages"
   * name a count while asking for nothing, and acting on either would rewrite
   * somebody's resume because they mentioned its length.
   */
  const verb = WANTS_LENGTH.exec(words);
  if (!verb) return null;

  /*
   * The count ASKED for, not the one reported.
   *
   * "Still 2 pages. Make it fit on one page" names two, and the first is the
   * person telling the app what is wrong. Reading that one would have refitted
   * a two-page resume to two pages and reported success having changed
   * nothing — and it is a real opening, because the app's own failure notice
   * says how long the resume currently runs to.
   *
   * So: the first count after the verb that asks for it, falling back to the
   * last in the sentence when the wording puts the verb last.
   */
  const counts = [...words.matchAll(new RegExp(PAGE_COUNT.source, 'gi'))];
  if (!counts.length) return null;
  const chosen = counts.find((c) => (c.index ?? 0) > (verb.index ?? 0)) ?? counts[counts.length - 1];
  const target = NUMBER[chosen[1].toLowerCase()];
  if (!target) return null;

  const rest = words
    .replace(new RegExp(PAGE_COUNT.source, 'gi'), ' ')
    .replace(new RegExp(WANTS_LENGTH.source, 'gi'), ' ')
    .replace(FILLER, ' ')
    .replace(/[^a-z0-9]+/gi, '');

  return { target, only: rest === '' };
}

/** What the change log says the app did. */
export function fitLine(target: number): string {
  return `Fitted to ${target === 1 ? 'one page' : `${target} pages`} — the app chose what to take off, lowest relevance first, and kept everything your rules pin.`;
}
