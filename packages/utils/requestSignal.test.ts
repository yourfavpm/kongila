import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestSignal } from './requestSignal.ts';

test('forwards cancellation from the caller signal', () => {
  const source = new AbortController();
  const managed = createRequestSignal({ signal: source.signal, timeoutMs: 0 });
  source.abort(new Error('superseded'));
  assert.equal(managed.signal.aborted, true);
  assert.equal((managed.signal.reason as Error).message, 'superseded');
  managed.dispose();
});

test('applies the timeout even when the caller supplies a signal', async () => {
  const source = new AbortController();
  const managed = createRequestSignal({ signal: source.signal, timeoutMs: 5 });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(managed.signal.aborted, true);
  assert.match(String(managed.signal.reason), /timed out after 5 ms/);
  managed.dispose();
});

test('an already aborted caller signal stays aborted', () => {
  const source = new AbortController();
  source.abort('done');
  const managed = createRequestSignal({ signal: source.signal, timeoutMs: 0 });
  assert.equal(managed.signal.aborted, true);
  assert.equal(managed.signal.reason, 'done');
  managed.dispose();
});
