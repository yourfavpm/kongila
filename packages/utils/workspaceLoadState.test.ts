import test from 'node:test';
import assert from 'node:assert/strict';
import { initialWorkspaceLoadState, isLatestRequest, workspaceLoadReducer } from './workspaceLoadState.ts';

test('a pending initial request remains loading until it resolves', async () => {
  let state = workspaceLoadReducer(initialWorkspaceLoadState, { type: 'start' });
  assert.equal(state.ready, false);
  assert.equal(state.hasData, false);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(state.error, null);
  state = workspaceLoadReducer(state, { type: 'success' });
  assert.equal(state.ready, true);
  assert.equal(state.hasData, true);
});

test('an empty successful response is loaded data, not a failure', () => {
  const loading = workspaceLoadReducer(initialWorkspaceLoadState, { type: 'start' });
  const loadedEmpty = workspaceLoadReducer(loading, { type: 'success' });
  assert.deepEqual(loadedEmpty, { ready: true, hasData: true, refreshing: false, error: null });
});

test('an actual initial failure ends loading and exposes retryable failure state', () => {
  const loading = workspaceLoadReducer(initialWorkspaceLoadState, { type: 'start' });
  const failed = workspaceLoadReducer(loading, { type: 'failure', error: 'Could not load workspace data.' });
  assert.equal(failed.ready, true);
  assert.equal(failed.hasData, false);
  assert.equal(failed.error, 'Could not load workspace data.');
});

test('background refresh retains existing data through a failure and can retry', () => {
  const loaded = workspaceLoadReducer(initialWorkspaceLoadState, { type: 'success' });
  const refreshing = workspaceLoadReducer(loaded, { type: 'start' });
  assert.equal(refreshing.ready, true);
  assert.equal(refreshing.hasData, true);
  assert.equal(refreshing.refreshing, true);
  const failed = workspaceLoadReducer(refreshing, { type: 'failure', error: 'Refresh failed.' });
  assert.equal(failed.hasData, true);
  const retry = workspaceLoadReducer(failed, { type: 'start' });
  assert.equal(retry.hasData, true);
  assert.equal(retry.refreshing, true);
  assert.equal(retry.error, null);
});

test('a response from an older concurrent request cannot replace the latest response', () => {
  assert.equal(isLatestRequest(8, 7), false);
  assert.equal(isLatestRequest(8, 8), true);
});
