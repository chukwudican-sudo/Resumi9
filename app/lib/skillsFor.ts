import { splitTerms, withoutAside } from './names';
import { patternFor, waysOfWriting } from './requirementMatch';

/**
 * Which of somebody's skills go on one tailored resume, and in what order.
 *
 * The app's decision and not the model's. The model was told to "regroup
 * skills freely" and it did: measured across 293 real tailored resumes it
 * printed a median of 46 terms and a worst of 140, renamed headings into ones
 * the person never wrote, and put Claude, ChatGPT and Cursor on nearly half of
 * them. One trade desk support posting got 105 terms, 45 under one heading. A
 * recruiter reads that as keyword stuffing, and it buries the handful of things
 * the employer asked for under everything else.
 *
 * So this picks, by rules a person can read:
 *
 *   1. Only from their own Technical Skills, in their own groups and headings.
 *      Never a term from a bullet, never a heading they did not write.
 *   2. Not AI coding assistants, and not vague filler, unless the posting
 *      names them.
 *   3. One spelling of each thing — theirs, the first they listed.
 *   4. What the posting asks for first, then what this resume backs up, then
 *      the order they listed things in, which is their own ranking.
 *   5. Up to their cap, and no group left empty.
 *
 * **Their profile is never touched.** This returns a subset for one resume; the
 * Technical Skills page stays the full list.
 */

export interface SkillGroup {
  category: string;
  items: string;
}

export interface SkillsCap {
  lines: number;
  terms: number;
}

export interface SkillsInput {
  /** Their Technical Skills, as saved, in their order. */
  groups: readonly SkillGroup[];
  /** The posting's own words. Empty when there is no posting. */
  posting: string;
  /**
   * Everything else on this resume — bullets, titles, tech lines.
   *
   * What "backed up" means: a skill something on the page demonstrates is a
   * claim with evidence beside it, and one that appears nowhere else is a word
   * in a list.
   */
  resumeText: string;
  cap: SkillsCap;
  /** Terms this person asked for on this application, from the change box. */
  keep?: readonly string[];
  /** Terms this person asked to have taken off this application. */
  drop?: readonly string[];
  /** Terms this person asked to have listed first. */
  lead?: readonly string[];
}

export type Omission = 'assistant' | 'filler' | 'sentence' | 'duplicate' | 'removed' | 'room';

export interface SkillsChoice {
  skills: SkillGroup[];
  /** How many of their terms are on this resume, and how many they have. */
  printed: number;
  available: number;
  /** What was left out, by why — the reasons the log names. */
  omitted: Record<Omission, string[]>;
  /** Plain sentences for the change log. */
  log: string[];
}

/*
 * AI coding assistants, by product name.
 *
 * Products somebody USES, not things they build with — and that is the line.
 * "Claude API", "OpenAI API" and "Gemini API" are engineering skills and are
 * not on this list: integrating a model is work. Naming the chat window you
 * typed into is not, and a recruiter reading "ChatGPT" under Technical Skills
 * learns nothing except that the candidate thought it worth saying.
 *
 * Bare "Claude" and "Gemini" are read as the assistant. Both are product names
 * first; somebody who built on the API says so, and a posting that asks for
 * either by name keeps it.
 */
const ASSISTANTS = new Set([
  'chatgpt', 'chat gpt', 'openai chatgpt', 'gpt-4', 'gpt4',
  'claude', 'claude code', 'claude.ai', 'claude ai', 'anthropic claude',
  'cursor', 'cursor ai', 'cursor ide',
  'copilot', 'github copilot', 'microsoft copilot', 'copilot chat',
  'gemini', 'google gemini', 'bard',
  'windsurf', 'codeium', 'tabnine', 'replit ai', 'replit agent', 'v0', 'bolt', 'bolt.new', 'lovable', 'perplexity',
]);

/*
 * Vague filler: things nearly everybody could list and nobody hires on.
 *
 * Kept short on purpose. A long list is a list of judgements that will be wrong
 * for somebody, and the posting override only rescues a term when the posting
 * uses its exact words. Soft skills are claims a skills section cannot back;
 * operating systems and the office suite are the floor of using a computer.
 * Spreadsheets are deliberately NOT here — postings ask for Excel constantly,
 * and for an analyst it is the job.
 */
const FILLER = new Set([
  'problem solving', 'problem-solving', 'communication', 'communication skills', 'teamwork', 'team work',
  'collaboration', 'time management', 'attention to detail', 'critical thinking', 'leadership',
  'adaptability', 'multitasking', 'multi-tasking', 'work ethic', 'organization', 'organisation',
  'interpersonal skills', 'creativity', 'self-motivated', 'fast learner', 'quick learner',
  'microsoft office', 'ms office', 'microsoft 365', 'office 365', 'microsoft office suite',
  'microsoft word', 'ms word', 'word', 'powerpoint', 'microsoft powerpoint', 'ms powerpoint',
  'outlook', 'microsoft outlook',
  // Chat and meeting tools: everybody who has had a job has used one.
  'microsoft teams', 'ms teams', 'teams', 'slack', 'zoom', 'google meet', 'skype', 'webex', 'discord',
  'google workspace', 'g suite', 'gsuite', 'google suite', 'google docs', 'google slides',
  'windows', 'windows 10', 'windows 11', 'microsoft windows', 'macos', 'mac os', 'os x',
  'internet research', 'email', 'typing',
]);

/*
 * A posting's word for a family, and the skills that answer it.
 *
 * The one loosening of literal matching, and kept short so it stays one. A
 * posting that says "cloud" and nothing else is asking for AWS, Azure or GCP;
 * literal matching scored all three as unasked and ranked them behind whatever
 * else the person listed. Directional: "cloud" in a posting lifts AWS, AWS in a
 * posting does not lift "cloud". Only for ranking what is already theirs —
 * nothing here can put a skill on a resume that is not in their profile.
 */
const RELATED: Record<string, readonly string[]> = {
  cloud: ['aws', 'amazon web services', 'azure', 'microsoft azure', 'gcp', 'google cloud', 'google cloud platform'],
  containers: ['docker', 'kubernetes', 'k8s'],
  containerization: ['docker', 'kubernetes', 'k8s'],
  'ci/cd': ['github actions', 'jenkins', 'gitlab ci', 'circleci', 'azure devops'],
  'version control': ['git', 'github', 'gitlab'],
  'relational databases': ['postgresql', 'postgres', 'mysql', 'sql server', 'sqlite', 'oracle'],
  'test automation': ['pytest', 'jest', 'junit', 'selenium', 'cypress', 'playwright'],
  'machine learning': ['pytorch', 'tensorflow', 'scikit-learn', 'keras'],
  'data visualization': ['tableau', 'power bi', 'looker'],
  'data visualisation': ['tableau', 'power bi', 'looker'],
  spreadsheets: ['excel', 'microsoft excel', 'google sheets'],
};

/*
 * One thing, however it was spelled.
 *
 * Its own short table rather than the matcher's ALIASES, because those are
 * DIRECTIONAL — "generative ai" is satisfied by "llm" for matching a posting,
 * and treating that as sameness would merge two different skills into one.
 * Two terms are one here only when both are written in this table together,
 * or when they reduce to the same letters once case, punctuation, a ".js", a
 * vendor prefix, a version or a plural are taken off.
 */
const SAME: readonly (readonly string[])[] = [
  ['javascript', 'js'],
  ['postgresql', 'postgres', 'psql'],
  ['react', 'reactjs', 'react.js'],
  ['vue', 'vuejs', 'vue.js'],
  ['node.js', 'nodejs', 'node'],
  ['microsoft office', 'microsoft 365', 'office 365', 'ms office', 'microsoft office suite'],
  ['google cloud', 'gcp', 'google cloud platform'],
  ['aws', 'amazon web services'],
  ['kubernetes', 'k8s'],
  ['large language models', 'llms', 'llm', 'large language model'],
  ['artificial intelligence', 'ai'],
  ['machine learning', 'ml'],
  ['natural language processing', 'nlp'],
  ['visual studio code', 'vs code', 'vscode'],
  ['microsoft teams', 'ms teams'],
  ['microsoft word', 'ms word'],
  ['powerpoint', 'microsoft powerpoint', 'ms powerpoint'],
  ['ci/cd', 'ci cd', 'cicd'],
  ['rest api', 'rest apis', 'restful api', 'restful apis'],
];

/** Names that end in "js" as part of what they are called, not as a spelling. */
const NOT_A_SPELLING = new Set(['angularjs']);

/** Lower case, letters and digits only — and the two symbols that are part of names. */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9+#]/g, '');

/** The forms a term reduces to, for telling whether two are one thing. */
function formsOf(term: string): Set<string> {
  const base = withoutAside(term).trim().toLowerCase();
  const forms = new Set<string>([squash(base)]);
  /*
   * Only the vendors whose prefix is decoration. "Google Cloud" with the
   * vendor taken off is "cloud", which would merge with anything else called
   * cloud; "Microsoft Excel" is Excel and "Apache Kafka" is Kafka.
   */
  const vendor = /^(?:ms|microsoft|apache)\s+(.+)$/.exec(base);
  if (vendor) forms.add(squash(vendor[1]));
  const versioned = /^(.*?)[\s-]+\d+(?:\.\d+)*$/.exec(base);
  if (versioned && versioned[1].length >= 2) forms.add(squash(versioned[1]));
  if (base.length >= 4 && base.endsWith('s') && !base.endsWith('ss')) forms.add(squash(base.slice(0, -1)));
  /*
   * "React.js" is React — but not every ".js" is a spelling. AngularJS and
   * Angular are different frameworks, and somebody who lists both has used
   * both.
   */
  const js = /^(.{2,}?)\.?js$/.exec(squash(base));
  if (js && base !== 'js' && !NOT_A_SPELLING.has(squash(base))) forms.add(js[1]);
  for (const group of SAME) if (group.some((g) => squash(g) === squash(base))) for (const g of group) forms.add(squash(g));
  forms.delete('');
  return forms;
}

const keyOf = (term: string) => withoutAside(term).trim().toLowerCase();

/** A term that reads as a sentence rather than a skill. */
function isSentence(term: string): boolean {
  const base = withoutAside(term).trim();
  return base.split(/\s+/).length > 5 || base.length > 45;
}

interface Term {
  text: string;
  group: number;
  index: number;
  asked: boolean;
  backed: boolean;
  forms: Set<string>;
}

export function skillsFor(input: SkillsInput): SkillsChoice {
  const omitted: Record<Omission, string[]> = {
    assistant: [], filler: [], sentence: [], duplicate: [], removed: [], room: [],
  };
  const posting = input.posting ?? '';
  const named = (term: string) =>
    posting.trim() !== '' && waysOfWriting(withoutAside(term)).some((way) => patternFor(way).test(posting));
  /*
   * Whether the posting names this exact thing — for letting filler or an
   * assistant through, which needs more than the ranking does.
   *
   * The ordinary test strips a vendor prefix, so "Microsoft Teams" is also
   * written "teams" — and a posting that says "work across teams" then
   * counted as asking for Microsoft Teams, which printed on a real Database
   * Analyst resume. To rescue a term from the filler list, the posting has to
   * say it: the full name, or a spelling listed with it in SAME.
   */
  const strictlyNamed = (term: string) => {
    if (!posting.trim()) return false;
    const base = withoutAside(term).trim().toLowerCase();
    const spellings = [base, ...(SAME.find((g) => g.includes(base)) ?? [])];
    return spellings.some((way) => patternFor(way).test(posting));
  };
  const related = (term: string) => {
    if (!posting.trim()) return false;
    const ways = new Set(waysOfWriting(withoutAside(term)));
    return Object.entries(RELATED).some(
      ([family, members]) => patternFor(family).test(posting) && members.some((m) => ways.has(m)),
    );
  };
  const backed = (term: string) =>
    input.resumeText.trim() !== '' &&
    waysOfWriting(withoutAside(term)).some((way) => patternFor(way).test(input.resumeText));

  const keep = new Set((input.keep ?? []).map(keyOf));
  const drop = new Set((input.drop ?? []).map(keyOf));
  const lead = (input.lead ?? []).map(keyOf);

  // Their groups, headings and terms, in their order.
  const groups = input.groups
    .map((g) => ({ category: g.category.trim() || 'Skills', terms: splitTerms(g.items ?? '') }))
    .filter((g) => g.terms.length);

  /*
   * A whole line they asked to keep.
   *
   * A rule can name a heading — "always include my Testing & QA line" — and
   * a pin then carries the heading, not a term. Matched on terms alone, the
   * line could be left off for lack of room and the promise would be broken
   * with nothing saying so. A kept heading opens its line, and its terms are
   * treated as asked for, so they fill it ahead of everything unasked.
   */
  const keptGroups = new Set(groups.map((g, i) => (keep.has(keyOf(g.category)) ? i : -1)).filter((i) => i >= 0));

  const candidates: Term[] = [];
  const taken: Term[] = [];
  let available = 0;

  groups.forEach((group, gi) => {
    group.terms.forEach((text, ti) => {
      available += 1;
      const key = keyOf(text);
      const asked = named(text);
      const wanted = keep.has(key);

      if (drop.has(key) && !wanted) return void omitted.removed.push(text);
      if (!strictlyNamed(text) && !wanted) {
        if (ASSISTANTS.has(key)) return void omitted.assistant.push(text);
        if (FILLER.has(key)) return void omitted.filler.push(text);
      }
      if (!asked && !wanted) {
        if (isSentence(text)) return void omitted.sentence.push(text);
      }

      const forms = formsOf(text);
      // One spelling of each thing: the first they listed wins.
      if (taken.some((t) => [...forms].some((f) => t.forms.has(f)))) return void omitted.duplicate.push(text);

      const term: Term = {
        text,
        group: gi,
        index: ti,
        asked: asked || related(text) || keptGroups.has(gi),
        backed: backed(text),
        forms,
      };
      taken.push(term);
      candidates.push(term);
    });
  });

  /*
   * The order terms are picked in, within whatever room a phase has.
   *
   * Asked for by the posting first, then backed by something on this page,
   * then their own order — group by group, item by item — which is the only
   * signal there is for "strongest". The Technical Skills page says so, so it
   * is a choice they make on purpose rather than one the app pretends to infer.
   */
  const leadRank = (t: Term) => {
    const at = lead.indexOf(keyOf(t.text));
    return at === -1 ? Number.POSITIVE_INFINITY : at;
  };
  const score = (t: Term) => (keep.has(keyOf(t.text)) ? 3 : t.asked ? 2 : t.backed ? 1 : 0);
  const byRank = (a: Term, b: Term) =>
    leadRank(a) - leadRank(b) || score(b) - score(a) || a.group - b.group || a.index - b.index;
  const ranked = [...candidates].sort(byRank);

  /*
   * Which lines print.
   *
   * Their first group, always. Then the groups this posting asked about, most
   * asked first. Then their remaining groups in THEIR order. A line a rule or
   * the change box asked for is on regardless.
   *
   * This used to be decided by ranking alone, and the posting's groups took
   * every line. A Database Analyst posting that asked for "database design"
   * and "data integration" — never the word SQL — printed 24 skills across
   * three lines with no Languages line at all: no Python, no SQL, no Java, on
   * the resume of somebody who lists Languages first. A person's first group
   * is their own statement of what they lead with; a posting not saying its
   * words is not a reason to hide it.
   */
  const present = [...new Set(candidates.map((t) => t.group))].sort((a, b) => a - b);
  const askedIn = (g: number) => candidates.filter((t) => t.group === g && t.asked).length;
  const lines: number[] = [];
  const openLine = (g: number) => {
    if (!lines.includes(g)) lines.push(g);
  };
  for (const g of present) if (keptGroups.has(g) || candidates.some((t) => t.group === g && keep.has(keyOf(t.text)))) openLine(g);
  // Only when there are at least two lines: with one, the posting's group
  // would have nowhere to go, and a single line should be the one it asked for.
  if (present.length && input.cap.lines >= 2) openLine(present[0]);
  for (const g of present.filter((g) => askedIn(g) > 0).sort((a, b) => askedIn(b) - askedIn(a) || a - b)) {
    if (lines.length < input.cap.lines) openLine(g);
  }
  for (const g of present) if (lines.length < input.cap.lines) openLine(g);

  /*
   * How much of each line is spoken for before anything else.
   *
   * A few of each line's own first items — the asked ones lead — so a line is
   * never a heading over a single skill and no line is starved by another.
   * Scaled down when their cap is small, so four lines on a twelve-term cap
   * still share the room rather than the first two taking it.
   */
  const share = Math.max(1, Math.min(4, Math.floor(input.cap.terms / Math.max(1, lines.length))));
  const perLine = Math.ceil(input.cap.terms / Math.max(1, input.cap.lines)) + 2;
  const chosen: Term[] = [];
  const counted = () => chosen.filter((t) => !keep.has(keyOf(t.text))).length;
  const onLine = (g: number) => chosen.filter((t) => t.group === g).length;
  const take = (t: Term) => {
    if (!chosen.includes(t)) chosen.push(t);
  };

  // What a rule or the change box asked for goes on, cap or no cap.
  for (const t of ranked) if (lines.includes(t.group) && keep.has(keyOf(t.text))) take(t);

  // Each line's share: its asked items first, then its own first-listed ones.
  for (const g of lines) {
    const own = candidates
      .filter((t) => t.group === g && !chosen.includes(t))
      /*
       * Their own first items, as listed — not "backed by the page" first.
       *
       * Ranking backed items ahead put Java and HTML/CSS on a Database
       * Analyst resume and left SQL off: their bullets say "PostgreSQL", never
       * the bare word, so SQL counted as unbacked and lost its place in the
       * line it was fourth in. Their order is their own statement of what
       * matters; "backed" is a literal word search, and it only gets to rank
       * the tail.
       */
      .sort((a, b) => leadRank(a) - leadRank(b) || Number(b.asked) - Number(a.asked) || a.index - b.index);
    for (const t of own) {
      if (onLine(g) >= share || counted() >= input.cap.terms) break;
      take(t);
    }
  }

  // Then everything else the posting asked for, wherever it sits.
  for (const t of ranked) {
    if (counted() >= input.cap.terms) break;
    if (!t.asked || chosen.includes(t) || !lines.includes(t.group)) continue;
    take(t);
  }

  /*
   * Then the unasked rest, in their order — backed by the page first, then
   * group by group as they listed them.
   *
   * Not only the groups the posting touched. Filling those first is what
   * starved a whole Languages line on a real resume; their own order is the
   * one statement of priority the app has, so it decides the tail.
   */
  /*
   * A line opened only so one of their top groups is represented gets its few
   * items and no more. Topping it up to a full line is how a trade desk
   * resume came to list eight frontend frameworks: the group came second in
   * their order, nothing on the posting asked for it, and the tail kept
   * filling it. Their first group and the groups the posting touched are the
   * ones the tail extends.
   */
  const extendable = (g: number) => g === present[0] || askedIn(g) > 0 || keptGroups.has(g);
  for (const t of ranked) {
    if (counted() >= input.cap.terms) break;
    if (chosen.includes(t) || !lines.includes(t.group)) continue;
    if (!t.asked && onLine(t.group) >= (extendable(t.group) ? perLine : share)) continue;
    take(t);
  }

  /*
   * No line for one skill nobody asked for — except their first line, which
   * is the one this whole arrangement exists to guarantee.
   */
  const guaranteed = input.cap.lines >= 2 ? present[0] : -1;
  for (const g of [...lines]) {
    const on = chosen.filter((t) => t.group === g);
    const lone = on.length === 1 && !on[0].asked && !keep.has(keyOf(on[0].text));
    if (lines.length > 1 && lone && g !== guaranteed) {
      chosen.splice(chosen.indexOf(on[0]), 1);
      lines.splice(lines.indexOf(g), 1);
    }
  }
  // The room that frees goes to lines already open, in the same order.
  for (const t of ranked) {
    if (counted() >= input.cap.terms) break;
    if (chosen.includes(t) || !lines.includes(t.group)) continue;
    if (!t.asked && onLine(t.group) >= (extendable(t.group) ? perLine : share)) continue;
    take(t);
  }
  for (const t of candidates) if (!chosen.includes(t)) omitted.room.push(t.text);
  const openGroups = lines.filter((g) => onLine(g) > 0);

  /*
   * Printed back in their groups.
   *
   * A group the posting asks most of goes first; otherwise their own order
   * stands. Within a group, what was asked for leads and the rest keep the
   * order they wrote it in.
   */
  /*
   * In THEIR order. Lines used to be printed most-asked first, which put a
   * person's first group at the bottom on any posting that did not name it —
   * the one line they had said leads. What the posting asked for still leads
   * within each line.
   */
  const groupOrder = [...openGroups].sort((a, b) => a - b);
  const skills: SkillGroup[] = groupOrder
    .map((g) => ({
      category: groups[g].category,
      items: chosen
        .filter((t) => t.group === g)
        .sort((a, b) => leadRank(a) - leadRank(b) || Number(b.asked) - Number(a.asked) || a.index - b.index)
        .map((t) => t.text)
        .join(', '),
    }))
    .filter((g) => g.items);

  return { skills, printed: chosen.length, available, omitted, log: describe(chosen.length, available, omitted) };
}

/** What happened, in two sentences at most, naming only what is worth naming. */
function describe(printed: number, available: number, omitted: Record<Omission, string[]>): string[] {
  if (!available) return [];
  const lines: string[] = [];
  if (printed < available) {
    lines.push(
      `Technical Skills: ${printed} of your ${available} skills — what this posting asks for first, then the ones you list first.`,
    );
  }
  const named = (list: string[], what: string) =>
    list.length ? `${list.slice(0, 4).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''} (${what})` : '';
  const left = [
    named(omitted.assistant, 'AI assistants'),
    named(omitted.filler, 'too general to help'),
    named(omitted.sentence, 'written as a sentence, not a skill name'),
  ].filter(Boolean);
  if (left.length) {
    lines.push(`Left out: ${left.join('; ')}. Ask for any of them in the change box and they go back on.`);
  }
  return lines;
}

/**
 * Everything on a resume except its skills, as one block of text.
 *
 * What "backed up" is measured against: a skill something on the page shows
 * being used. Skills are left out of it, or every skill would back itself.
 */
export function backingText(structure: {
  experience?: { title?: string; org?: string; bullets?: string[] }[];
  projects?: { name?: string; tech?: string; bullets?: string[] }[];
  education?: { degree?: string; bullets?: string[] }[];
}): string {
  return [
    ...(structure.experience ?? []).flatMap((e) => [e.title ?? '', ...(e.bullets ?? [])]),
    ...(structure.projects ?? []).flatMap((p) => [p.name ?? '', p.tech ?? '', ...(p.bullets ?? [])]),
    ...(structure.education ?? []).flatMap((e) => [e.degree ?? '', ...(e.bullets ?? [])]),
  ]
    .filter(Boolean)
    .join(' \n ');
}

/** Whether a sentence names a skills heading, however "&" was written. */
function namesHeading(sentence: string, heading: string): boolean {
  const flat = (t: string) => ` ${t.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9+#]+/g, ' ').trim()} `;
  const h = flat(heading);
  return h.trim() !== '' && flat(sentence).includes(h);
}

/** Whether a sentence names a skill, in any of its spellings. */
function namesTerm(sentence: string, term: string): boolean {
  return waysOfWriting(withoutAside(term)).some((way) => patternFor(way).test(sentence));
}

/**
 * What an edit did to the skills that the person actually asked for.
 *
 * The diff between the page before and the page after, filtered to what the
 * sentence NAMED — a skill, or the heading it sits under. Everything else
 * that moved is the model's side effect or the app's own cap making room, and
 * recording those as the person's choices would have the next tailor keep a
 * skill off forever because a line was trimmed once. "Take Python off" names
 * Python; "replace my Frontend line with my Testing & QA line" names both
 * headings, so every term under each is recorded.
 *
 * Order is recorded only when the sentence talks about order, and only for
 * terms it named that now lead their line.
 */
export function skillChanges(
  before: readonly SkillGroup[],
  after: readonly SkillGroup[],
  instruction: string,
): { keep: string[]; drop: string[]; lead: string[] } {
  const listed = (groups: readonly SkillGroup[]) =>
    groups.flatMap((g) => splitTerms(g.items ?? '').map((text, index) => ({ text, index, heading: g.category ?? '' })));
  const was = listed(before);
  const now = listed(after);
  const same = (a: string, b: string) => [...formsOf(a)].some((f) => formsOf(b).has(f));
  const asked = (t: { text: string; heading: string }) =>
    namesTerm(instruction, t.text) || namesHeading(instruction, t.heading);

  const keep = now.filter((t) => !was.some((w) => same(w.text, t.text)) && asked(t)).map((t) => t.text);
  const drop = was.filter((t) => !now.some((n) => same(n.text, t.text)) && asked(t)).map((t) => t.text);
  const ordering = /\b(first|lead|leading|top|front|before|above|start|reorder|order|move\w*|priorit\w*)\b/i.test(instruction);
  const lead = ordering
    ? now
        .filter((t) => t.index === 0 && namesTerm(instruction, t.text))
        .filter((t) => !was.some((w) => w.index === 0 && same(w.text, t.text)))
        .map((t) => t.text)
    : [];
  return { keep, drop, lead };
}
