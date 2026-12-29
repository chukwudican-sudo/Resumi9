import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SKILLS_LINES,
  DEFAULT_SKILLS_TERMS,
  effectivePageLimit,
  pageLimitConflict,
  pageLimitWords,
  readPreferences,
  skillsCap,
} from './preferences';
import { DEFAULT_PAGE_TARGET, limitPhrase, type CheckableRule } from './rules';

const onePageRule: CheckableRule = { id: 'r', text: 'Keep the resume one page', check: { kind: 'max_pages', limit: 1 } };

test('nobody has chosen and no rule says: Resumi\'s default, labelled as Resumi\'s', () => {
  const limit = effectivePageLimit({}, []);
  assert.equal(limit.target, DEFAULT_PAGE_TARGET);
  assert.equal(limit.source, 'default');
  assert.equal(limit.theirs, false);
  assert.match(limitPhrase(limit.target, limit.theirs), /^Resumi keeps resumes to/);
});

test('a rule they already wrote is honoured until they choose in settings', () => {
  // Reading it any other way changes every resume of everybody who wrote
  // "keep it to one page" the day this ships, without a word to them.
  const limit = effectivePageLimit({}, [onePageRule]);
  assert.equal(limit.target, 1);
  assert.equal(limit.source, 'rule');
  assert.equal(pageLimitConflict(limit), false, 'the only thing setting it is not in conflict with anything');
});

test('once chosen in settings, settings decide — and a disagreeing rule is shown, not hidden', () => {
  const limit = effectivePageLimit({ pageLimit: 2 }, [onePageRule]);
  assert.equal(limit.target, 2);
  assert.equal(limit.source, 'setting');
  assert.equal(limit.ruleLimit, 1, 'the rule is still reported, so the account page can show it');
  assert.equal(pageLimitConflict(limit), true);
  assert.match(limitPhrase(limit.target, limit.theirs, 'setting'), /^your page limit is 2 pages$/);
});

test('a setting that agrees with the rule is not a conflict', () => {
  assert.equal(pageLimitConflict(effectivePageLimit({ pageLimit: 1 }, [onePageRule])), false);
});

test('choosing Resumi\'s default on purpose beats a rule, and says whose it is', () => {
  const limit = effectivePageLimit({ pageLimit: 'default' }, [onePageRule]);
  assert.equal(limit.target, DEFAULT_PAGE_TARGET);
  assert.equal(limit.source, 'default');
  assert.equal(limit.theirs, false);
  assert.equal(pageLimitConflict(limit), true);
});

test('no limit means no limit', () => {
  const limit = effectivePageLimit({ pageLimit: 'none' }, [onePageRule]);
  assert.equal(limit.none, true);
  assert.equal(limit.target, Number.POSITIVE_INFINITY);
  assert.ok(3 <= limit.target, 'a three-page resume is within it');
  assert.equal(pageLimitWords(limit.target), 'no page limit');
  assert.equal(limitPhrase(limit.target, true, 'setting'), 'you have no page limit');
});

test('anything stored that is not a real setting is treated as unset', () => {
  assert.deepEqual(readPreferences(null), {});
  assert.deepEqual(readPreferences('nonsense'), {});
  assert.deepEqual(readPreferences({ pageLimit: 7, skillsLines: 0, skillsTerms: 999 }), {});
  assert.deepEqual(readPreferences({ pageLimit: '1' }), {}, 'a string "1" is not the number 1');
  assert.deepEqual(readPreferences({ pageLimit: 1, skillsLines: 3, skillsTerms: 20 }), {
    pageLimit: 1,
    skillsLines: 3,
    skillsTerms: 20,
  });
});

test('the skills cap is Resumi\'s until they set one', () => {
  assert.deepEqual(skillsCap({}), { lines: DEFAULT_SKILLS_LINES, terms: DEFAULT_SKILLS_TERMS, theirs: false });
  assert.deepEqual(skillsCap({ skillsLines: 6 }), { lines: 6, terms: DEFAULT_SKILLS_TERMS, theirs: true });
});
