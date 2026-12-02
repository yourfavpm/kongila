import test from 'node:test';
import assert from 'node:assert/strict';
import { storedFileProblem } from './storagePaths.ts';

const BASE = 'https://abc.supabase.co/storage/v1/object';
const mine = [{ bucket: 'documents', prefixes: ['talent-1', 'user-1'] }];

test('a file in your own folder is fine, public or signed form', () => {
  assert.equal(storedFileProblem(`${BASE}/public/documents/talent-1/cv.pdf`, mine), null);
  assert.equal(storedFileProblem(`${BASE}/sign/documents/user-1/cv.pdf?token=x`, mine), null);
});

test('someone else\'s file is refused', () => {
  assert.notEqual(storedFileProblem(`${BASE}/public/documents/talent-2/passport.pdf`, mine), null);
});

test('a folder whose name merely starts with yours is refused', () => {
  assert.notEqual(storedFileProblem(`${BASE}/public/documents/talent-10/passport.pdf`, mine), null);
});

test('the right folder in the wrong bucket is refused', () => {
  assert.notEqual(storedFileProblem(`${BASE}/public/contract-files/talent-1/x.pdf`, mine), null);
});

test('walking out of your folder is refused', () => {
  assert.notEqual(storedFileProblem(`${BASE}/public/documents/talent-1/../talent-2/x.pdf`, mine), null);
  assert.notEqual(storedFileProblem(`${BASE}/public/documents/talent-1/%2e%2e/talent-2/x.pdf`, mine), null);
});

test('no file, or a link that is not our storage, is left alone', () => {
  assert.equal(storedFileProblem(null, mine), null);
  assert.equal(storedFileProblem('', mine), null);
  assert.equal(storedFileProblem('https://behance.net/someone', mine), null);
});

test('an empty prefix never matches everything', () => {
  assert.notEqual(storedFileProblem(`${BASE}/public/documents/talent-2/x.pdf`, [{ bucket: 'documents', prefixes: [''] }]), null);
});
