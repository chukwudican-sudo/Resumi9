import { patternFor } from './requirementMatch';
import { namedAtStart, namesEntry, spanFor, splitTerms, waysOfNaming, withoutAside } from './names';
import { droppedKey, type DroppedEntry } from './fit';

/**
 * Reading "put Droady back" out of a sentence.
 *
 * The app can take entries off a resume to reach a page limit, and until now
 * it could not put one back. Somebody looked at a page showing one job, typed
 * "i need more significant experiences, why is there just one", and got a
 * question in reply — because the other three were not on the page and the
 * edit had nothing to see. Their own words for what that cost: it makes them
 * look like they have never worked anywhere.
 *
 * Restoring is done by the app, not by the model, for the same reason section
 * moves are: the entry is COPIED from what was kept, exactly as it was, so
 * nothing is retyped and nothing can be invented on the way. The model's only
 * job is to notice that a restore was asked for at all, and even that is a
 * backstop — this reads the ordinary ways of asking.
 */

export interface Restore {
  /** Which entries to bring back, in the order they sat on the page. */
  entries: DroppedEntry[];
  /** The sentence was nothing but this, so the model has no work to do. */
  only: boolean;
}

export type RestoreRead = { restore: Restore } | { ask: string } | null;

const ASKING_BACK = /\b(?:add|put|bring|restore|reinstate|return|want|need|include|show|use)\b/i;

/**
 * Asking for something IN, without the word "back" anywhere.
 *
 * The real sentence this missed: "Replace the Kudi Kitchen experience entry
 * with the Rate Limit Lab project". No "add", no "back" — so nothing read it
 * as a request to bring anything in, the whole sentence went to the model,
 * and the model answered that Rate Limit Lab "is not available to add". It
 * was sitting in the list of things the app had taken off, one lookup away.
 */
const SWAPPING = /\b(?:replace|replacing|replaced|swap|swapping|substitute|substituting|instead\s+of|in\s+place\s+of)\b/i;

/**
 * Which side of a swap is the thing coming IN.
 *
 * "Replace A with B" and "swap A for B" put it after the connector; "use B
 * instead of A" and "put B in place of A" put it before. Reading the wrong
 * side restores the entry they asked to get rid of, which on the resume this
 * was found on would have been possible: Kudi Kitchen is both a job on the
 * page and a project the app had taken off.
 */
const INCOMING_AFTER = /\b(?:replace|replacing|replaced|swap|swapping|substitute|substituting)\b[\s\S]*?\b(?:with|for)\b/i;
const INCOMING_BEFORE = /\b(?:instead\s+of|in\s+place\s+of)\b/i;
const BACK = /\bback\b|\brestor\w*|\breinstat\w*/i;
const EVERYTHING = /\b(?:all|everything|every\s+one|the\s+lot|them\s+all|all\s+of\s+(?:them|it))\b/i;
const THE_JOBS = /\b(?:jobs?|roles?|experiences?|positions?|work\s+history)\b/i;
const THE_PROJECTS = /\b(?:projects?)\b/i;
const PRONOUN = /\b(?:it|them|those|these|that|the\s+ones?)\b/i;

/**
 * Words that can be left over without meaning something else was asked for.
 *
 * The second group is what an entry gets called and where in a list it sits.
 * "add Aegon back as a third job" was failing this test on "as", "third" and
 * "job", so the sentence went to the model — a call, a wait, and a rewrite of
 * a resume, for an instruction the app can carry out by copying one entry
 * from what it kept. It is also the exact sentence the bug report asks to be
 * able to type.
 *
 * Deliberately NOT here: top, bottom, above, below, first in the sense of
 * placement. Those ask for an arrangement, which a restore does not do — and
 * swallowing them would silently ignore the half of the sentence the person
 * cares most about. "as a third job" is a description of the result; "at the
 * top" is a request.
 */
const FILLER =
  /\b(?:please|pls|can|could|would|you|i|my|me|the|a|an|to|and|also|just|now|ok|okay|thanks|thank|want|need|like|add|put|bring|restore|reinstate|return|back|again|onto|on|in|into|resume|page|it|them|those|these|that|ones?|all|everything)\b|\b(?:as|second|third|fourth|fifth|jobs?|roles?|positions?|entr(?:y|ies)|experiences?|projects?|sections?)\b/gi;

/**
 * What may sit between an asking verb and the thing being asked for.
 *
 * Only the words that carry no object of their own: an article, a possessive,
 * a politeness. Deliberately NOT "used", "about" or a tool name — those mean
 * the verb is acting on something else, which is the whole distinction this
 * is here to draw.
 */
const LEADING_FILLER =
  /^(?:\s+|\b(?:please|pls|can|could|would|you|i|my|our|me|the|a|an|to|and|also|just|now|ok|okay|thanks|thank|that|again|in|into|on|onto)\b)+/i;

/**
 * Whether the sentence is the request and nothing more.
 *
 * Deciding this wrong in the cautious direction costs a model call and twenty
 * seconds for an instruction the app could have carried out by copying one
 * entry — which is what happened to every sentence naming an employer whose
 * stored spelling differs from the one the person typed. The name has to come
 * out in all the ways it might have been written, not just the one on record.
 */
function nothingElse(text: string, names: string[]): boolean {
  let rest = text;
  for (const name of names) {
    // Longest spelling first, so "WesternBell International" is taken out
    // whole rather than leaving "International" behind as a leftover word.
    for (const way of waysOfNaming(name)) {
      const span = spanFor(way);
      if (span) rest = rest.replace(span, ' ');
      rest = rest.replace(patternFor(way), ' ');
    }
  }
  rest = rest.replace(FILLER, ' ').replace(/[^a-z0-9]+/gi, '');
  return rest === '';
}

/**
 * What a sentence asks to bring back, a question when it is nearly one, or
 * nothing at all.
 *
 * `answer` is the reply to a question this asked on an earlier pass: "put it
 * back" names nothing, and the person supplies the name.
 */
export function readRestore(text: string, dropped: DroppedEntry[], answer = ''): RestoreRead {
  const words = (text ?? '').trim();
  if (!words || !dropped.length) return null;

  const swap = SWAPPING.test(words);

  const inOrder = [...dropped].sort((a, b) => a.index - b.index);
  /*
   * Matched through the shared reader, not a pattern built from the stored
   * spelling.
   *
   * `patternFor(d.name)` was exact on everything the profile happened to hold,
   * suffix included, so "Add the Western Bell International job" did not match
   * the entry stored as "WesternBell International Ltd." — and the person's
   * edit came back as a 502. See names.ts for the three spellings it tries.
   */
  const named = (from: string) => inOrder.filter((d) => d.name && namesEntry(from, d.name));

  /*
   * Asking for an entry, without the word "back" anywhere.
   *
   * This used to demand "back" as well as a verb, so "Add the Western Bell
   * International job to Experience" read as nothing at all — an unambiguous
   * request, about an entry the app was holding, that came back to the person
   * as a 502.
   *
   * What the verb is ACTING ON decides it, not whether the name appears
   * somewhere in the sentence. "add that I used C# at Droady" names Droady and
   * is a request to add a fact to an entry, not to restore one; the name is
   * buried behind the real object of the verb. So the verb and the filler
   * after it are stripped, and what remains has to BEGIN with the name.
   *
   * "back" is still enough on its own, and still required when no name is
   * given — "bring my jobs back" is the only thing separating a whole-kind
   * request from an ordinary edit.
   *
   * EVERY asking verb is tried, not the first one. A real instruction said
   * "Drop the second Kudi Kitchen job bullet and use the space to show Western
   * Bell International under Experience" — two clauses, and the first verb
   * ("use") acts on "the space". Reading only that one missed the request
   * entirely, the entry was never spliced in, and the change log told the
   * person it had been.
   */
  const asksFor = (() => {
    const found: DroppedEntry[] = [];
    const verbs = new RegExp(ASKING_BACK.source, 'gi');
    for (let verb = verbs.exec(words); verb; verb = verbs.exec(words)) {
      let rest = words.slice(verb.index + verb[0].length);
      for (let prev = ''; rest !== prev; ) {
        prev = rest;
        rest = rest.replace(LEADING_FILLER, '');
      }
      for (const d of inOrder) {
        if (d.name && namedAtStart(rest, d.name) && !found.includes(d)) found.push(d);
      }
    }
    return found;
  })();

  if (!swap && !ASKING_BACK.test(words)) return null;
  if (!swap && !BACK.test(words) && !asksFor.length) return null;

  /*
   * On a swap, only the incoming half of the sentence is read for names.
   *
   * Otherwise "replace Kudi Kitchen with Rate Limit Lab" brings back the Kudi
   * Kitchen project as well as the Rate Limit Lab one — both are on the list
   * of things taken off, and the sentence names both.
   */
  const incoming = (() => {
    if (!swap) return words;
    const after = INCOMING_AFTER.exec(words);
    if (after) return words.slice(after.index + after[0].length);
    const before = INCOMING_BEFORE.exec(words);
    if (before) return words.slice(0, before.index);
    return words;
  })();

  // A name wins over everything: "put Droady back" is not ambiguous because
  // the sentence also contains the word "jobs".
  const byName = named(incoming);
  if (byName.length) {
    /*
     * A swap is never `only`.
     *
     * `only` means the app can carry the whole sentence out by itself with no
     * model call. Bringing something in is half of a swap; what goes out is
     * the other half, and skipping it would answer a replace with an add.
     */
    return {
      restore: {
        entries: byName,
        only: !swap && nothingElse(words, byName.map((d) => d.name)) && !answer,
      },
    };
  }

  /*
   * A swap names what it wants, so only the name counts.
   *
   * The kind branches below are for "bring my jobs back". On a swap they
   * misfire: "Replace the Kudi Kitchen EXPERIENCE entry with the Rate Limit
   * Lab project" contains the word experience, which read as a request for
   * every job the app had taken off — and quietly brought Western Bell back
   * on a sentence that never mentioned it.
   *
   * Nothing, when the thing they named is not available: it is already on the
   * page, or they have no such entry. Falling through to a kind would answer
   * "put Rate Limit Lab in" with "here are all your projects".
   */
  if (swap) return null;

  const jobs = inOrder.filter((d) => d.section === 'experience');
  const projects = inOrder.filter((d) => d.section === 'projects');

  /*
   * A kind rather than a name — "bring my jobs back".
   *
   * Taken as all of that kind. Somebody asking for their jobs back after being
   * shown one is not asking for a second one, and a question here would be the
   * app being careful at the exact moment it should be sorry.
   */
  if (THE_JOBS.test(words) && jobs.length) {
    return { restore: { entries: jobs, only: nothingElse(words, jobs.map((d) => d.name)) && !answer } };
  }
  if (THE_PROJECTS.test(words) && projects.length) {
    return { restore: { entries: projects, only: nothingElse(words, projects.map((d) => d.name)) && !answer } };
  }
  if (EVERYTHING.test(words)) {
    return { restore: { entries: inOrder, only: nothingElse(words, inOrder.map((d) => d.name)) && !answer } };
  }

  if (answer) {
    const fromAnswer = named(answer);
    if (fromAnswer.length) return { restore: { entries: fromAnswer, only: false } };
    if (EVERYTHING.test(answer)) return { restore: { entries: inOrder, only: false } };
  }

  // "Put it back", with more than one thing it could be. One thing and there
  // is nothing to ask about.
  if (PRONOUN.test(words)) {
    if (inOrder.length === 1) return { restore: { entries: inOrder, only: nothingElse(words, [inOrder[0].name]) } };
    return { ask: `Which one — ${inOrder.map((d) => d.name).join(', ')}?` };
  }

  return null;
}

/**
 * Everything that could come back: what the app took off, plus anything in
 * their profile that is not on this page.
 *
 * `dropped` is the better source and stays first in the list — it holds the
 * entry as it was PRINTED, tailored wording and all, so putting it back is a
 * copy rather than a rebuild. But it only ever held what the app itself cut,
 * and somebody asking for a project they have is not asking a question about
 * the app's bookkeeping. The profile fills the rest in, in their own words.
 *
 * Matched by name, because that is what a person types and what the page
 * shows. An entry already on the page is not offered: adding a second copy of
 * something is never what "add X" meant.
 */
export function couldComeBack(
  dropped: DroppedEntry[],
  profile: { experience?: unknown[]; projects?: unknown[] } | null,
  onThePage: { experience?: unknown[]; projects?: unknown[] } | null,
): DroppedEntry[] {
  const key = (name: unknown) => String(name ?? '').trim().toLowerCase();
  const taken = new Set<string>();
  for (const d of dropped) taken.add(`${d.section}:${key(d.name)}`);

  /*
   * The stored list, with anything recorded twice read once.
   *
   * Eleven real rows carry the same entry twice, from a fitter that offered
   * one index to two passes. The restore itself survived it — `withRestored`
   * will not splice a second copy of something already on the page — but the
   * list is also what the model is shown as available, and "Not on this
   * resume, and available: Kudi Kitchen, Kudi Kitchen" is the app telling
   * somebody it has two of their project.
   *
   * Read-time rather than a migration: the rows are not broken, only
   * repetitive, and a dedupe here fixes every row that exists and every row
   * written before this shipped.
   */
  /*
   * And anything the person has since renamed or deleted, dropped.
   *
   * A dropped record is identified by name and dates, because that is the
   * strongest identity in a ResumeStructure — see fit.ts/droppedKey. Edit the
   * entry and the record orphans: it still describes a job the person had,
   * under a name they no longer use, holding the text as it was printed
   * months ago. Offered alongside the profile's own copy, the person is shown
   * their entry twice and asked which they meant.
   *
   * So a record that matches nothing in the profile and nothing on the page
   * is not offered. Deleting an entry is also a decision, and bringing one
   * back from bookkeeping after somebody removed it is worse than forgetting
   * it. Skipped entirely when there is no profile to compare against, where
   * the dropped list is the only thing that knows.
   */
  const inProfile = new Set<string>();
  for (const section of ['experience', 'projects'] as const) {
    for (const entry of ((profile?.[section] as any[]) ?? [])) {
      inProfile.add(droppedKey({ section, name: String((section === 'experience' ? entry?.org : entry?.name) ?? ''), entry }));
    }
  }
  const onPage = new Set<string>();
  for (const section of ['experience', 'projects'] as const) {
    for (const entry of ((onThePage?.[section] as any[]) ?? [])) {
      onPage.add(droppedKey({ section, name: String((section === 'experience' ? entry?.org : entry?.name) ?? ''), entry }));
    }
  }

  const seen = new Set<string>();
  const out = dropped.filter((d) => {
    const id = droppedKey(d);
    if (seen.has(id)) return false;
    if (profile && !inProfile.has(id) && !onPage.has(id)) return false;
    seen.add(id);
    return true;
  });
  for (const section of ['experience', 'projects'] as const) {
    const here = new Set(
      ((onThePage?.[section] as any[]) ?? []).map((e) =>
        key(section === 'experience' ? e?.org : e?.name),
      ),
    );
    ((profile?.[section] as any[]) ?? []).forEach((entry, index) => {
      const name = String((section === 'experience' ? entry?.org : entry?.name) ?? '').trim();
      if (!name) return;
      const id = `${section}:${key(name)}`;
      if (taken.has(id) || here.has(key(name))) return;
      taken.add(id);
      out.push({ section, index, name, entry });
    });
  }
  return out;
}

/** The resume with those entries back where they were. */
export function withRestored<T extends { experience?: unknown; projects?: unknown }>(
  structure: T,
  entries: Restore['entries'],
): T {
  const out: Record<string, unknown> = { ...structure };
  const name = (section: 'experience' | 'projects', entry: unknown) =>
    String(((entry ?? {}) as any)[section === 'experience' ? 'org' : 'name'] ?? '')
      .trim()
      .toLowerCase();

  for (const section of ['experience', 'projects'] as const) {
    const back = entries.filter((e) => e.section === section);
    if (!back.length) continue;
    const list = [...((structure[section] as unknown[]) ?? [])];

    /*
     * Never a second copy of something already there.
     *
     * A real version 4 printed Rate Limit Lab twice. The app read "replace
     * Kudi Kitchen with Rate Limit Lab" and restored the project; the model,
     * handed the bullets by the person in the same breath, wrote the entry
     * out as well. Both were right on their own and the page had the project
     * under two headings.
     *
     * The copy on the page wins — but only for the fields it actually has.
     *
     * "The copy on the page wins" alone was wrong, and it is the whole of the
     * empty-entry bug. The model is handed the removed entries by NAME AND
     * DATES ONLY, deliberately, and told the app will splice the rest in; so
     * when the person says "replace Rate Limit Lab with Resumi", the model
     * writes out a Resumi entry with NO BULLETS and that is the copy this
     * found already there. The real entry — eight bullets, sitting in the
     * dropped list — was skipped as a duplicate, and the resume printed a
     * heading over nothing. The guard then took the whole entry off for
     * having nothing under it, so the person lost the project they had just
     * asked for. 21 saved versions carry an entry with no bullets.
     *
     * So the page copy keeps what it has — its tailored wording, its order —
     * and anything it is MISSING is taken from the copy the app kept. Nothing
     * is overwritten and nothing is retyped: an empty field is not a decision
     * the tailoring made.
     */
    const empty = (value: unknown): boolean =>
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim() === '') ||
      (Array.isArray(value) && value.filter((v) => typeof v !== 'string' || v.trim() !== '').length === 0);

    const here = new Set(list.map((entry) => name(section, entry)).filter(Boolean));

    // Lowest index first, so each insertion leaves the later ones still
    // pointing where they meant to. Past the end is appended rather than
    // refused — the page has changed since, and a job at the bottom is worth
    // more than a job nowhere.
    for (const entry of [...back].sort((a, b) => a.index - b.index)) {
      const key = name(section, entry.entry);
      if (key && here.has(key)) {
        // Already on the page: fill in whatever that copy is missing.
        const at = list.findIndex((e) => name(section, e) === key);
        const page = (list[at] ?? {}) as Record<string, unknown>;
        const kept = (entry.entry ?? {}) as Record<string, unknown>;
        const merged: Record<string, unknown> = { ...page };
        let changed = false;
        for (const field of Object.keys(kept)) {
          if (!empty(page[field]) || empty(kept[field])) continue;
          merged[field] = kept[field];
          changed = true;
        }
        if (changed) list[at] = merged;
        continue;
      }
      if (key) here.add(key);
      list.splice(Math.min(entry.index, list.length), 0, entry.entry);
    }
    out[section] = list;
  }
  return out as T;
}

/** How the change log says what came back. */
export function restoreLine(entries: Restore['entries']): string {
  const names = entries.map((e) => e.name);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `Put ${list} back, as ${names.length === 1 ? 'it was' : 'they were'} before the page limit took ${
    names.length === 1 ? 'it' : 'them'
  } off.`;
}

/**
 * Skills groups the person has in their profile and this resume does not show.
 *
 * The edit model is handed the tailored resume and nothing else, and a skills
 * group that was capped or cut is simply not in it. So an instruction naming
 * one was answered truthfully and uselessly: *"I don't see a Testing & QA
 * skills category in your profile"* — about a group with twelve terms in it,
 * twice. Measured across one account's last eight versions, the group was
 * absent from seven; the one that had it was the version where the person put
 * it back by hand.
 *
 * Entries have `couldComeBack` for this, built from the dropped record. A
 * skills line has no such record and deliberately so — `fit.ts` does not file
 * one, because a line is not something anybody asks back by name and the
 * restore path splices entries, not lines. The profile is the record instead,
 * which also covers the group that was never cut at all because the tailor
 * simply never used it.
 *
 * The items come too, not just the heading. A model told only that "Testing &
 * QA" exists has to invent its contents or ask, and asking is what it did.
 */
export function skillsNotOnThePage(
  profile: { skills?: { category?: string; items?: string }[] } | null,
  onThePage: { skills?: { category?: string; items?: string }[] } | null,
): { category: string; items: string }[] {
  const key = (text: unknown) => String(text ?? '').trim().toLowerCase();
  const shown = new Set((onThePage?.skills ?? []).map((g) => key(g?.category)).filter(Boolean));
  /*
   * The terms already printed, whatever heading they ended up under.
   *
   * The tailor regroups skills freely and renames the headings while it is
   * there — one real account's versions carry "Testing, QA & SDLC" and
   * "Systems & Embedded-Adjacent", neither of which is what the profile calls
   * them. Matching on the heading alone would report a group as missing while
   * every term in it sits on the page, and the model would add a second copy.
   *
   * Only an exact subset counts as shown. A group whose terms are PARTLY
   * there is still worth telling the model about — that is how "replace the
   * Frontend line with my Testing & QA line" gets carried out with the full
   * group rather than the half of it that survived.
   */
  const printed = new Set(
    (onThePage?.skills ?? []).flatMap((g) => splitTerms(String(g?.items ?? ''))).map((t) => key(withoutAside(t))),
  );
  const seen = new Set<string>();
  const out: { category: string; items: string }[] = [];
  for (const group of profile?.skills ?? []) {
    const category = String(group?.category ?? '').trim();
    const items = String(group?.items ?? '').trim();
    if (!category || !items) continue;
    const k = key(category);
    if (shown.has(k) || seen.has(k)) continue;
    const terms = splitTerms(items).map((t) => key(withoutAside(t)));
    if (terms.length && terms.every((t) => printed.has(t))) continue;
    seen.add(k);
    out.push({ category, items });
  }
  return out;
}
