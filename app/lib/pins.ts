import { clausesSaying } from './clauses';
import { splitTerms } from './names';
import { patternFor, waysOfWriting } from './requirementMatch';
import type { ResumeStructure } from './types';

/**
 * What the person said to keep.
 *
 * The app cuts to reach a page limit, and everything it cuts it chose on its
 * own: a ranking from the model, a skills line scored against the posting, the
 * oldest job when the ranking runs out. None of that knows what somebody said
 * in the change box, so a resume could be fitted twice and lose the same job
 * twice, with the second loss arriving after they had asked for it back.
 *
 * A pin is the one sentence that fixes it: THIS stays on the page. The fitter
 * will not spend it, and if the page cannot be reached without it the page rule
 * is what gives — reported, in those words, rather than the thing they asked
 * for disappearing again quietly.
 *
 * **One mechanism, four places.** A job, a bullet, a skills line and a single
 * tool inside one are all the same promise and all read the same way. What
 * differs is only where to look to see whether the promise still holds, and
 * that is a field on the pin rather than four code paths — `place` exists
 * because "Kudi Kitchen" is both a job and a project on the resume this was
 * built against, and a pin satisfied by the wrong one of those is not kept.
 *
 * **Lexical, no model call**, for the reason asked.ts gives: an edit runs
 * inside one request budget, and a promise nobody can audit is worse than one
 * that is wrong in a known direction. The known direction here is under-reading
 * — an unread pin leaves the app exactly as it behaves today.
 */

/** Where to look to see whether a pin still holds. */
export type PinPlace = 'experience' | 'projects' | 'skills' | 'bullet' | 'skills_off' | 'skills_first';

/**
 * The places a pin means "this must be on the page".
 *
 * Two places are not presence at all. `skills_off` is a skill they asked to
 * have taken OFF this application's resumes, and `skills_first` one they asked
 * to have listed first — the change box's skill edits, carried forward with
 * the application like every other pin so a re-tailor does not undo them.
 * Neither is a promise the fitter keeps, and neither may ever be named in a
 * sentence that says "you asked to keep".
 */
export const PRESENCE_PLACES: readonly PinPlace[] = ['experience', 'projects', 'skills', 'bullet'];

/** Only the pins that promise something stays on the page. */
export function presencePins(pins: readonly Pin[]): Pin[] {
  return pins.filter((pin) => pin && PRESENCE_PLACES.includes(pin.place) && typeof pin.text === 'string');
}

/** The change box's skill edits for one application, as skillsFor reads them. */
export function skillEdits(pins: readonly Pin[]): { keep: string[]; drop: string[]; lead: string[] } {
  const of = (place: PinPlace) => pins.filter((p) => p?.place === place && p.text).map((p) => p.text);
  return { keep: of('skills'), drop: of('skills_off'), lead: of('skills_first') };
}

/**
 * Pins with one application's skill edits replaced.
 *
 * Replaced, not appended: taking Python off after once asking for it must
 * leave one instruction standing, not two that contradict each other. A
 * skill moved on or off loses whatever the opposite pin said about it.
 */
export function withSkillEdits(
  pins: readonly Pin[],
  change: { keep?: readonly string[]; drop?: readonly string[]; lead?: readonly string[] },
): Pin[] {
  const touched = [...(change.keep ?? []), ...(change.drop ?? []), ...(change.lead ?? [])].map(flat);
  const skillPlace = (place: PinPlace) => place === 'skills' || place === 'skills_off';
  const out = pins.filter((p) => {
    if (!p) return false;
    if (skillPlace(p.place) && touched.includes(flat(p.text))) return false;
    if (p.place === 'skills_first' && (change.lead ?? []).length) return false;
    return true;
  });
  for (const text of change.keep ?? []) out.push({ place: 'skills', text, label: text });
  for (const text of change.drop ?? []) out.push({ place: 'skills_off', text, label: text });
  for (const text of change.lead ?? []) out.push({ place: 'skills_first', text, label: text });
  return out;
}

export interface Pin {
  readonly place: PinPlace;
  /** The words that must still be somewhere in that place. */
  readonly text: string;
  /** What to call it when it will not fit. */
  readonly label: string;
}

/**
 * Keeping, meaning presence.
 *
 * "stays" and "stay" are in; so is the imperative "leave". `include` only with
 * "must" or "always" in front of it, because "include the metric" is an
 * addition and additions are the model's work, not a promise about the page.
 */
const KEEP =
  /\b(keep|keeps|keeping|kept|leave|leaving|retain|retaining|retained|preserve|preserving|stays?|staying|must\s+(?:include|have|show|keep)|always\s+(?:include|have|show|keep))\b/i;

/**
 * The other way people say it: a removal with a refusal in front.
 *
 * "don't remove the Aegon job" reads as nothing at all today — asked.ts
 * correctly refuses to license a removal from it, and then no one records that
 * the opposite was asked for. It is the same promise as "keep Aegon".
 */
const NOT_REMOVED =
  /\b(?:don'?t|do\s+not|never|no\s+need\s+to|stop)\s+(?:\w+\s+){0,2}(?:remov\w*|delet\w*|drop\w*|cut|cutting|tak\w*\s+(?:\w+\s+){0,2}(?:out|off)|los\w*|ditch\w*|exclud\w*|omit\w*)\b/i;

/**
 * "Keep" about a quality rather than about presence.
 *
 * "keep it to one page", "keep the Aegon bullets short" — the verb is the same
 * and the promise is not being made. Read as a pin, the first would pin
 * nothing and the second would quietly make a job uncuttable for good on the
 * strength of a sentence asking for it to be trimmed.
 */
const ABOUT_LENGTH =
  /\b(short|shorter|shorten\w*|brief|briefer|concise|tight|tighter|trim\w*|smaller|under|within|to\s+(?:one|two|1|2)\s+pages?|one\s+page|two\s+pages?|word\s+count)\b/i;

/** A part of an entry rather than the entry, which decides what a name means. */
const PART = /\b(bullets?|lines?|points?|sentences?|phrases?|mentions?)\b/i;

/** Which kind of thing the sentence says it is talking about, where it says. */
const KIND: Record<'experience' | 'projects' | 'skills', RegExp> = {
  experience: /\b(jobs?|roles?|positions?|compan(?:y|ies)|employers?|internships?|experience)\b/i,
  projects: /\b(projects?)\b/i,
  skills: /\b(skills?|tech|technolog\w*|stack|languages?|tools?)\b/i,
};

/** Words too generic to identify anything by on their own. */
const SUFFIX = new Set([
  'inc', 'ltd', 'llc', 'corp', 'corporation', 'group', 'labs', 'technologies',
  'solutions', 'systems', 'co', 'company', 'university', 'college', 'international', 'the',
]);

/**
 * Words that say nothing about which bullet is meant.
 *
 * Wider than the usual filler, because a bullet is matched on overlap: the
 * verbs and nouns every resume line contains would make every bullet look like
 * the one somebody described.
 */
const EMPTY = new Set([
  'and','or','of','the','a','an','in','on','for','with','to','by','at','as','from','into','that','this','it','its',
  'is','are','was','were','be','my','me','i','you','your','please','keep','keeps','keeping','kept','leave','leaving',
  'retain','stay','stays','must','always','include','bullet','bullets','line','lines','point','points','sentence',
  'about','one','the','there','resume','page','dont','do','not','never','remove','delete','drop','cut','take','out',
  'off','lose','ditch','exclude','omit','but','also','just','can','could','would','want','need','like','make','sure',
]);

const words = (text: string): string[] =>
  (text ?? '').toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g)?.map((w) => w.replace(/^[.-]+|[.-]+$/g, '')) ?? [];

const meaningful = (text: string): string[] => [...new Set(words(text).filter((w) => w.length >= 3 && !EMPTY.has(w)))];

/** Everything said in one place of the resume, as the texts a pin could name. */
function textsIn(structure: ResumeStructure, place: PinPlace): string[] {
  switch (place) {
    case 'experience':
      return (structure.experience ?? []).flatMap((e) => [e.org, e.title].filter(Boolean) as string[]);
    case 'projects':
      return (structure.projects ?? []).flatMap((p) => [p.name, p.tech].filter(Boolean) as string[]);
    case 'skills':
      return (structure.skills ?? []).flatMap((g) => [
        g.category ?? '',
        ...splitTerms(String(g.items ?? '')),
      ]).filter(Boolean);
    case 'bullet':
      return [
        ...(structure.experience ?? []).flatMap((e) => e.bullets ?? []),
        ...(structure.projects ?? []).flatMap((p) => p.bullets ?? []),
        ...(structure.education ?? []).flatMap((e) => e.bullets ?? []),
      ];
    // The skills line, for the two pins that are about it without being a
    // promise that something stays on it. See missingPins.
    case 'skills_off':
    case 'skills_first':
      return textsIn(structure, 'skills');
    // A place this code does not know. It had no default and returned
    // undefined, which `.some` then threw on — so one stored pin of a kind a
    // later build wrote would have taken the instruct route down.
    default:
      return [];
  }
}

/**
 * One spelling, so two spellings of the same thing are the same thing.
 *
 * "&" becomes "and" because a tailor writes "AI and Data" for a line the person
 * pinned as "AI & Data", and punctuation goes because "Next.js" and "Next js"
 * are not two tools.
 */
const flat = (text: string) =>
  (text ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

/** The same, with the gaps closed: for a name somebody typed as two words. */
const squash = (text: string) => flat(text).replace(/ /g, '');

/**
 * Which pins the resume no longer keeps.
 *
 * Compared with the punctuation flattened, so "AI & Data" is still itself after
 * a tailor writes it "AI and Data", and matched by containment so a pinned tool
 * counts wherever in a line it sits.
 */
export function missingPins(structure: ResumeStructure, pins: readonly Pin[]): Pin[] {
  return pins.filter((pin) => {
    if (!pin || typeof pin.text !== 'string') return false;
    const needle = flat(pin.text);
    if (!needle) return false;
    // An order, not a presence: there is nothing for a cut to break.
    if (pin.place === 'skills_first') return false;
    // Padded, so a pinned "SQL" is not answered by a line that only says
    // PostgreSQL. A tool sits between separators and a flattened line turns
    // every separator into a space, so the bounds are real.
    const there = textsIn(structure, pin.place).some((text) => ` ${flat(text)} `.includes(` ${needle} `));
    // "Keep it off" is broken by the skill being there, not by its absence.
    return pin.place === 'skills_off' ? there : !there;
  });
}

/** The ways a name might be written in a sentence. Same caution as asked.ts. */
function namesOf(name: string): string[] {
  const full = (name ?? '').trim();
  if (!full) return [];
  const ways = [full];
  const first = full.split(/[\s,/&–—-]+/).filter(Boolean)[0] ?? '';
  const bare = first.replace(/[.]/g, '');
  if (bare.length >= 4 && !SUFFIX.has(bare.toLowerCase())) ways.push(bare);
  return ways;
}

/**
 * Whether this sentence names that thing.
 *
 * The word-boundary match first, and then the same comparison with every gap
 * closed — because his own profile spells one employer "WesternBell" and
 * nobody types it that way. Five characters before the loose form is allowed,
 * so a short name cannot be found inside a longer word.
 */
const named = (text: string, name: string) =>
  namesOf(name).some((way) => {
    if (patternFor(way).test(text)) return true;
    const loose = squash(way);
    return loose.length >= 5 && squash(text).includes(loose);
  });

/**
 * The pins their standing rules ask for.
 *
 * Read off each rule's stored CHECK rather than off its text. A rule's
 * meaning is read once, when it is written, by the intake that already does
 * this for every other kind of rule — and the reading is shown on the rules
 * page, so what the fitter will obey is visible before any resume is made.
 *
 * It was a regex over the rule's prose at tailor time, which was wrong three
 * ways at once: fragile on free text, invisible, and it turned a sentence
 * somebody meant as guidance into a constraint they never agreed to. An
 * ambiguous rule gets no check, shows as guidance, and binds nothing.
 *
 * Where a name sits is worked out here, against the resume being fitted: the
 * rule says "Aegon" and this resume is the only thing that knows whether that
 * is a job, a project, a skill, or not on the page at all.
 */
/**
 * Whether a rule's name is naming this job title.
 *
 * Titles come at a pin from three directions — "Aegon Wealth Manager",
 * "Wealth Manager at Aegon", or the bare employer — and the first two are how
 * people actually write a rule, because a title is how they think of the job.
 *
 * Every word of the title has to be in the name, which is what keeps this from
 * matching on a leading word: "Software" alone must not pin a Software
 * Engineer role, or a rule about a skill would start pinning jobs. The
 * parenthetical goes first, because "Wealth Manager (Client Services &
 * Financial Planning)" is one job that nobody types out.
 */
function titleNamed(ruleName: string, title: string): boolean {
  const core = (title ?? '').replace(/\([^)]*\)/g, ' ').trim();
  const words = core.split(/[\s,/&–—-]+/).filter((w) => w.length >= 3);
  if (words.length < 2) return false;
  return words.every((word) => patternFor(word).test(ruleName));
}

/** The entries and skills one rule name refers to on this resume. */
function whatItNames(name: string, structure: ResumeStructure): Pin[] {
  const found: Pin[] = [];

  /*
   * Pinned by what the RESUME calls it, not by what the rule called it.
   *
   * A real rule read "Always include the Aegon Wealth Manager experience
   * entry", so the name stored on its check was "Aegon Wealth Manager" — a
   * title and an employer run together. That resolves to the right entry,
   * whose org is "Aegon" and whose title is "Wealth Manager (Client Services
   * & Financial Planning)" — and a pin carrying the rule's phrasing matched
   * neither, so it was dropped as naming something not on the resume.
   * Nothing pinned, no warning, and the job went exactly as before.
   *
   * Education is never cut to reach a page limit, so a rule naming a degree
   * is already satisfied and names nothing here.
   */
  for (const job of structure.experience ?? []) {
    if ((job.org && named(name, job.org)) || titleNamed(name, job.title ?? '')) {
      found.push(pinEntry('experience', job.org));
    }
  }
  for (const project of structure.projects ?? []) {
    if (project.name && named(name, project.name)) found.push(pinEntry('projects', project.name));
  }
  if (found.length) return found;

  // A skills line, or one tool on one — again by what the resume calls it.
  for (const group of structure.skills ?? []) {
    const category = (group.category ?? '').trim();
    if (category && named(name, category)) found.push({ place: 'skills', text: category, label: `the ${category} line` });
    for (const item of splitTerms(String(group.items ?? ''))) {
      if (waysOfWriting(item).some((way) => patternFor(way).test(name))) {
        found.push({ place: 'skills', text: item, label: item });
      }
    }
  }
  return found;
}

/**
 * What a rule's names resolved to, as the person would recognise them.
 *
 * "Wealth Manager at Aegon", not "Aegon" — a title and an employer, because
 * that is how somebody checks the app understood which job they meant. The
 * rule's own phrasing is no use for that: it is the thing being verified.
 *
 * Shown on every checked rule rather than only on an ambiguous one. A
 * threshold would leave the single-match case displaying text nobody had
 * confirmed against anything, which is exactly how a rule reading "Always
 * include the Aegon Wealth Manager experience entry" came to say "Checked"
 * while pinning nothing at all.
 */
export function matchedLabels(check: unknown, structure: ResumeStructure): string[] {
  const read = check as { kind?: string; names?: unknown } | null | undefined;
  if (!read || read.kind !== 'always_include' || !Array.isArray(read.names)) return [];

  const labels: string[] = [];
  for (const raw of read.names) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name) continue;
    for (const pin of whatItNames(name, structure)) {
      const label =
        pin.place === 'experience'
          ? (() => {
              const job = (structure.experience ?? []).find((e) => e.org === pin.text);
              const title = (job?.title ?? '').replace(/\([^)]*\)/g, ' ').trim();
              return title ? `${title} at ${pin.text}` : pin.text;
            })()
          : pin.label;
      if (!labels.includes(label)) labels.push(label);
    }
  }
  return labels;
}

/** The names on a rule's check that match nothing on this resume. */
export function unmatchedNames(check: unknown, structure: ResumeStructure): string[] {
  const read = check as { kind?: string; names?: unknown } | null | undefined;
  if (!read || read.kind !== 'always_include' || !Array.isArray(read.names)) return [];
  return read.names
    .map((n) => (typeof n === 'string' ? n.trim() : ''))
    .filter((name) => name && !whatItNames(name, structure).length);
}

export function pinsFromRules(
  rules: readonly { check?: unknown }[],
  structure: ResumeStructure,
): Pin[] {
  const pins: Pin[] = [];
  const add = (pin: Pin) => {
    if (missingPins(structure, [pin]).length) return;
    if (!pins.some((p) => p.place === pin.place && samePin(p.text, pin.text))) pins.push(pin);
  };

  for (const rule of rules) {
    const check = rule?.check as { kind?: string; names?: unknown } | null | undefined;
    if (!check || check.kind !== 'always_include' || !Array.isArray(check.names)) continue;

    for (const raw of check.names) {
      const name = typeof raw === 'string' ? raw.trim() : '';
      if (name) for (const pin of whatItNames(name, structure)) add(pin);
    }
  }
  return pins;
}

/** Whether two pins name the same words, however either was punctuated. */
export const samePin = (a: string, b: string) => flat(a) === flat(b);

/** A pin for an entry the person asked to have back, by the name it goes by. */
export function pinEntry(section: 'experience' | 'projects', name: string): Pin {
  return { place: section, text: name, label: name };
}

/**
 * What one instruction promises to keep.
 *
 * Read against the resume it will be applied to, for the reason readInstruction
 * is: which thing was meant can only be decided against the real list, and two
 * things answering to the same words is a fact about this resume.
 */
export function readPins(instruction: string, structure: ResumeStructure): Pin[] {
  const text = (instruction ?? '').trim();
  if (!text) return [];

  const keep = KEEP.test(text) || NOT_REMOVED.test(text);
  if (!keep) return [];
  // "keep it to one page" promises nothing about any one thing on it.
  if (ABOUT_LENGTH.test(text) && !NOT_REMOVED.test(text)) return [];

  const pins: Pin[] = [];
  const add = (pin: Pin) => {
    if (!pins.some((p) => p.place === pin.place && flat(p.text) === flat(pin.text))) pins.push(pin);
  };

  /*
   * The promise is read from the clause that MAKES it, not from the sentence
   * around it.
   *
   * "Remove the Kudi Kitchen entry from Technical Projects only. Keep the
   * Kudi Kitchen job in Experience." says "projects" and it says "job", and
   * this profile has a Kudi Kitchen in both sections — so read whole, it
   * pinned Kudi Kitchen in both places. The project the person had just asked
   * to delete became permanently uncuttable, and three versions later the
   * fitter reported their one-page rule unmeetable because of a promise they
   * never made.
   *
   * `clausesSaying` returns the whole instruction when no clause carries the
   * verb, so a one-clause sentence reads exactly as it did before.
   */
  const promise = clausesSaying(text, KEEP.test(text) ? KEEP : NOT_REMOVED).join(' \n ');

  const saysKind = (kind: keyof typeof KIND) => KIND[kind].test(promise);
  const aboutParts = PART.test(promise);

  /*
   * Entries, by name. A name on both lists — "Kudi Kitchen" is a job and a
   * project here — pins the side the sentence names, or both when it names
   * neither, because keeping too much is answered with a message and keeping
   * too little is answered with a resume that lost it.
   */
  const inExperience = (structure.experience ?? []).filter((e) => e.org && named(promise, e.org));
  const inProjects = (structure.projects ?? []).filter((p) => p.name && named(promise, p.name));
  const only: Array<'experience' | 'projects'> = saysKind('experience') && !saysKind('projects')
    ? ['experience']
    : saysKind('projects') && !saysKind('experience')
      ? ['projects']
      : ['experience', 'projects'];
  if (only.includes('experience')) for (const e of inExperience) add(pinEntry('experience', e.org));
  if (only.includes('projects')) for (const p of inProjects) add(pinEntry('projects', p.name));

  /*
   * Skills, which are looser on purpose: a category or a single tool, and
   * nothing has to say the word "skills" for "don't drop Figma" to be about
   * one. A term is only read as a skill when it is actually in their skills.
   */
  for (const group of structure.skills ?? []) {
    const category = (group.category ?? '').trim();
    if (category && named(promise, category)) add({ place: 'skills', text: category, label: `the ${category} line` });
    for (const item of splitTerms(String(group.items ?? ''))) {
      if (waysOfWriting(item).some((way) => patternFor(way).test(promise))) {
        add({ place: 'skills', text: item, label: item });
      }
    }
  }

  /*
   * A bullet, which is the one kind nobody names exactly. "keep the bullet
   * about the 200+ cylinders" is matched on the words that are left after the
   * asking is stripped out, and only when one bullet answers to them better
   * than every other — a wrong bullet pinned is a wrong thing made permanent.
   */
  if (aboutParts) {
    const asked = meaningful(promise);
    if (asked.length >= 2) {
      const scored = textsIn(structure, 'bullet')
        .map((bullet) => ({ bullet, n: meaningful(bullet).filter((w) => asked.includes(w)).length }))
        .sort((a, b) => b.n - a.n);
      const [best, next] = scored;
      if (best && best.n >= 2 && best.n > (next?.n ?? 0)) {
        add({ place: 'bullet', text: best.bullet, label: 'that bullet' });
      }
    }
  }

  return pins;
}

/** Said when the page rule and what they asked to keep cannot both hold. */
/**
 * The pins, named as a person would list them.
 *
 * Shared by the two sentences that name them: the one shown when a promise
 * could not be kept inside the page rule, and the one shown when it could —
 * at a cost to everything else on the page.
 */
export function pinNames(pins: readonly Pin[]): string {
  const names = pins.map((p) => p.label);
  if (!names.length) return '';
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

export function pinnedOverLine(
  blocking: readonly Pin[],
  pages: number,
  target: number,
  /**
   * Whether the limit is one the person set.
   *
   * This said "your rules ask for N" to everybody, including the majority who
   * have written no rule about length — the app supplies its default and then
   * attributes it to them. `limitPhrase` exists precisely to stop that and
   * this sentence was bypassing it.
   */
  theirs = true,
): string {
  const names = blocking.map((p) => p.label);
  const list = pinNames(blocking);
  const asks = theirs ? `your rules ask for ${target}` : `Resumi keeps resumes to ${target}`;
  return (
    `You asked to keep ${list}. With ${names.length > 1 ? 'them' : 'it'} on the page this runs to ` +
    `${pages} page${pages === 1 ? '' : 's'} and ${asks} — ` +
    `${names.length > 1 ? 'they are' : 'it is'} kept, so the page rule is the one that gives.`
  );
}
