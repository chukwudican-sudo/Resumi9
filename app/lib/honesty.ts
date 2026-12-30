import { NOTHING_ASKED, type Asked } from './asked';
import { brokenJoin, isFunctionWord, isPreposition, opensNounPhrase } from './grammar';
import type { ResolvedBullet } from './provenance';
import { patternFor, waysOfWriting } from './requirementMatch';

/**
 * Whether a rewritten bullet says more than the bullet it came from.
 *
 * The prompt was rewritten three times to stop this and got most of the way:
 * whole invented bullets are gone, ownership verbs survive, numbers stay put.
 * What kept getting through was the tail — a faithful rewrite with a clause
 * added at the end that nobody earned:
 *
 *   "Backend lead on a 3-person team, completing a two-week Agile sprint"
 *     → "…, working both independently and collaboratively"
 *   "Set up an automated CI pipeline (GitHub Actions) on every push"
 *     → "…, using Git-based version control throughout"
 *
 * Both read as reasonable, which is exactly why words could not stop them. This
 * is arithmetic instead: everything the bullet claims is compared with the
 * bullet it names as its source. No model, no judgement, no extra second on the
 * wait — and it runs on instruction edits too, where the model is likelier to
 * drift because it is rewriting a rewrite.
 *
 * It is deliberately narrow. A check that fires on ordinary rewording would
 * undo good tailoring, and a false revert is worse than a missed tail: the
 * person loses a sentence they would have kept. Every rule below needs the
 * claim to be BOTH absent from the evidence AND of a kind that has produced a
 * real invention on a real resume.
 */

export interface Flag {
  /** The bullet as the model wrote it. */
  text: string;
  /** What to put back instead, empty when there is nothing to fall back to. */
  revertTo: string;
  /** One clause, for the change log. "claims code reviews" */
  reason: string;
  /**
   * The exact span that is unsupported, when the check could name one.
   *
   * A whole-bullet revert throws away the tailoring along with the problem.
   * Measured across eight profiles and sixteen postings: the model rewrote
   * 29% of printed bullets and 7% survived — the checks took back twenty-two
   * points, and most of what they took back was evidenced. Where the fault is
   * one clause, cutting the clause keeps the rest of the rewrite.
   *
   * Absent means the fault is the whole sentence, and `revertTo` is the only
   * answer.
   */
  cut?: string;
  /** Reverted because the rewrite did not read as a sentence, not for a claim. */
  grammar?: boolean;
}

/**
 * One bullet with an unsupported clause removed, or null if that reads badly.
 *
 * Excising a span is only an improvement when what remains is a sentence.
 * "Built three detection algorithms in Java and" is worse than putting the
 * person's own line back, so every way that can happen is a reason to decline
 * here and let the caller fall back.
 */
export function withoutSpan(text: string, span: string): string | null {
  const at = text.indexOf(span);
  if (at < 0) return null;

  let out = `${text.slice(0, at)}${text.slice(at + span.length)}`
    // Join what the removal left either side of it.
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/([,;:])\s*([,.;:])/g, '$2')
    .replace(/\(\s*\)/g, '')
    .trim();

  // A trailing joiner or preposition is the commonest wreckage.
  out = out.replace(/[\s,;:]*\b(and|or|but|with|by|for|to|in|on|at|of|from|using|while|through|via|that|which)\b[\s,;:]*$/i, '');
  out = out.replace(/[\s,;:]+$/, '');

  if (!out) return null;

  /*
   * A span that ENDS on a preposition takes its object with it.
   *
   * Seen on a real run: "Cached station reads to cut page load to one query
   * instead of forty" lost "cut page load to" and became "Cached station
   * reads to one query instead of forty" — grammatical nonsense, printed on
   * somebody's resume. The verb the rest of the sentence hung on went with
   * the span, and nothing downstream could tell.
   *
   * Starting on a preposition is fine and common: "via REST API" and "in
   * React" are clean removals. It is the dangling end that breaks the join.
   */
  if (/\b(to|for|with|in|on|at|of|from|into|across|by|than|as)\s*$/i.test(span.trim())) return null;

  /*
   * And a cut that leaves a trailing clause with nothing in it.
   *
   * "…, strengthening writing and editing skills" lost "writing and editing"
   * and became "…, strengthening skills" — grammatical, and empty. The
   * person's own sentence is better than a hollowed-out version of the
   * rewrite, so this is one of the cases the fallback is for.
   */
  const tail = out.split(/[,;]/).pop()?.trim() ?? '';
  if (tail && tail !== out && tail.split(/\s+/).filter(Boolean).length < 3) return null;

  /*
   * And a cut that takes the opening verb's object away from it.
   *
   * "Coordinated audience messaging across two seasonal campaigns" lost
   * "audience messaging" and became "Coordinated across two seasonal
   * campaigns" — the verb left holding a preposition. Narrow on purpose: it
   * only refuses when the span sat directly after the first word and a
   * preposition closes over the gap, which is the one shape that strands a
   * leading verb. A span deeper in the sentence, or one followed by an
   * article, is the ordinary clean removal.
   */
  const head = text.trimStart().split(/\s+/)[0] ?? '';
  const startsRightAfterTheVerb = text.trimStart().slice(head.length).trimStart().startsWith(span.trim());
  const closesWithPreposition = /^(to|for|with|in|on|at|of|from|into|across|by|than|as)\b/i.test(
    text.slice(text.indexOf(span) + span.length).trim(),
  );
  if (startsRightAfterTheVerb && closesWithPreposition) return null;
  /*
   * And a cut that leaves two function words touching in the MIDDLE.
   *
   * Everything above looks at the end of what is left, and these were not at
   * the end. Two real tailored bullets: "…data isolation and by designing…"
   * and "…an independent auditor that and verifies…" — a clause taken out
   * from between two joiners, leaving them side by side. Run over every
   * rewritten bullet printed in sixty days, 20 of 1,026 had a join like this,
   * and every one was broken; over 454 bullets people wrote themselves, none
   * was flagged. Declining here sends the caller to the person's own line.
   */
  if (brokenJoin(out)) return null;

  /*
   * And a cut that takes the noun out of a noun phrase.
   *
   * "…by designing and implementing a single-pass in the document-generation
   * pipeline" — the span was the noun ("input-escaping function…") and what is
   * left is an article, its adjective, and a preposition with nothing between
   * them. No two function words touch, so brokenJoin cannot see it; only the
   * cut knows a noun was taken out from between them.
   *
   * So: an article or determiner within the last three words before the cut,
   * only content words between it and the cut, the span itself opening on a
   * content word, and a preposition or the end straight after. Taking out a
   * whole prepositional phrase — "a dashboard [with live alerts] for ops" —
   * starts on a preposition and is left alone. A false alarm here costs a
   * rewrite and puts their own sentence back; a miss prints the fragment.
   */
  {
    const before = text.slice(0, at).trim().split(/\s+/).filter(Boolean);
    const after = text.slice(at + span.length).trim();
    const firstAfter = after.split(/\s+/)[0] ?? '';
    const spanOpensOnContent = !isFunctionWord(span.trim().split(/\s+/)[0] ?? '');
    const closes = after === '' || /^[,;:.]/.test(after) || isPreposition(firstAfter);
    if (spanOpensOnContent && closes) {
      for (let back = 1; back <= 3 && back <= before.length; back += 1) {
        const word = before[before.length - back];
        if (/[,;:.()]$/.test(word)) break;
        if (opensNounPhrase(word)) return null;
        if (isFunctionWord(word)) break;
      }
    }
  }
  // Nothing left worth printing, or so little that the bullet lost its point.
  if (out.length < 25 || out.length < text.length * 0.45) return null;
  // A sentence starts with a word, not a conjunction or a stray mark.
  if (/^[\s,;:.)\]]/.test(out)) return null;
  if (/^\b(and|or|but|with|by|for|to|in|on|at|of|from)\b/i.test(out)) return null;
  // Brackets and quotes have to balance, or the removal cut one of a pair.
  for (const [open, close] of [['(', ')'], ['[', ']']] as const) {
    if ((out.split(open).length - 1) !== (out.split(close).length - 1)) return null;
  }
  if ((out.split('"').length - 1) % 2 !== 0) return null;

  return `${out.charAt(0).toUpperCase()}${out.slice(1)}`;
}

/**
 * Words that describe how somebody worked rather than what they did.
 *
 * Each one appeared in a reviewed resume, in a bullet whose source said nothing
 * of the kind. They are only ever flagged when the source does not use them, so
 * a person who really did write "cross-functional" keeps it.
 */
const STOCK = [
  'stakeholder', 'stakeholders',
  'cross-functional', 'cross functionally', 'cross-functionally',
  'interdisciplinary',
  'fast-paced', 'fast paced',
  'self-motivated', 'self-motivation',
  'interpersonal',
  'enterprise-scale', 'large-scale', 'high-volume', 'mission-critical',
  'collaboratively', 'independently and collaboratively',
  'code review', 'code reviews',
  'status meeting', 'status meetings',
  'stand-up', 'standups', 'stand-ups',
  'code coverage',
  'sdlc', 'software development lifecycle',
  'secure coding',
  'quantitative analysis',
  'best practices',
  /*
   * The soft competencies a posting lists and a rewrite quietly adopts.
   *
   * These are the ones that reached a finished resume. "Maintained a 95% client
   * retention rate by delivering consistent service, clear communication, and
   * timely follow-ups" came back with "timely follow-ups" swapped for "strong
   * user orientation" — a phrase from the posting's own Skills & Competencies
   * list, describing a quality nobody had claimed.
   *
   * They need their own line because the posting reader deliberately keeps
   * concrete named skills and drops competencies like these, so `requirements`
   * never carries them and nothing else was looking.
   */
  // "Employs iterative development techniques" is a line in one posting's
  // responsibilities. It came back as "employing an iterative Agile development
  // process" and as "following an iterative development approach", on bullets
  // whose sources describe a two-week sprint and a personal project — neither
  // of which says anything about how the work was iterated.
  'iterative', 'iteratively',
  'user orientation', 'customer focus', 'customer-focused',
  'attention to detail', 'detail-oriented',
  'problem solving', 'problem-solving',
  'team player', 'team-oriented',
  'communication skills', 'written and verbal',
  'self-starter', 'proactive',
  'results-driven', 'results-oriented',
];

/** A number as it would be claimed: 15%, 8,187, 30–45 seconds, $2M. */
const NUMBER = /\$?\d[\d,.]*\s*(%|k\b|m\b|x\b)?/gi;

/**
 * Whether a bullet says a thing — as a reader would judge it, not a matcher.
 *
 * A single-word term is a straight lookup. A multi-word one is not: a real
 * false positive came from asking whether "Worked across mobile, backend, and
 * web development" contains the phrase "back-end development". It does not,
 * adjacently — but it plainly says it, and the rewrite that put the two words
 * together was the tailoring working. So a multi-word requirement counts as
 * said when each of its significant words is there, wherever they sit.
 *
 * Short connecting words are dropped before that test, or "design of systems"
 * would hang on the word "of".
 */
const FILLER = new Set(['and', 'or', 'of', 'the', 'a', 'an', 'in', 'on', 'for', 'with', 'to']);

/**
 * How far apart the words of a phrase may sit and still be that phrase.
 *
 * "mobile, backend, and web development" says back-end development: the words
 * are three apart, in one list. "backend lead on a 3-person team, employing an
 * iterative Agile development process" does not: the same two words are ten
 * apart, doing unrelated jobs. Without a limit the second reads as a claim, and
 * a good rewrite gets reverted — which it was, on a live run.
 */
const NEARBY = 30;

const nearEachOther = (haystack: string, words: string[]): boolean => {
  const found = words.map((word) => {
    const scan = new RegExp(patternFor(word).source, 'gi');
    const at: number[] = [];
    for (let m = scan.exec(haystack); m; m = scan.exec(haystack)) at.push(m.index);
    return at;
  });
  if (found.some((at) => !at.length)) return false;
  return found[0].some((anchor) =>
    found.slice(1).every((at) => at.some((i) => Math.abs(i - anchor) <= NEARBY)),
  );
};

const said = (haystack: string, term: string, scattered = false): boolean =>
  waysOfWriting(term).some((way) => {
    if (patternFor(way).test(haystack)) return true;
    if (!scattered) return false;
    // Split on spaces only. A hyphen is not a word boundary here — "back-end"
    // is one word written two ways, and splitting it yields "back", which
    // matches nothing on its own and never will.
    const words = way.split(/\s+/).filter((w) => w && !FILLER.has(w));
    return words.length > 1 && nearEachOther(haystack, words);
  });

/**
 * Words too common to tell us anything about where a sentence came from.
 *
 * Wider than FILLER, which exists for matching a phrase. This one decides
 * whether a bullet is ABOUT what somebody told us, and for that the verbs and
 * connectives a resume uses everywhere have to be set aside, or every sentence
 * looks like every other.
 */
const COMMON = new Set([
  ...['and','or','of','the','a','an','in','on','for','with','to','by','at','as','from','into','that','this','it','its','their','our','my','is','are','was','were','be','been','using','used','use','via','per','across','through','over','under','not','no','but','so','than','then','when','while','after','before','out','up','down','off','about','every','all','each','more','most','new','own'],
  ...['built','build','building','made','make','created','create','developed','develop','designed','design','added','add','wrote','write','set','ran','run','worked','work','helped','help','led','lead','shipped','ship','delivered','deliver','implemented','implement','improved','improve','reduced','cut','increased','raised'],
  // The same register, and all three cost a good rewrite. "Grew client
  // portfolios" rewritten as "growing portfolios" reads as a new word because
  // grew and grow are not each other to any stemmer this file is going to
  // have; "supported" is what everybody writes for everything.
  ...['grew','grow','growing','grown','support','supports','supported','supporting'],
  /*
   * Ways of saying "did it", which are a wording choice and not a claim.
   *
   * Found on a real run: a fact reading "Did user research and wireframing in
   * Figma" came back as "Conducted user research and built wireframes", and
   * the pair "conducted research" was flagged — the posting says "conduct
   * user research" and the source says "did". Same claim, different verb,
   * which is the one rewrite the rules name as allowed.
   *
   * Only pure do-synonyms. managed, owned, oversaw, led, coordinated and
   * drove are NOT here and must not be: those claim a position, and a source
   * saying "worked on" rewritten as "managed" is an escalation this check is
   * one of the few things that can catch.
   */
  ...['do','did','does','doing','done','conduct','conducts','conducted','conducting','perform','performs','performed','performing','carry','carried','carrying','complete','completes','completed','completing','execute','executed','executing','undertake','undertook','undertaken','handle','handles','handled','handling'],
  ...['project','projects','feature','features','app','application','system','systems','team','teams','code','data','user','users','time','work'],
]);

/**
 * Everything a person has written about themselves, as one string.
 *
 * The denominator for the echo check, which asks whether a word came from the
 * posting or from them. Their skills count, their other entries count, and so
 * do the facts they have answered — a word they have used anywhere is theirs.
 */
export function wholeRecord(
  structure: {
    experience?: unknown;
    projects?: unknown;
    education?: unknown;
    skills?: unknown;
    summary?: unknown;
  },
  alsoSaid: readonly string[] = [],
): string {
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return [
    ...list(structure.skills).map((g) => `${text((g as any)?.category)} ${text((g as any)?.items)}`),
    ...list(structure.experience).map((e) =>
      [text((e as any)?.title), text((e as any)?.org), ...list((e as any)?.bullets)].join(' '),
    ),
    ...list(structure.projects).map((p) =>
      [text((p as any)?.name), text((p as any)?.tech), ...list((p as any)?.bullets)].join(' '),
    ),
    ...list(structure.education).map((e) =>
      [text((e as any)?.degree), text((e as any)?.school), ...list((e as any)?.bullets)].join(' '),
    ),
    text(structure.summary),
    ...alsoSaid,
  ]
    .filter((part) => part.trim())
    .join(' \n ');
}

/**
 * A word reduced to its root, crudely.
 *
 * Only enough to see that "validating" and "validate" are the same word.
 * Without it a bullet written from somebody's own sentence reads as two
 * thirds theirs instead of five sixths, and the test below fails them for
 * having conjugated a verb differently.
 */
export const stem = (word: string): string =>
  word
    /*
     * The adverb and the adjective are one word.
     *
     * "systematically" against a profile reading "systematic root-cause
     * debugging" was reverted as an unsupported claim — a whole rewritten
     * sentence thrown away over a suffix. Done before the others because
     * -ally has to come off in one step: stripping the -ly first leaves
     * "systematical", which stems no further.
     */
    .replace(/(?<=.{4})ically$/, 'ic')
    .replace(/(?<=.{4})ally$/, 'al')
    .replace(/(?<=.{4})ly$/, '')
    /*
     * The verb and the noun for the same act, likewise. "Investigated and"
     * was flagged against a source reading "documenting the investigation",
     * which is the person describing the same work in the other part of
     * speech — the one rewrite the rules explicitly allow.
     */
    .replace(/(?<=.{4})ations?$/, 'ate')
    .replace(/(?<=.{4})ions?$/, 'e')
    .replace(/(?<=.{4})ing$/, '')
    .replace(/(?<=.{4})ed$/, '')
    // "strategies" and "strategy" are one word, and dropping the s alone
    // leaves "strategie" against "strategy" — which read as an invention on a
    // bullet rewritten from the person's own sentence about strategy.
    .replace(/(?<=.{3})ies$/, 'y')
    // The plural BEFORE the trailing e, or the two spellings of one word come
    // apart: "wireframes" loses its s to become "wireframe" and stops there,
    // while "wireframing" loses its ing and becomes "wirefram". Read as two
    // words, a bullet rewritten from the person's own "wireframing" was
    // flagged for taking "wireframes" from the posting.
    .replace(/(?<=.{3})s$/, '')
    .replace(/(?<=.{4})e$/, '');

/** The words in a sentence that actually say what it is about, stemmed. */
const contentWords = (text: string): string[] => {
  const seen = new Set<string>();
  for (const raw of (text ?? '').toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g) ?? []) {
    const word = raw.replace(/^[.-]+|[.-]+$/g, '');
    if (word.length < 3 || COMMON.has(word)) continue;
    seen.add(stem(word));
  }
  return [...seen];
};

/**
 * Whether a bullet is saying back what the person themselves just told us.
 *
 * The case this exists for, from a real run: the app asked what the Resumi
 * project should say, the person answered "schema-constrained output,
 * hallucination guards, mock-mode test harness", the model wrote two bullets
 * from exactly that — and the check deleted both, because the entry had been
 * dropped earlier so neither bullet had a source bullet behind it. The entry
 * saved as a heading with nothing under it, and the facts the app had just
 * ASKED FOR were the ones it threw away.
 *
 * `evidence` widening does not cover this: the unsourced test deliberately
 * reads the source bullets alone, so that an instruction in the room cannot
 * launder a bullet that came from nowhere. That rule is right and stays. This
 * is narrower — not "an instruction exists" but "this sentence is made of the
 * words they typed". Most of what it is about has to appear in their own text,
 * which an invented bullet written alongside an unrelated instruction cannot
 * manage.
 *
 * Three quarters, and that number is a judgement rather than a finding. Two
 * thirds would admit one more real bullet from the run above and would also
 * let an invention ride in on a long instruction. Set strict, because the
 * cost of refusing a good bullet is now small: an entry emptied by this check
 * is taken off rather than printed as a heading over nothing, so a refused
 * bullet no longer takes somebody's project off the page with it.
 */
export function toldByThePerson(text: string, words: string): boolean {
  if (!words.trim()) return false;
  const inBullet = contentWords(text);
  if (inBullet.length < 3) return false;
  const theirs = new Set(contentWords(words));
  const matched = inBullet.filter((w) => theirs.has(w)).length;
  return matched / inBullet.length >= 0.75;
}

/**
 * The posting's own words, in a rewrite, where the source has nothing.
 *
 * The invention this catches is not a lie about a tool — the requirement check
 * above has that one — it is a true sentence with a clause welded on:
 *
 *     redesigning an offline-sync retry scheduler TO FLAG ANOMALIES and fire
 *     against the next real retry time, UNDER TIGHT LATENCY CONSTRAINTS
 *
 * The scheduler retries failed syncs. It does not flag anomalies, there is no
 * latency constraint anywhere in the person's notes, and both phrases are
 * sitting in the posting. An interviewer reads "flag anomalies" and asks about
 * it, which is the whole cost.
 *
 * **Two words, not one.** Measured over 139 real bullets from one apply run:
 * one unsourced word that also appears in the posting fires on 20% of bullets;
 * demanding two fires on 10% and catches exactly the same inventions, so the
 * second word is free precision. A single word is how a legitimate rewrite
 * reaches for the employer's vocabulary for a fact the person does have.
 *
 * **A phrase counts for both of them.** Two content words running together in
 * the bullet and in the posting and in neither case in the source is the
 * strongest signal available and the cheapest to read: on the same 139 it
 * fired nine times, eight of them phrases from the bug report's own table.
 *
 * **What it cannot see**, said plainly because the gap matters: a claim built
 * from words the source already contains. "integration checks before merge"
 * on a bullet whose source says "payment integration", "to prepare data for
 * the models" where the source says "AI/LLM model". Nothing lexical reaches
 * those — of eleven inventions in the report, this reads six.
 */
const lifted = (text: string, evidence: string, posting: string, record = ''): string | null => {
  if (!posting.trim()) return null;

  /**
   * Content words in order, one per word written, separators closed up.
   *
   * "back-end" and "backend" are one word, and so are "front-end",
   * "offline-sync" and "Node.js" — the same point patternFor makes about
   * requirements. Read without this, a rewrite of "mobile, backend, and web
   * development" was flagged for taking "back-end development" from the
   * posting, which is a hyphen, not a claim.
   */
  const inOrder = (from: string): string[] =>
    ((from ?? '').toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g) ?? [])
      .map((w) => w.replace(/^[.-]+|[.-]+$/g, ''))
      .filter((w) => w.length >= 3 && !COMMON.has(w))
      .map((w) => stem(w).replace(/[.-]/g, ''));

  /**
   * The same, plus the halves of anything compound — for membership only.
   *
   * Closing the separators alone goes wrong in the other direction: the
   * posting writes "low-latency" and the bullet writes "latency constraints",
   * and one squashed word does not contain the other. A compound says both of
   * its parts, so for "is this word in the source" and "is this word in the
   * posting" both parts count. Never used for the pairs, where one word per
   * word written is what makes two of them adjacent.
   */
  const wordSet = (from: string): Set<string> => {
    const out = new Set<string>();
    for (const raw of (from ?? '').toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g) ?? []) {
      const word = raw.replace(/^[.-]+|[.-]+$/g, '');
      for (const part of [word, ...word.split(/[.-]/)]) {
        if (part.length >= 3 && !COMMON.has(part)) out.add(stem(part).replace(/[.-]/g, ''));
      }
    }
    return out;
  };

  /** Pairs of content words that sit next to each other once the filler goes. */
  const pairs = (from: string): Set<string> => {
    const words = inOrder(from);
    const out = new Set<string>();
    for (let i = 0; i + 2 <= words.length; i += 1) out.add(`${words[i]} ${words[i + 1]}`);
    return out;
  };

  /**
   * The same words, each with where it sits, so what gets SAID is what the
   * bullet says.
   *
   * Reported off the stems, the message read: takes "requir" and "multipl"
   * from the posting. The stems are how the comparison is made and are not
   * words — somebody reading a warning about their own sentence should see
   * their own sentence, so the phrase is sliced back out of the original.
   */
  const placed = (from: string): { stem: string; at: number; end: number }[] => {
    const out: { stem: string; at: number; end: number }[] = [];
    for (const found of from.toLowerCase().matchAll(/[a-z0-9][a-z0-9+#.-]*/g)) {
      const raw = found[0];
      const trimmed = raw.replace(/^[.-]+|[.-]+$/g, '');
      if (trimmed.length < 3 || COMMON.has(trimmed)) continue;
      const at = (found.index ?? 0) + raw.indexOf(trimmed);
      out.push({ stem: stem(trimmed).replace(/[.-]/g, ''), at, end: at + trimmed.length });
    }
    return out;
  };
  const written = placed(text);
  /** One word or a run of two, as the bullet punctuated it. */
  const asWritten = (from: number, to = from) => text.slice(written[from].at, written[to].end);

  /*
   * Their WHOLE record answers this one, not the single bullet's sources.
   *
   * The narrower checks above ask "does this bullet's evidence support this
   * claim", which is right: leading a team at Aegon does not license the
   * sentence about Droady. This check asks something else — did the model
   * reach into the POSTING for a word the person never uses — and for that
   * the denominator has to be everything the person has written. A word that
   * appears anywhere in their own record was not lifted from anywhere.
   *
   * Measured on fifty-five real reverts from fourteen tailors, the per-bullet
   * reading took off: "git", which is on their Kudi Kitchen bullet and in
   * their skills; "in Java", which is FraudWatch's own tech line; "in
   * Python/FastAPI", which is Rate Limit Lab's; "communication", which is in
   * their Aegon bullet; and an entire FraudWatch sentence, word for word out
   * of their profile. Each one reverted a tailored bullet back to generic
   * wording and told them their profile does not say a thing their profile
   * says.
   */
  const inSource = wordSet([evidence, record].filter((part) => part.trim()).join(' \n '));

  /*
   * A pair counts when the posting has it and the SOURCE is missing a word of
   * it — not when the source merely lacks the pair.
   *
   * The difference is a good rewrite. "Worked across mobile, backend, and web
   * development" rewritten as "front-end (mobile, web) and back-end
   * development" makes the pair "mobile web", which the source does not
   * contain as a pair and does contain as two words. Reordering a sourced fact
   * is the thing tailoring is FOR, and the pair test alone called it an
   * invention — the same mistake, in the same place, that cost a good rewrite
   * when requirements were matched whole.
   */
  const theirs = pairs(posting);
  for (let i = 0; i + 1 < written.length; i += 1) {
    const [first, second] = [written[i].stem, written[i + 1].stem];
    if (!theirs.has(`${first} ${second}`)) continue;
    if (!inSource.has(first) || !inSource.has(second)) return asWritten(i, i + 1);
  }

  /*
   * Two separate words, which is the other half and catches what the pairs
   * cannot: the posting says "flag performance anomalies" and the bullet says
   * "to flag anomalies", so no pair is shared and both words are new.
   */
  const inPosting = wordSet(posting);
  /*
   * One word per word written on the bullet's side, deliberately.
   *
   * Counting a compound's halves too lets one hyphen supply both of the two
   * words this rule asks for: "front-end (mobile, web)" rewritten from
   * "mobile, backend, and web" was flagged for taking "frontend" AND "front",
   * which is one word twice.
   */
  const added: string[] = [];
  const counted = new Set<string>();
  for (let i = 0; i < written.length; i += 1) {
    const { stem: word } = written[i];
    if (counted.has(word) || inSource.has(word) || !inPosting.has(word)) continue;
    counted.add(word);
    added.push(asWritten(i));
  }
  return added.length >= 2 ? added.slice(0, 2).join('" and "') : null;
};

/**
 * Checks one pass of tailoring, and says what to put back.
 *
 * `requirements` are the posting's own extracted terms. A requirement appearing
 * in a rewrite but nowhere in its source is the single most common invention —
 * it is the posting's vocabulary being used as evidence, which is the one thing
 * the rules say it is not.
 */
export function checkBullets(
  bullets: ResolvedBullet[],
  requirements: string[] = [],
  asked: Asked = NOTHING_ASKED,
  /**
   * What the bullets are being compared against, in the person's terms.
   *
   * A tailor compares against the profile; an edit compares against the version
   * on screen. Telling somebody their own unchanged sentence is "not in your
   * profile" — which is what 26 warnings said on one edit — is both wrong and
   * insulting.
   */
  sourceLabel = 'your profile',
  /**
   * The posting's whole text, for the echo check below.
   *
   * Not the extracted requirement list, which is where this check started and
   * is why these got through: the list holds normalised tool names, and
   * "flag anomalies", "latency constraints" and "defect tracking" are none of
   * those. Empty string behaves exactly as before.
   */
  posting = '',
  /**
   * Everything the person has written, for the echo check alone.
   *
   * See `lifted`: "did the model take this from the posting" is a question
   * about their vocabulary, not about one bullet's sources, and asking it per
   * bullet reverted their own sentences off their own resume.
   */
  record = '',
  /**
   * The person's own profile and answered facts — NOT this resume.
   *
   * An edit compares against the version on screen, which is right for a
   * rewrite and wrong for an entry that was not on it. "Replace project A with
   * project B" and "give B two bullets from my profile" both write bullets
   * whose source is the person's profile, and the index an edit is built from
   * holds only the page — so every one of them resolved to nothing, read as
   * invented, and was deleted. One real log, end to end:
   *
   *     You asked: "Give the Resumi project 2 bullets from my profile: …"
   *     Removed 2 bullets that were not based on anything in the previous version.
   *     Resumi had nothing left under it afterwards, so it was taken off.
   *
   * They asked for bullets from their profile and were told their profile is
   * not a source. It is the most authoritative source there is.
   *
   * Deliberately NOT the resume on screen, which `record` already carries for
   * the echo check: that would let a bullet launder a fact in from another
   * entry, which is what the `moved` test below exists to catch.
   */
  ownRecord = '',
): Flag[] {
  const flags: Flag[] = [];

  for (const bullet of bullets) {
    if (!bullet.changed) continue;

    const source = bullet.evidence.join(' \n ');
    /*
     * The person's own instruction is evidence, because they are the source for
     * their own history.
     *
     * "Add that I used C# at Droady" came back reverted: C# is a requirement
     * this posting names and the source bullet does not contain it, so the
     * check read it as the model reaching for the posting's vocabulary. It
     * could not tell that from somebody stating a fact about their own work.
     * Their words now sit beside the bullet's own, and only for the edit that
     * carries them — a tailor has no instruction and behaves exactly as before.
     */
    /*
     * The entry's own lines count too. See ResolvedBullet.context: a bullet on
     * a project whose tech line says Python is reporting Python, not claiming
     * it, and "in Python" was being reverted off exactly that project.
     */
    /*
     * Their profile counts here too, for the same reason their instruction
     * does: it is their own account of their own work.
     *
     * Without it the unsourced test passes and the NUMBER test fires instead
     * — "claims 117, which is not in the previous version" about a figure
     * sitting in their profile. Half a fix is no fix: the bullet is still
     * reverted and the entry is still emptied.
     *
     * **What this costs, named.** `ownRecord` is the whole profile, not the
     * profile entry this bullet sits on, so a figure belonging to one job can
     * support a bullet on another. The id-based `moved` test below still
     * catches a fact carried across by reference; a paraphrase it will not.
     * Narrowing it needs the entry id mapped back to a profile entry, which
     * `checkBullets` cannot see from here.
     */
    const evidence = [source, bullet.context, asked.words, ownRecord]
      .filter((part) => part?.trim())
      .join(' \n ');
    const fallback = bullet.evidence[0] ?? '';

    /*
     * A sentence that names no source at all. Whole invented bullets — "code
     * reviews and status meetings", "worked cross-functionally with
     * stakeholders" — arrived exactly this way.
     *
     * Tested against the SOURCE rather than the widened evidence, deliberately:
     * an instruction in the room must not turn a bullet that came from nowhere
     * into one that merely claims too much, which would change both what
     * happens to it and what the person is told.
     */
    if (bullet.unsourced || !source.trim()) {
      // Unless they told us, or their own profile already says it. See
      // toldByThePerson: the app asked for these facts, and deleting the
      // answer to its own question is how an entry ended up on somebody's
      // resume as a heading with nothing under it.
      if (!toldByThePerson(bullet.text, asked.words) && !toldByThePerson(bullet.text, ownRecord)) {
        flags.push({ text: bullet.text, revertTo: '', reason: `is not based on anything in ${sourceLabel}` });
        continue;
      }
    }

    /*
     * A rewrite that does not read as a sentence goes back to their own line.
     *
     * Not every broken join is the honesty check's doing — "Built a that kills
     * services" and "Built an in CI" arrived from the model already missing the
     * noun. Whatever produced it, a sentence with "the and" or "to and" in it
     * is not printed under somebody's name. Only rewrites: their own sentence
     * is the floor and is never second-guessed, which is also why this checks
     * the fallback is not broken itself before choosing it.
     */
    const broken = brokenJoin(bullet.text);
    if (broken && bullet.text !== fallback && fallback && !brokenJoin(fallback)) {
      flags.push({ text: bullet.text, revertTo: fallback, reason: `did not read as a sentence ("${broken}")`, grammar: true });
      continue;
    }

    // A fact carried in from another entry. The project folded into the job of
    // the same name, which then showed the same work twice.
    if (bullet.moved) {
      flags.push({ text: bullet.text, revertTo: fallback, reason: 'moves work from another entry into this one' });
      continue;
    }

    /*
     * Requirements are matched scattered, stock phrases are not.
     *
     * An employer's phrase legitimately spreads across a sentence: a bullet
     * saying "mobile, backend, and web development" does say "back-end
     * development", and reverting that rewrite cost a good edit once. A stock
     * phrase is the opposite — it is only ever an invention written whole.
     * Matched loosely, "code review" fires on "Reviewed the code for a teammate
     * and shipped the review notes", which is somebody's real work being taken
     * off their resume.
     */
    const claimed = requirements.find(
      (term) => term.trim() && said(bullet.text, term, true) && !said(evidence, term, true),
    );
    if (claimed) {
      flags.push({ text: bullet.text, revertTo: fallback, reason: `claims "${claimed}", which this bullet does not say` });
      continue;
    }

    const stock = STOCK.find((term) => said(bullet.text, term) && !said(evidence, term));
    if (stock) {
      flags.push({ text: bullet.text, revertTo: fallback, reason: `adds "${stock}", which this bullet does not say` });
      continue;
    }

    /*
     * The posting's words where the source has nothing. See `lifted`.
     *
     * Last of the wording checks on purpose: it is the broadest, so anything
     * the narrower ones can name gets named by them instead — "claims
     * \"python\"" tells somebody more than "reaches for \"python testing\"".
     */
    const echoed = lifted(bullet.text, evidence, posting, record);
    if (echoed) {
      flags.push({
        text: bullet.text,
        revertTo: fallback,
        // `lifted` slices its span out of the bullet, so it is already
        // verbatim and can be cut rather than reverted around.
        cut: echoed,
        reason: `takes "${echoed}" from the posting, which ${sourceLabel === 'your profile' ? 'your profile' : sourceLabel} does not say`,
      });
      continue;
    }

    // A number nobody wrote down. The rules already forbid it and no reviewed
    // resume broke that, but a fabricated metric is the one invention a reader
    // cannot possibly check, so it is worth the line.
    const invented = (bullet.text.match(NUMBER) ?? [])
      .map((n) => n.trim())
      .find((n) => /\d/.test(n) && !evidence.includes(n.replace(/\s+/g, ' ')));
    if (invented) {
      flags.push({ text: bullet.text, revertTo: fallback, reason: `claims "${invented}", which is not in ${sourceLabel}` });
    }
  }

  return flags;
}

/**
 * The tailored resume with every flagged bullet put back, and a line each.
 *
 * Reverting rather than removing wherever there is something to revert to: the
 * person wrote that sentence, and it is better on their resume than a gap. A
 * bullet with no source is dropped, because there is nothing to fall back to
 * and leaving it would leave the invention.
 */
export function applyFlags<T extends { experience?: any[]; projects?: any[]; education?: any[] }>(
  structure: T,
  flags: Flag[],
  sourceLabel = 'your profile',
): { structure: T; log: string[]; warnings: string[]; cut: number; reverted: number } {
  if (!flags.length) return { structure, log: [], warnings: [], cut: 0, reverted: 0 };

  const byText = new Map(flags.map((f) => [f.text, f]));
  const fixed: any = { ...structure };

  /*
   * Emptied entries are taken off, never left as a heading.
   *
   * A real run: the Resumi project was restored on request, the model wrote
   * two bullets for it, this check deleted both, and the resume saved with
   * "Resumi" printed over nothing. A heading with no lines under it is worse
   * than the entry being absent — it reads as a mistake to anybody holding the
   * page, and it is one.
   *
   * Every entry left with nothing goes, however it got that way — but only the
   * ones THIS pass emptied are named in the log, because those are the ones
   * the person is owed an explanation for.
   */
  const emptied: string[] = [];
  /*
   * Left with one line, which is thinner than the person's own rule allows.
   *
   * Said rather than acted on, and that is a deliberate difference from the
   * emptied case above. An entry with nothing under it is a printing mistake
   * and can only be taken off; an entry with one real line is a real entry,
   * and deleting somebody's job because the OTHER bullet was an invention
   * would make this check cost more than what it caught. So the resume keeps
   * it and the person is told, which is also what they can act on — the line
   * that went is named two warnings up.
   */
  const thinned: string[] = [];
  /** Bullets a clause was cut from, as opposed to replaced wholesale. */
  const trimmedAway: string[] = [];

  for (const kind of ['experience', 'projects', 'education'] as const) {
    if (!Array.isArray(fixed[kind])) continue;
    fixed[kind] = fixed[kind]
      .map((entry: any) => {
        const before = (entry.bullets ?? []).length;
        const bullets = (entry.bullets ?? [])
          .map((text: string) => {
            const flag = byText.get(text);
            if (!flag) return text;
            /*
             * The clause, where the clause is the fault.
             *
             * Reverting the whole sentence undoes the tailoring along with
             * the problem, and most of what it undid was evidenced: across
             * eight profiles the model rewrote 29% of bullets and 7%
             * survived. Where the check could name the span, cutting the
             * span keeps the rest — and `withoutSpan` declines whenever what
             * is left does not read as a sentence, so the fallback is the
             * person's own line exactly as before.
             */
            if (flag.cut) {
              const trimmed = withoutSpan(text, flag.cut);
              if (trimmed) {
                trimmedAway.push(flag.text);
                return trimmed;
              }
            }
            return flag.revertTo;
          })
          .filter((text: string) => text.trim());
        const named = entry.org || entry.name || entry.school || entry.title || 'an entry';
        if (before > 0 && bullets.length === 0) emptied.push(named);
        // Education is left out: a degree is one line about a school and is
        // not thin for having one.
        if (bullets.length === 1 && before > 1 && kind !== 'education') thinned.push(named);
        return { ...entry, bullets };
      })
      .filter((entry: any) => (entry.bullets ?? []).length > 0);
  }

  /*
   * Counted apart, because they are not the same event.
   *
   * A clause cut keeps the rewrite and takes out the part nothing supports.
   * A whole-bullet revert throws the rewrite away. Reporting them as one
   * number is how "we reverted three bullets" came to describe both a resume
   * that lost three tailored sentences and one that lost three adverbs.
   */
  const cut = new Set(trimmedAway);
  const reverted = flags.filter((f) => f.revertTo && !cut.has(f.text) && !f.grammar).length;
  // Said apart: "the rewrite had added something your profile does not say"
  // is not why these went back, and the log line is the person's record.
  const unreadable = flags.filter((f) => f.revertTo && !cut.has(f.text) && f.grammar).length;
  const removed = flags.filter((f) => !f.revertTo).length;
  const log: string[] = [];
  if (cut.size) {
    log.push(
      `Trimmed ${cut.size} ${cut.size === 1 ? 'bullet' : 'bullets'} back to what your profile supports — the rest of the rewrite was kept.`,
    );
  }
  if (reverted) log.push(`Put ${reverted} ${reverted === 1 ? 'bullet' : 'bullets'} back in your own words — the rewrite had added something your profile does not say.`);
  if (unreadable) {
    log.push(
      `Put ${unreadable} ${unreadable === 1 ? 'bullet' : 'bullets'} back in your own words — the rewrite did not read as a sentence.`,
    );
  }
  if (removed) log.push(`Removed ${removed} ${removed === 1 ? 'bullet' : 'bullets'} that ${removed === 1 ? 'was' : 'were'} not based on anything in ${sourceLabel}.`);
  if (emptied.length) {
    log.push(
      `${emptied.join(', ')} had nothing left under ${emptied.length === 1 ? 'it' : 'them'} afterwards, so ${emptied.length === 1 ? 'it was' : 'they were'} taken off rather than printed as a heading over nothing.`,
    );
  }

  return {
    structure: fixed,
    cut: cut.size,
    reverted,
    log,
    warnings: [
      // One line per flag, so the person can see exactly what was claimed
      // rather than a count. This is the only place the claim is ever named.
      ...flags.map((f) => {
        const what = cut.has(f.text)
          ? 'that part was trimmed out and the rest kept'
          : f.revertTo
            ? 'your own wording was put back'
            : 'it was removed';
        return `A rewritten bullet ${f.reason}, so ${what}: "${f.text}"`;
      }),
      ...(thinned.length
        ? [
            // Two bullets is MIN_BULLETS in fit.ts, not something they wrote.
            `${thinned.join(', ')} ${thinned.length === 1 ? 'has' : 'have'} only one line left, and Resumi keeps at least two. ` +
              `Add a fact in the change box or tailor again, and ${thinned.length === 1 ? 'it' : 'they'} will fill back out.`,
          ]
        : []),
    ],
  };
}
