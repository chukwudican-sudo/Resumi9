import assert from 'node:assert/strict';
import test from 'node:test';
import { earlierDiff, keepableGroups, savedState, withAddedTerm, type SkillGroup } from './SkillsSection';

/**
 * The line under the Save button, and the skill that arrives from Insights.
 *
 * Both were reported from real use. The first is the smaller bug and the worse
 * one: the line sat directly under a Save button and told people their saved
 * work was not saved, which is the one place a wrong answer costs an action.
 */

const g = (category: string, items: string): SkillGroup => ({ category, items });

test('a section saved last week does not read "Not saved yet"', () => {
  /*
   * The bug. `saved` was a boolean that began false and only ever went true by
   * saving in this session, so every reload reported the app's own memory as
   * the state of somebody's data.
   */
  const stored = [g('Languages', 'Python, TypeScript')];
  assert.equal(savedState({ rows: stored, stored, isSkills: true, pending: false }), 'Saved');
});

test('an unsaved edit says so', () => {
  assert.equal(
    savedState({
      rows: [g('Languages', 'Python, TypeScript, Rust')],
      stored: [g('Languages', 'Python, TypeScript')],
      isSkills: true,
      pending: false,
    }),
    'Not saved yet',
  );
});

test('a blank row waiting to be typed into is not an unsaved edit', () => {
  // Save drops the empty rows before writing, so the screen and the stored
  // copy differ by exactly that row on every single section.
  const stored = [g('Languages', 'Python')];
  assert.equal(
    savedState({ rows: [...stored, g('', '')], stored, isSkills: true, pending: false }),
    'Saved',
  );
});

test('a save in flight says Saving', () => {
  assert.equal(savedState({ rows: [g('A', 'b')], stored: [], isSkills: true, pending: true }), 'Saving…');
});

test('an empty section claims neither', () => {
  assert.equal(savedState({ rows: [g('', '')], stored: [], isSkills: true, pending: false }), '');
});

test('a non-skills section keeps a row with only a label', () => {
  // A language with no level is a real row — plenty of resumes list a language
  // and stop — where skills with no items is an empty heading.
  assert.deepEqual(keepableGroups([g('English', '')], false), [g('English', '')]);
  assert.deepEqual(keepableGroups([g('English', '')], true), []);
});

test('a skill arriving from Insights goes in the blank row', () => {
  assert.deepEqual(withAddedTerm([g('Languages', 'Python'), g('', '')], 'Kubernetes'), [
    g('Languages', 'Python'),
    g('', 'Kubernetes'),
  ]);
});

test('with no blank row it gets one of its own', () => {
  assert.deepEqual(withAddedTerm([g('Languages', 'Python')], 'Kubernetes'), [
    g('Languages', 'Python'),
    g('', 'Kubernetes'),
  ]);
});

test('a skill they already list is not added twice', () => {
  assert.equal(withAddedTerm([g('Cloud', 'Kubernetes, Docker')], 'Kubernetes'), null);
  assert.equal(withAddedTerm([g('Cloud', 'kubernetes')], 'Kubernetes'), null);
  // A bracketed gloss is not a different skill.
  assert.equal(withAddedTerm([g('Tools', 'GitHub Actions (CI/CD)')], 'GitHub Actions'), null);
});

test('an empty term changes nothing', () => {
  assert.equal(withAddedTerm([g('Languages', 'Python')], ''), null);
  assert.equal(withAddedTerm([g('Languages', 'Python')], '   '), null);
});

test('what a past polish changed is described in the person\'s terms', () => {
  const before = [
    g('Programming', 'Python, Uses Python for backend algorithm work, Go'),
    g('Web', 'React, React.js'),
  ];
  const now = [g('Languages', 'Python, Go'), g('Frontend', 'React')];
  const diff = earlierDiff(before, now);
  assert.deepEqual(diff.lost.sort(), ['React.js', 'Uses Python for backend algorithm work']);
  assert.deepEqual(diff.gained, []);
  assert.deepEqual(diff.headings, ['Programming', 'Web']);
  assert.deepEqual(diff.newHeadings, ['Languages', 'Frontend']);
});

test('the same list twice shows no change', () => {
  const list = [g('Languages', 'Python, Go')];
  assert.deepEqual(earlierDiff(list, list), { lost: [], gained: [], headings: [], newHeadings: [] });
});
