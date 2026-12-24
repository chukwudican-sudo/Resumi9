import assert from 'node:assert/strict';
import test from 'node:test';
import { filledLine, withProfileBullets } from './bulletFloor';
import type { ResumeStructure } from './types';

/**
 * The last floor under an entry with nothing beneath it.
 *
 * `withRestored` catches the case where the app kept a copy. This catches the
 * other one, which a real log shows end to end:
 *
 *   You asked: "Give the Resumi project 2 bullets from my profile: …"
 *   Removed 2 bullets that were not based on anything in the previous version.
 *   Resumi had nothing left under it afterwards, so it was taken off rather
 *   than printed as a heading over nothing.
 *
 * The person asked for bullets FROM THEIR PROFILE and the app deleted them for
 * not being in the previous version, then deleted the entry for being empty.
 */

const PROFILE: ResumeStructure = {
  name: 'A Person',
  contact: { email: 'a@example.com' },
  education: [{ school: 'A University', location: 'Oshawa, ON', degree: 'BEng', dates: '2023 – 2028', bullets: ['coursework'] }],
  experience: [
    { title: 'Engineer', org: 'Droady', location: 'SF', dates: '2025 – 2026', bullets: ['shipped a thing', 'and another'] },
    { title: 'Operations', org: 'WesternBell International Ltd.', location: 'PH', dates: '2024 – 2025', bullets: ['built the site'] },
  ],
  projects: [
    { name: 'LedgerFlow', tech: 'Java, Kafka', dates: '2026', bullets: ['a double-entry ledger', 'and chaos mode'] },
  ],
  skills: [{ category: 'Languages', items: 'Java' }],
};

const page = (over: Partial<ResumeStructure>): ResumeStructure => ({ ...PROFILE, ...over });

test('an entry with no bullets gets its own lines from the profile', () => {
  const { structure, filled } = withProfileBullets(
    page({ projects: [{ name: 'LedgerFlow', tech: 'Java, Kafka', dates: '2026', bullets: [] }] }),
    PROFILE,
  );
  assert.deepEqual(structure.projects[0].bullets, ['a double-entry ledger', 'and chaos mode']);
  assert.deepEqual(filled, ['LedgerFlow']);
});

test('a job with no bullets is filled too', () => {
  const { structure, filled } = withProfileBullets(
    page({ experience: [{ title: 'Operations', org: 'WesternBell International Ltd.', location: 'PH', dates: '2024 – 2025', bullets: [] }] }),
    PROFILE,
  );
  assert.deepEqual(structure.experience[0].bullets, ['built the site']);
  assert.deepEqual(filled, ['WesternBell International Ltd.']);
});

test('an entry that has even one bullet is left alone', () => {
  /*
   * The half that keeps this honest. An entry the model gave one bullet is an
   * edit; topping it up from the profile would be the app adding claims
   * nobody asked for — the exact thing the honesty check exists to stop.
   */
  const { structure, filled } = withProfileBullets(
    page({ projects: [{ name: 'LedgerFlow', tech: 'Java', dates: '2026', bullets: ['just the one'] }] }),
    PROFILE,
  );
  assert.deepEqual(structure.projects[0].bullets, ['just the one']);
  assert.deepEqual(filled, []);
});

test('an entry the profile has never heard of stays empty', () => {
  // Guessing at the contents of an entry the app knows nothing about is the
  // one thing this must never do.
  const { structure, filled } = withProfileBullets(
    page({ projects: [{ name: 'Something New', tech: '', dates: '', bullets: [] }] }),
    PROFILE,
  );
  assert.deepEqual(structure.projects[0].bullets, []);
  assert.deepEqual(filled, []);
});

test('a name is matched the way the guard matches one', () => {
  // Punctuation and case differ constantly between a profile and a tailored
  // page: "WesternBell International Ltd." against "westernbell international ltd".
  const { filled } = withProfileBullets(
    page({ experience: [{ title: 'Ops', org: 'westernbell international ltd', location: '', dates: '', bullets: [] }] }),
    PROFILE,
  );
  assert.deepEqual(filled, ['westernbell international ltd']);
});

test('bullets that are only whitespace count as none', () => {
  const { structure } = withProfileBullets(
    page({ projects: [{ name: 'LedgerFlow', tech: 'Java', dates: '2026', bullets: ['', '   '] }] }),
    PROFILE,
  );
  assert.deepEqual(structure.projects[0].bullets, ['a double-entry ledger', 'and chaos mode']);
});

test('no profile means nothing is invented', () => {
  const given = page({ projects: [{ name: 'LedgerFlow', tech: '', dates: '', bullets: [] }] });
  const { structure, filled } = withProfileBullets(given, null);
  assert.equal(structure, given, 'handed straight back');
  assert.deepEqual(filled, []);
});

test('education gets the same floor as the other two', () => {
  // It did not, once, and that is what cost a real coursework line.
  const { structure } = withProfileBullets(
    page({ education: [{ school: 'A University', location: 'Oshawa, ON', degree: 'BEng', dates: '2023 – 2028', bullets: [] }] }),
    PROFILE,
  );
  assert.deepEqual(structure.education[0].bullets, ['coursework']);
});

test('the change log says whose wording it is', () => {
  const line = filledLine(['LedgerFlow']);
  assert.match(line, /LedgerFlow/);
  assert.match(line, /from your profile/);
  assert.match(line, /unedited/);
});
