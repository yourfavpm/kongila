import test from 'node:test';
import assert from 'node:assert/strict';
import { secretsMatch, bearerFrom } from './secrets.ts';

test('the right secret matches, a wrong or partial one does not', () => {
  assert.equal(secretsMatch('s3cret-value', 's3cret-value'), true);
  assert.equal(secretsMatch('s3cret-valuX', 's3cret-value'), false);
  assert.equal(secretsMatch('s3cret', 's3cret-value'), false);
});

test('an unset secret never opens anything', () => {
  assert.equal(secretsMatch('', ''), false);
  assert.equal(secretsMatch('anything', undefined), false);
  assert.equal(secretsMatch(undefined, 'x'), false);
});

test('a header given twice uses the first value', () => {
  assert.equal(secretsMatch(['abc', 'zzz'], 'abc'), true);
});

test('bearer tokens are read from the header', () => {
  assert.equal(bearerFrom('Bearer abc'), 'abc');
  assert.equal(bearerFrom('bearer  abc '), 'abc');
  assert.equal(bearerFrom('Basic abc'), null);
  assert.equal(bearerFrom(undefined), null);
});
