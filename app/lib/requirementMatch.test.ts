import assert from 'node:assert';
import test from 'node:test';
import { gapsAfterEdit, matchRequirements, narrowGaps, patternFor, rescore, waysOfWriting } from './requirementMatch';
import type { ResumeStructure } from './types';

function resume(over: Partial<ResumeStructure> = {}): ResumeStructure {
  return {
    name: 'Chukwudi Alex',
    contact: { email: 'chukwudi.can@gmail.com' },
    education: [],
    experience: [
      {
        title: 'Software Engineer',
        org: 'Droady',
        location: 'Toronto, ON',
        dates: 'Nov 2025 – May 2026',
        bullets: ['Built data visualisation dashboards over REST APIs', 'Wrote statistical modelling notebooks'],
      },
    ],
    projects: [{ name: 'FraudWatch', tech: 'Python, PowerBI', dates: 'May 2026', bullets: ['Anomaly detection pipeline'] }],
    skills: [
      { category: 'Languages', items: 'JavaScript, TypeScript, Python, SQL, C++, HTML/CSS' },
      { category: 'AI & Data', items: 'LLM/AI API Integration, Prompt Engineering' },
      { category: 'Tools', items: 'MS Excel, PostgreSQL' },
    ],
    ...over,
  };
}

const found = (requirement: string, r: ResumeStructure = resume()) =>
  matchRequirements(r, [requirement]).have.length === 1;

// ── The case that prompted the aliases ─────────────────────────────────────

test('generative AI is satisfied by LLM work', () => {
  // The real profile says "LLM/AI API Integration" and never the words
  // "generative AI". A word-for-word check called that missing.
  assert.equal(found('generative ai'), true);
});

test('the reverse is not assumed: generative AI may not mean LLMs', () => {
  const r = resume({ skills: [{ category: 'AI', items: 'Generative AI' }] });
  assert.equal(found('llm', r), false);
});

// ── Where \b gets technical terms wrong ────────────────────────────────────

test('C++ is found, and the C inside it is not', () => {
  assert.equal(found('c++'), true);
  assert.equal(found('c'), false);
});

test('a one-letter term is not stretched into another word', () => {
  // With a plural allowed, "C" would find "CS", the degree.
  assert.equal(found('c', resume({ skills: [{ category: 'Study', items: 'CS' }] })), false);
});

// ── The three loosenings ───────────────────────────────────────────────────

test('spacing does not hide a tool', () => {
  assert.equal(found('power bi'), true); // written "PowerBI"
});

test('a hyphen the resume does not use is not a different word', () => {
  // "back-end development" asked for, "backend" written. The separator may be a
  // space, a hyphen, or nothing at all, in either direction.
  const r = resume({
    skills: [{ category: 'Engineering', items: 'Backend, Frontend, Full Stack' }],
  });
  assert.equal(found('back-end', r), true);
  assert.equal(found('front end', r), true);
  assert.equal(found('full-stack', r), true);
});

test('a vendor prefix is not part of the product', () => {
  assert.equal(found('ms excel'), true);
  assert.equal(found('excel'), true);
});

test('Canadian spelling on the resume meets American in the posting', () => {
  assert.equal(found('data visualization'), true);
  assert.equal(found('statistical modeling'), true);
});

test('a plural on the resume still counts', () => {
  assert.equal(found('rest api'), true); // written "REST APIs"
});

// ── What it must not claim ─────────────────────────────────────────────────

test('a related skill is not the skill', () => {
  assert.equal(found('tableau'), false); // Power BI is on it; Tableau is not
  assert.equal(found('sql', resume({ skills: [{ category: 'DB', items: 'PostgreSQL' }] })), false);
});

test('both lists keep the posting’s order', () => {
  const match = matchRequirements(resume(), ['tableau', 'python', 'word', 'sql']);
  assert.deepEqual(match.have, ['python', 'sql']);
  assert.deepEqual(match.missing, ['tableau', 'word']);
});

test('with no profile, nothing is found', () => {
  assert.deepEqual(matchRequirements(null, ['python']), { have: [], missing: ['python'] });
});

// ── after a hand edit ──────────────────────────────────────────────────────
//
// The review panel said 35/100 above "they ask for 13 things you have not
// mentioned", and neither moved no matter what was edited — so a resume could
// gain the exact tool a posting asked for and still be told it was missing.

test('a gap the edit closed stops being listed', () => {
  const carried = ['PyTorch', 'Kubernetes'];
  const edited = resume({
    skills: [{ category: 'AI & Data', items: 'PyTorch, Prompt Engineering' }],
  });
  const gaps = gapsAfterEdit(carried, edited, ['PyTorch', 'Kubernetes']);
  assert.deepEqual(gaps, ['Kubernetes']);
});

test('a gap the edit did not close stays listed', () => {
  assert.deepEqual(gapsAfterEdit(['Kubernetes'], resume(), ['Kubernetes']), ['Kubernetes']);
});

test('a requirement the edit deleted the evidence for is added', () => {
  // Python was in Languages; an edit took the whole skills group out.
  const stripped = resume({ skills: [], projects: [] });
  assert.ok(gapsAfterEdit([], stripped, ['Python']).includes('Python'));
});

test('the model’s own wording is kept rather than replaced', () => {
  const carried = ['Feature Engineering / Loss Function Design experience'];
  const gaps = gapsAfterEdit(carried, resume(), ['Feature Engineering']);
  assert.deepEqual(gaps, ['Feature Engineering / Loss Function Design experience']);
});

test('nothing is listed twice', () => {
  const gaps = gapsAfterEdit(['Kubernetes'], resume(), ['Kubernetes']);
  assert.equal(gaps.length, 1);
});

test('closing a gap moves the score up, opening one moves it back', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `req${i}`);
  assert.equal(rescore(35, ['a', 'b'], ['b'], twenty), 40);
  assert.equal(rescore(35, ['b'], ['a', 'b'], twenty), 30);
});

test('an edit that changed no requirement leaves the score alone', () => {
  assert.equal(rescore(35, ['a'], ['a'], ['x', 'y']), 35);
});

test('the score never leaves 0 to 100', () => {
  assert.equal(rescore(98, ['a', 'b', 'c'], [], ['x', 'y', 'z']), 100);
  assert.equal(rescore(2, [], ['a', 'b', 'c'], ['x', 'y', 'z']), 0);
});

test('a resume with no score to move keeps none', () => {
  assert.equal(rescore(null, ['a'], [], ['x']), null);
});

test('a posting with no requirements cannot move the score', () => {
  assert.equal(rescore(35, ['a'], [], []), 35);
});

/*
 * ---------------------------------------------------------------------------
 * The insights gap list.
 *
 * It listed 300+ missing skills across 306 postings, and a good share of them
 * were things the person had already said. Three separate causes, all visible
 * on screen and none of them in the SQL.
 * ---------------------------------------------------------------------------
 */

const gap = (requirement: string, demand = 2) => ({ requirement, demand });

test('a skill the person has, spelled their way, is not a gap', () => {
  /*
   * `haystack.includes(requirement)` is a substring test and it only works in
   * one direction. A posting asking for "Microsoft Excel" never matched a
   * profile saying "Excel", and "Nodejs" never matched "Node.js".
   */
  const haystack = 'Python, Node.js, React, Excel, Azure, Google Cloud, pytest';
  assert.deepEqual(narrowGaps([gap('nodejs')], haystack), []);
  assert.deepEqual(narrowGaps([gap('node.js')], haystack), []);
  assert.deepEqual(narrowGaps([gap('reactjs')], haystack), []);
  assert.deepEqual(narrowGaps([gap('microsoft excel')], haystack), []);
  assert.deepEqual(narrowGaps([gap('microsoft azure')], haystack), []);
  assert.deepEqual(narrowGaps([gap('gcp')], haystack), []);
});

test('a skill they really have not mentioned stays a gap', () => {
  // The list still has to be useful. Related is not the same as present:
  // PyTorch on the resume does not answer a posting asking for TensorFlow.
  const haystack = 'Python, PyTorch, pandas';
  assert.deepEqual(narrowGaps([gap('tensorflow', 7)], haystack), [{ requirement: 'tensorflow', demand: 7 }]);
  assert.deepEqual(narrowGaps([gap('kubernetes', 11)], haystack), [{ requirement: 'kubernetes', demand: 11 }]);
});

test('a requirement is not answered by a fragment of a longer word', () => {
  // The substring test fired on anything, anywhere. "R" is the one that shows
  // it: every haystack contains the letter r.
  assert.deepEqual(narrowGaps([gap('r', 9)], 'Ruby on Rails, PowerShell'), [{ requirement: 'r', demand: 9 }]);
  assert.deepEqual(narrowGaps([gap('go', 4)], 'MongoDB, Django'), [{ requirement: 'go', demand: 4 }]);
});

test('two spellings of one thing are one gap, at the larger demand', () => {
  /*
   * Counted per spelling in SQL, so "Azure" (22 postings) and "Microsoft
   * Azure" (7) arrived as two rows. On screen that is the same gap listed
   * twice with its weight split in half.
   */
  const merged = narrowGaps([gap('azure', 22), gap('microsoft azure', 7)], 'nothing here');
  assert.equal(merged.length, 1, JSON.stringify(merged));
  // The fuller spelling is the better label, and the demand is the larger of
  // the two rather than their sum — both may be counting the same posting.
  assert.deepEqual(merged, [{ requirement: 'microsoft azure', demand: 22 }]);
});

test('acronym and phrase are one gap too', () => {
  assert.deepEqual(
    narrowGaps([gap('gcp', 11), gap('google cloud', 2)], 'nothing here'),
    [{ requirement: 'google cloud', demand: 11 }],
  );
  assert.deepEqual(
    narrowGaps([gap('sdlc', 5), gap('software development life cycle', 3)], 'nothing here'),
    [{ requirement: 'software development life cycle', demand: 5 }],
  );
});

test('gaps come back most asked for first', () => {
  assert.deepEqual(
    narrowGaps([gap('jira', 18), gap('rust', 13), gap('aws', 31)], 'nothing here').map((g) => g.requirement),
    ['aws', 'jira', 'rust'],
  );
});

test('an empty profile makes everything a gap, and nothing throws', () => {
  assert.deepEqual(narrowGaps([gap('aws', 3)], ''), [{ requirement: 'aws', demand: 3 }]);
  assert.deepEqual(narrowGaps([], 'Python'), []);
});

test('a version on the end does not hide a skill', () => {
  /*
   * Nobody writes the version in a posting and plenty of people write it in a
   * profile, so the most specific thing somebody can say about a skill made it
   * invisible. Measured: a real AI Engineer posting asking for "c/c++", "llm"
   * and "rag" matched NOTHING on a project whose tech line reads "C++20, CUDA,
   * PyTorch, LangGraph, MCP, pgvector" — and `patternFor('c++')` matches
   * "c/c++" perfectly well. The version was the whole difference.
   */
  const posting = 'programming experience in python, java, javascript, node.js, go, c/c++, bash';
  const asks = (term: string) => waysOfWriting(term).some((way) => patternFor(way).test(posting));
  assert.ok(asks('C++20'), 'C++20 against a posting asking for c/c++');
  assert.ok(asks('Python 3'), 'Python 3 against a posting asking for python');
  assert.ok(asks('Java 17'), 'Java 17 against a posting asking for java');
  assert.ok(asks('Go 1.22'), 'Go 1.22 against a posting asking for go');
});

test('a name that merely ends in a number keeps its number', () => {
  /*
   * The whole difficulty. S3, EC2, ES6, log4j and SHA256 are names that happen
   * to end in digits, and stripping those turns "S3" into "s" — which then
   * matches the letter s anywhere on a page. So either a separator sits before
   * the digits ("Python 3") or the name ends in punctuation no identifier
   * would ("C++20", ".NET 6"). Everything else is left alone.
   */
  for (const term of ['S3', 'EC2', 'ES6', 'SHA256', 'log4j', 'HTTP2', 'OAuth2']) {
    assert.deepEqual(
      waysOfWriting(term),
      [term.toLowerCase()],
      `${term} should not be split from its number`,
    );
  }
});

test('stripping a version never invents a one-letter term', () => {
  // The failure mode worth naming: a bare letter matches almost any page.
  for (const term of ['C 11', 'R 4', 'G 2']) {
    assert.ok(
      !waysOfWriting(term).some((way) => way.length === 1),
      `${term} produced a single-letter way of writing it: ${JSON.stringify(waysOfWriting(term))}`,
    );
  }
});
