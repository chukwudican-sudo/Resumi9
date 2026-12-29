import assert from 'node:assert/strict';
import test from 'node:test';
import { instructBody, wideInstruction } from './ApplicationView';

/**
 * What the change box sends, and to which of the three paths behind it.
 *
 * Both bugs here were reported from real use and neither is visible in the
 * request it produces — the route accepts all three shapes, so a sentence sent
 * as the wrong one comes back as a plausible edit of the wrong thing. That is
 * why these are asserted on the body rather than on what appeared on screen.
 */

test('a typed instruction goes on its own', () => {
  assert.deepEqual(
    instructBody({ typed: 'Drop the Aegon job', prefilled: false }),
    { instruction: 'Drop the Aegon job' },
  );
});

test('an answer carries the question it answers', () => {
  assert.deepEqual(
    instructBody({
      asking: { instruction: 'Replace the Frontend line', question: 'Which line did you mean?' },
      typed: 'The Testing & QA one',
      prefilled: false,
    }),
    {
      instruction: 'Replace the Frontend line',
      question: 'Which line did you mean?',
      answer: 'The Testing & QA one',
    },
  );
});

test("the app's own sentence is never sent as an answer", () => {
  /*
   * The bug. A question survives a failed request on purpose, so a genuine
   * answer can be retried without retyping it — but the fix button under a
   * page warning puts the app's own sentence in the same box. Pressing it with
   * a question outstanding sent "Cut it down to 1 page" as the ANSWER to an
   * unrelated instruction, which takes it to the model instead of the free
   * page-fit path and spends an edit on something nobody asked for.
   */
  assert.deepEqual(
    instructBody({
      asking: { instruction: 'Replace the Frontend line', question: 'Which line did you mean?' },
      typed: 'Cut it down to 1 page.',
      prefilled: true,
    }),
    { instruction: 'Cut it down to 1 page.' },
  );
});

test('a wide re-run says so and carries nothing else', () => {
  assert.deepEqual(
    instructBody({
      again: { instruction: 'Shorten every bullet', wholeResume: true },
      asking: { instruction: 'Something else', question: 'Which one?' },
      typed: 'ignored',
      prefilled: false,
    }),
    { instruction: 'Shorten every bullet', wholeResume: true },
  );
});

test('"Apply to the whole resume" sends what is in the box', () => {
  /*
   * It sent the held instruction unconditionally. Somebody who read "kept
   * MealApp as it was", reworded their sentence and pressed the link got the
   * OLD sentence applied to the whole resume — the rewording discarded
   * silently, and an edit spent to discover it.
   */
  assert.equal(
    wideInstruction('Replace the Aegon job with my Resumi project', { instruction: 'Replace the Aegon job' }),
    'Replace the Aegon job with my Resumi project',
  );
});

test('an empty box still means the instruction it held', () => {
  assert.equal(wideInstruction('', { instruction: 'Replace the Aegon job' }), 'Replace the Aegon job');
  assert.equal(wideInstruction('   ', { instruction: 'Replace the Aegon job' }), 'Replace the Aegon job');
});
