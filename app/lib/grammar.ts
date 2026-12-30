/**
 * Whether a sentence has a join no English sentence has.
 *
 * The honesty check cuts an unsupported clause out of a rewrite and keeps the
 * rest, and the cut is only an improvement when what is left still reads. Two
 * real tailored bullets did not:
 *
 *   "Enforced strict per-user data isolation and by designing a 17+ table…"
 *   "…plus an independent auditor that and verifies 6 financial invariants…"
 *
 * Both were a clause removed from between two function words, leaving them
 * touching. `withoutSpan` checked the END of what remained for a dangling
 * joiner and never the middle, which is where these were.
 *
 * So this is about function words, not about those two phrases. It names the
 * pairs that cannot be adjacent in a sentence somebody meant:
 *
 *   - a word twice in a row ("the the", "and and")
 *   - a relative word straight into a conjunction ("that and", "which or")
 *   - an article straight into anything that is not a noun phrase
 *     ("a and", "the by", "the that")
 *   - a preposition straight into a conjunction ("by and", "with or")
 *   - two conjunctions ("and or", "but and")
 *   - a conjunction straight into a preposition, UNLESS that preposition was
 *     already used earlier in the sentence — "by caching responses and by
 *     batching writes" is parallel and fine; "isolation and by designing" has
 *     nothing to be parallel with
 *
 * Wrong in one direction only, on purpose. A false alarm costs a rewrite: the
 * caller falls back to the person's own sentence. A miss prints broken English
 * under their name. Punctuation between the two words breaks adjacency, so
 * "the cache, and, by design," is not flagged.
 */

const CONJ = new Set(['and', 'or', 'but', 'nor']);
const REL = new Set(['that', 'which', 'who', 'whom', 'whose']);
const ART = new Set(['a', 'an', 'the']);
const PREP = new Set([
  'by', 'with', 'for', 'to', 'in', 'on', 'at', 'of', 'from', 'into', 'onto', 'via', 'through', 'across',
  'using', 'within', 'without', 'over', 'under', 'between', 'among', 'per',
]);

/** Fixed phrases that look like a broken join and are not. */
const IDIOMS = new Set(['by and large', 'and so on', 'and so forth', 'or so']);

/*
 * Prepositional phrases that stand on their own after "and" with nothing to
 * be parallel to: "safe, organized and on schedule", "reliable and at scale".
 * Found by running this over 454 real profile bullets — that was the one
 * sentence of somebody's own writing it flagged.
 */
const SET_PHRASES = new Set([
  'on time', 'on schedule', 'on budget', 'on track', 'on call', 'on site', 'at scale', 'in production',
  'in person', 'in house', 'in time', 'on demand', 'in real', 'at once',
]);

/*
 * Words a sentence cannot end on, or put a comma straight after.
 *
 * Two more real bullets, both a clause cut from the end or the middle of a
 * list: "…closed an injection gap in the" — a sentence ending on "the" — and
 * "…gates every release on, page fit and posting coverage", where the first
 * item of "on honesty, page fit and posting coverage" was cut and left the
 * preposition holding a comma. The pair test above never saw either: one has
 * no second word, and the other has punctuation between the two.
 */
const DETERMINERS = new Set(['its', 'their', 'his', 'her', 'our', 'your', 'my', 'this', 'these', 'those', 'each', 'every', 'both', 'either', 'neither']);

const bare = (word: string) => word.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');

/**
 * The offending words, e.g. "and by", "ends on the", "on,", or null when the
 * sentence reads.
 */
export function brokenJoin(sentence: string): string | null {
  const raw = (sentence ?? '').split(/\s+/).filter(Boolean);
  const lower = (sentence ?? '').toLowerCase();

  /*
   * Ending on a word that needs something after it.
   *
   * Not a preposition. "…the features the model actually leaned on" is good
   * English — a stranded preposition — and a fixture profile written by hand
   * had exactly that sentence. An article, a conjunction, a relative word or
   * a determiner cannot end a sentence; a preposition can, and the cut that
   * leaves one dangling is already stripped by withoutSpan.
   */
  const last = bare(raw[raw.length - 1] ?? '');
  if (last && (CONJ.has(last) || REL.has(last) || ART.has(last) || DETERMINERS.has(last))) {
    return `ends on "${last}"`;
  }

  for (let i = 0; i < raw.length - 1; i += 1) {
    // A preposition or article straight before a comma: "on, page fit".
    if (/[,;:]$/.test(raw[i])) {
      const w = bare(raw[i]);
      if (PREP.has(w) || ART.has(w) || DETERMINERS.has(w)) return `${w}${raw[i].slice(-1)}`;
    }
    // Punctuation after the first word means they are not really touching.
    if (/[,;:.()\[\]"'!?—–-]$/.test(raw[i])) continue;
    const a = raw[i].toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
    const b = raw[i + 1].toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
    if (!a || !b) continue;
    const pair = `${a} ${b}`;
    if ([...IDIOMS].some((idiom) => idiom.startsWith(pair) && lower.includes(idiom))) continue;

    if (a === b && (CONJ.has(a) || REL.has(a) || ART.has(a) || PREP.has(a))) return pair;
    if (REL.has(a) && CONJ.has(b)) return pair;
    if (ART.has(a) && (CONJ.has(b) || PREP.has(b) || REL.has(b) || ART.has(b))) return pair;
    /*
     * "to and from", "visibility into and control over": two prepositions
     * sharing one object. Allowed when another preposition follows within two
     * words. "Research into and products" has none, and is the broken kind.
     */
    if (PREP.has(a) && CONJ.has(b)) {
      const next = [raw[i + 2], raw[i + 3]].map((w) => (w ?? '').toLowerCase().replace(/[^a-z]/g, ''));
      if (!next.some((w) => PREP.has(w))) return pair;
    }
    if (CONJ.has(a) && CONJ.has(b)) return pair;
    if (CONJ.has(a) && PREP.has(b)) {
      // Parallel when the same preposition already opened a phrase earlier.
      const before = raw.slice(0, i).map((w) => w.toLowerCase().replace(/[^a-z]/g, ''));
      const phrase = `${b} ${(raw[i + 2] ?? '').toLowerCase().replace(/[^a-z]/g, '')}`;
      // The second of two coordinated prepositions: "to and from".
      const coordinated = PREP.has((raw[i - 1] ?? '').toLowerCase().replace(/[^a-z]/g, ''));
      if (!before.includes(b) && !SET_PHRASES.has(phrase) && !coordinated) return pair;
    }
  }
  return null;
}

/** Whether a word is a function word — one of the joiners above. */
export function isFunctionWord(word: string): boolean {
  const w = bare(word);
  return CONJ.has(w) || REL.has(w) || ART.has(w) || PREP.has(w) || DETERMINERS.has(w);
}

/** Whether a word opens a noun phrase: an article or a determiner. */
export function opensNounPhrase(word: string): boolean {
  const w = bare(word);
  return ART.has(w) || DETERMINERS.has(w);
}

/** Whether a word is a preposition. */
export function isPreposition(word: string): boolean {
  return PREP.has(bare(word));
}
