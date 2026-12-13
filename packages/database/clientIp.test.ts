import test from 'node:test';
import assert from 'node:assert/strict';
import { clientIpFrom } from './clientIp.ts';

const req = (peer: string, headers: Record<string, any> = {}) => ({ socket: { remoteAddress: peer }, headers });

test('a client talking to us directly cannot choose its own address', () => {
  assert.equal(clientIpFrom(req('203.0.113.9', { 'x-real-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' }), [], false), '203.0.113.9');
});

test('behind nginx on the same machine, X-Real-IP is used', () => {
  assert.equal(clientIpFrom(req('127.0.0.1', { 'x-real-ip': '198.51.100.7' }), []), '198.51.100.7');
  assert.equal(clientIpFrom(req('::ffff:127.0.0.1', { 'x-real-ip': '198.51.100.7' }), []), '198.51.100.7');
});

test('behind the proxy without X-Real-IP, the entry our proxy appended wins, not the one the client wrote', () => {
  assert.equal(clientIpFrom(req('::1', { 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }), []), '198.51.100.7');
});

test('an extra trusted proxy can be named', () => {
  assert.equal(clientIpFrom(req('10.0.0.5', { 'x-real-ip': '198.51.100.7' }), ['10.0.0.5']), '198.51.100.7');
  assert.equal(clientIpFrom(req('10.0.0.6', { 'x-real-ip': '198.51.100.7' }), ['10.0.0.5'], false), '10.0.0.6');
});

test('nothing to go on gives null', () => {
  assert.equal(clientIpFrom({ headers: {} } as any, []), null);
});

test('on Vercel, the edge-supplied address is used', () => {
  assert.equal(clientIpFrom(req('10.1.2.3', { 'x-real-ip': '198.51.100.7' }), [], true), '198.51.100.7');
});
