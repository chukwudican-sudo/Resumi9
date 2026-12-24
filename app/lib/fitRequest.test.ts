import assert from 'node:assert/strict';
import test from 'node:test';
import { fitLine, readFit } from './fitRequest';
import { fitToPages } from './fit';
import { pinEntry } from './pins';
import type { ResumeStructure } from './types';

/**
 * The button the app draws under a failing page rule.
 *
 * "Ask it to fix this — free" prefills exactly this sentence, and the edit
 * path could never carry it out: "cut" licenses no removal, so the guard put
 * back everything the model dropped and the person was told "Nothing was
 * changed — that instruction came back with no edit in it."
 */
test('the app’s own prefill is read', () => {
  // ruleCheck.ts builds this string. If its wording changes, this fails.
  assert.deepEqual(readFit('Cut it down to 1 page.'), { target: 1, only: true });
  assert.deepEqual(readFit('Cut it down to 2 pages.'), { target: 2, only: true });
});

test('the ordinary ways of asking for a length', () => {
  for (const said of [
    'Make it fit on one page',
    'make the resume fit on one page',
    'get it onto one page',
    'fit it on one page please',
    'squeeze it onto one page',
  ]) {
    assert.deepEqual(readFit(said), { target: 1, only: true }, said);
  }
  assert.deepEqual(readFit('shorten it to two pages'), { target: 2, only: true });
});

test('the count asked for, not the count reported', () => {
  /*
   * The app's own failure notice says how long the resume currently runs to,
   * so a person quoting it back is the expected case — and reading the first
   * number would refit a two-page resume to two pages and report success
   * having changed nothing.
   */
  assert.deepEqual(readFit('Still 2 pages. Make it fit on one page'), { target: 1, only: true });
  assert.deepEqual(readFit('Make it fit on one page, it is 2 pages now'), { target: 1, only: true });
});

test('naming anything else is not the app’s alone to do', () => {
  // The removal half of this is licensed by readInstruction, so it must go to
  // the ordinary path rather than being silently refitted.
  const it = readFit('Make the resume fit on one page by dropping the NeuralCore project');
  assert.equal(it?.target, 1);
  assert.equal(it?.only, false);
});

test('mentioning a length is not asking to change it', () => {
  for (const said of [
    'why is it two pages?',
    'it is two pages',
    'the one page rule',
    'shorten the Aegon bullets',
    'add my LedgerFlow project',
    '',
  ]) {
    assert.equal(readFit(said), null, said);
  }
});

// ── and that the app can actually do it ────────────────────────────────────

const RESUME: ResumeStructure = {
  name: 'A Person',
  contact: { email: 'a@example.com' },
  education: [{ school: 'A University', location: 'Oshawa, ON', degree: 'BEng', dates: '2023 – 2028', bullets: [] }],
  experience: [
    { title: 'Engineer', org: 'Droady', location: 'SF', dates: '2025 – 2026', bullets: ['one', 'two', 'three'] },
    { title: 'Analyst', org: 'Aegon', location: 'Oshawa', dates: '2024 – 2025', bullets: ['one', 'two', 'three'] },
  ],
  projects: [
    { name: 'MealApp', tech: 'React Native', dates: '2026', bullets: ['one', 'two', 'three'] },
    { name: 'NeuralCore', tech: 'PyTorch', dates: '2026', bullets: ['one', 'two', 'three'] },
    { name: 'FraudWatch', tech: 'Python', dates: '2026', bullets: ['one', 'two', 'three'] },
    { name: 'Rate Limit Lab', tech: 'Python', dates: '2026', bullets: ['one', 'two', 'three'] },
  ],
  skills: [{ category: 'Languages', items: 'Java, TypeScript' }],
};

/** A page per N lines; an entry costs two before any of its bullets. */
const byLines = (perPage: number) => async (structure: ResumeStructure) => {
  const lines = [...structure.experience, ...structure.projects].reduce(
    (n, entry) => n + 2 + (entry.bullets ?? []).length,
    0,
  );
  return Math.max(1, Math.ceil(lines / perPage));
};

test('a cut-to-fit request reaches the page count it asked for', async () => {
  const want = readFit('Cut it down to 1 page.');
  assert.ok(want);
  const out = await fitToPages(RESUME, {
    target: want.target,
    targetIsTheirs: true,
    cuts: [],
    posting: '',
    pinned: [],
    measure: byLines(20),
    affords: () => true,
  });
  assert.equal(out.pages, 1, 'the whole promise of the button');
  assert.ok(out.log.length, 'and it says what came off');
});

test('a cut-to-fit request will not spend what a rule pins', async () => {
  /*
   * "Respect the always-include rules" is the half that cannot be got wrong:
   * cutting into one is the app breaking a promise the person made it keep.
   */
  const pinned = [pinEntry('projects', 'NeuralCore'), pinEntry('experience', 'Droady')];
  const out = await fitToPages(RESUME, {
    target: 1,
    targetIsTheirs: true,
    cuts: [],
    posting: '',
    pinned,
    measure: byLines(10),
    affords: () => true,
  });
  assert.ok(
    out.structure.projects.some((p) => p.name === 'NeuralCore'),
    'a pinned project is still there',
  );
  assert.ok(
    out.structure.experience.some((e) => e.org === 'Droady'),
    'a pinned job is still there',
  );
});

test('the change log says who chose what went', () => {
  assert.match(fitLine(1), /one page/);
  assert.match(fitLine(2), /2 pages/);
  assert.match(fitLine(1), /rules pin/);
});

// ── the two halves that were out of step ───────────────────────────────────
//
// This is the test that would have caught the bug. `ruleCheck` writes the
// sentence the "Ask it to fix this — free" button puts in the box, and
// `readFit` is what has to understand it. They were written by different
// hands and nothing held them together: the button prefilled a sentence the
// edit path could not carry out, and the person was told "Nothing was changed
// — that instruction came back with no edit in it."
//
// Derived from runChecks rather than retyped, so rewording either side without
// the other fails here instead of in somebody's resume.

test('the sentence the page rule offers is a sentence the app can carry out', async () => {
  const { runChecks } = await import('./ruleCheck');

  for (const limit of [1, 2]) {
    const results = runChecks(
      RESUME,
      [{ id: 'r1', text: `Fit on ${limit} page`, check: { kind: 'max_pages', limit } }],
      // Measured longer than the rule allows, which is the failing case.
      { pages: limit + 1 },
    );

    const failed = results[0];
    assert.equal(failed.verdict, 'fail', `a ${limit + 1}-page resume fails a ${limit}-page rule`);
    assert.ok(failed.fix, 'and the button is offered');

    const read = readFit(failed.fix!);
    assert.ok(read, `readFit must understand "${failed.fix}"`);
    assert.equal(read.target, limit, 'and aim at the number the rule asked for');
    assert.equal(read.only, true, 'and be the app’s alone to do, so it costs no model call');
  }
});
