import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { batches, safeRoot } from './backup';

/**
 * The two properties of the backup that are not allowed to regress.
 *
 * The rest of it proves itself every run: it loads the whole backup into a
 * temporary schema and compares it to live. What that cannot catch is where
 * the files were written, and that is the one mistake with no undo.
 */

// ── never inside a public repository ──────────────────────────────────────

test('a backup is refused anywhere inside the repository', () => {
  /*
   * Resumi9 is PUBLIC. A dump of this database in the working tree is one
   * `git add -A` from thirty people's work history being on the open
   * internet permanently, and unlike every other mistake in this codebase
   * that one cannot be taken back.
   */
  const repo = '/Users/someone/code/resumi';
  for (const attempt of [repo, `${repo}/backups`, `${repo}/scripts/../dumps`, `${repo}/a/b/c`]) {
    assert.throws(() => safeRoot(attempt, repo), /PUBLIC/, `should have refused ${attempt}`);
  }
});

test('a path that merely looks similar is allowed', () => {
  // `/Users/someone/code/resumi-backups` starts with the repo's path as a
  // STRING but is not inside it. Comparing text rather than path segments
  // would refuse a perfectly good directory.
  const repo = '/Users/someone/code/resumi';
  assert.equal(safeRoot(`${repo}-backups`, repo), `${repo}-backups`);
  assert.equal(safeRoot('/Users/someone/elsewhere', repo), '/Users/someone/elsewhere');
});

test('the default is outside the repository, whatever the repository is', () => {
  assert.equal(safeRoot(undefined, '/Users/someone/code/resumi'), path.join(os.homedir(), 'resumi9-backups'));
});

// ── batched by size, because the tables are nothing alike ─────────────────

test('batches never exceed the byte limit, and lose nothing', () => {
  const lines = ['a'.repeat(400), 'b'.repeat(400), 'c'.repeat(400), 'd'.repeat(10)];
  const grouped = [...batches(lines, 1000)];
  assert.deepEqual(grouped.flat(), lines, 'every line must survive');
  for (const group of grouped) {
    assert.ok(group.join(',').length <= 1000 || group.length === 1, 'over the limit with room to split');
  }
});

test('one line larger than the whole limit still goes, alone', () => {
  // A single resume can be bigger than the batch size. Dropping it, or
  // looping forever on it, are both worse than one oversized statement.
  const huge = 'x'.repeat(5000);
  assert.deepEqual([...batches([huge, 'short'], 1000)], [[huge], ['short']]);
});

test('no lines means no statements', () => {
  assert.deepEqual([...batches([], 1000)], []);
});
