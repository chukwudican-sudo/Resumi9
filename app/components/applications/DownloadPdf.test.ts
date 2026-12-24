import assert from 'node:assert/strict';
import test from 'node:test';
import { buttonLabel } from './DownloadPdf';

/**
 * The button that sat on "Preparing…" until the page was reloaded.
 *
 * The PDF is built before anybody clicks, so the label reports whether it is
 * there yet. Nothing retried a failed prefetch and nothing said it had failed,
 * so one refused compile — the service busy, the burst limiter, a cold start —
 * left that word on the button for the rest of the session. A new version is
 * the likeliest moment for it, because the effect clears `ready` the instant
 * the version changes.
 */

const at = (over: Partial<Parameters<typeof buttonLabel>[0]>) =>
  buttonLabel({
    state: 'idle',
    applicationId: 'app_1',
    polishFirst: false,
    ready: false,
    gaveUp: false,
    ...over,
  });

test('a prefetch still in flight says so', () => {
  assert.equal(at({}), 'Preparing…');
});

test('a finished prefetch offers the download', () => {
  assert.equal(at({ ready: true }), 'Download PDF');
});

test('a prefetch that gave up stops claiming to be working', () => {
  // The bug. Pressing it now compiles on the click and reports the real
  // reason, which is strictly better than a word that never changes.
  assert.equal(at({ ready: false, gaveUp: true }), 'Download PDF');
});

test('a compile running on the click says Building', () => {
  assert.equal(at({ state: 'working' }), 'Building…');
  assert.equal(at({ state: 'working', gaveUp: true }), 'Building…');
  assert.equal(at({ state: 'working', ready: true }), 'Building…');
});

test('the master resume never claims to be preparing', () => {
  // Nothing is prefetched there: it may have to polish first, which costs two
  // model calls and is not something a page load should spend.
  assert.equal(at({ applicationId: undefined, polishFirst: true }), 'Download PDF');
  assert.equal(at({ applicationId: undefined }), 'Download PDF');
  assert.equal(at({ polishFirst: true }), 'Download PDF');
});
