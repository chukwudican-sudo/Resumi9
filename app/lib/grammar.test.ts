import assert from 'node:assert/strict';
import test from 'node:test';
import { brokenJoin } from './grammar';

/**
 * Joins no English sentence has, and the ones that only look like them.
 *
 * Every sentence here is invented. The shapes come from real tailored bullets —
 * 20 of 1,026 rewrites printed in sixty days had one — but this repository is
 * public, so nobody's own sentence appears in it.
 */

test('a clause cut from between two joiners is caught', () => {
  assert.equal(brokenJoin('Enforced per-tenant data isolation and by designing a row-level schema'), 'and by');
  assert.equal(brokenJoin('Wrote an independent checker that and verifies four ledger invariants'), 'that and');
});

test('every class of broken join is caught', () => {
  const broken: [string, string][] = [
    ['Documented the the incident review for the platform team', 'the the'],
    ['Built a that schedules nightly backups across three regions', 'a that'],
    ['Shipped an in staging behind a feature flag', 'an in'],
    ['Logged the and fix in a written case study', 'the and'],
    ['Wrote three scripts to and flag stale records in the warehouse', 'to and'],
    ['Kept a shared board for and sprint tracking', 'for and'],
    ['Exposed results and via a documented REST endpoint', 'and via'],
    ['Aligned the roadmap and with each client\'s budget', 'and with'],
    ['Cut costs and or headcount across two quarters', 'and or'],
  ];
  for (const [sentence, pair] of broken) assert.equal(brokenJoin(sentence), pair, sentence);
});

test('parallel phrases are not broken', () => {
  // The same preposition opened a phrase earlier, so "and by" is parallel.
  assert.equal(brokenJoin('Cut latency by caching responses and by batching writes'), null);
  assert.equal(brokenJoin('Worked with engineers and with designers on the release'), null);
  assert.equal(brokenJoin('Wrote tests for the parser and for the scheduler'), null);
});

test('two prepositions sharing an object are not broken', () => {
  assert.equal(brokenJoin('Moved freight to and from the regional depot'), null);
  assert.equal(brokenJoin('Gave visibility into and control over the release train'), null);
});

test('set phrases after "and" are not broken', () => {
  // Found by running the check over 454 real profile bullets: the one
  // sentence of somebody's own writing it flagged had this shape.
  assert.equal(brokenJoin('Kept every group safe, organized and on schedule'), null);
  assert.equal(brokenJoin('Delivered the migration under budget and on time'), null);
  assert.equal(brokenJoin('Ran the service reliably and at scale'), null);
  assert.equal(brokenJoin('Got the numbers right by and large'), null);
});

test('ordinary sentences are left alone', () => {
  for (const sentence of [
    'Designed and built a booking flow that cut abandonment by a fifth',
    'Analyzed and visualized four years of sales data in Power BI',
    'Led a team of six and shipped the release two weeks early',
    'Built a cache that serves 40 stations from one query',
    'Migrated 2.1M rows to PostgreSQL without downtime',
  ]) {
    assert.equal(brokenJoin(sentence), null, sentence);
  }
});

test('punctuation between two words means they are not touching', () => {
  assert.equal(brokenJoin('Rebuilt the cache, and, by design, made it optional'), null);
});

test('empty input is not an error', () => {
  assert.equal(brokenJoin(''), null);
  assert.equal(brokenJoin(undefined as unknown as string), null);
});

test('a sentence ending on a word that needs something after it is caught', () => {
  // Invented, with the shape of a real one: the end of the sentence cut away.
  assert.equal(brokenJoin('Wrote an escaping function that closed an injection gap in the'), 'ends on "the"');
  assert.equal(brokenJoin('Kept a shared board for daily standups under a'), 'ends on "a"');
  assert.equal(brokenJoin('Worked alongside a small team, understanding and extending an'), 'ends on "an"');
  assert.equal(brokenJoin('Cut onboarding time for new hires and'), 'ends on "and"');
  // A preposition can end a sentence; these are fine.
  assert.equal(brokenJoin('Reported which features the model actually leaned on'), null);
  assert.equal(brokenJoin('Chose the queue the team already relied on'), null);
  assert.equal(brokenJoin('Moved every report into their'), 'ends on "their"');
});

test('a preposition or article straight before a comma is caught', () => {
  // The first item of a list cut out, leaving its preposition holding a comma.
  assert.equal(brokenJoin('Gates every release on, page fit and posting coverage'), 'on,');
  assert.equal(brokenJoin('Kept retention at 95% through, clear communication and follow-ups'), 'through,');
  assert.equal(brokenJoin('Worked alongside a small team of, from launch onward'), 'of,');
  assert.equal(brokenJoin('Designed it using an, schema-constrained approach'), 'an,');
});

test('a sentence that ends properly, or uses a comma properly, is left alone', () => {
  for (const sentence of [
    'Gates every release on honesty, page fit and posting coverage',
    'Shipped the release in two weeks, ahead of schedule.',
    'Wrote the runbook the team still uses.',
    'Cut costs by a third, mostly through caching',
    'Led onboarding for new hires in Toronto, Ottawa and Montreal',
  ]) {
    assert.equal(brokenJoin(sentence), null, sentence);
  }
});
