import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stx-auth-'));
delete process.env.AUTH_USERNAME;
delete process.env.AUTH_PASSWORD;

let a;
before(async () => {
  a = await import('../services/auth.js');
});
const req = (token) => ({ headers: { cookie: token ? `${a.COOKIE}=${encodeURIComponent(token)}` : '' } });

test('auth: not configured => login refused with a clear message, nobody is signed in', () => {
  assert.equal(a.authConfigured(), false);
  assert.throws(() => a.login('x', 'y', 'ip0'), (e) => e.status === 503 && e.code === 'auth_not_configured');
  assert.equal(a.sessionFromReq(req('anything')), null);
});

test('auth: password is stored hashed, rules enforced', () => {
  assert.throws(() => a.setCredentials('ab', 'longenough1'), /Username/);
  assert.throws(() => a.setCredentials('sam', 'short'), /Password/);
  a.setCredentials('sam', 'correct-horse-9');
  const file = fs.readFileSync(path.join(process.env.DATA_DIR, 'auth.json'), 'utf8');
  assert.ok(!file.includes('correct-horse-9'), 'plain password must never be written to disk');
  assert.ok(file.includes('scrypt$'));
  assert.equal(a.authConfigured(), true);
});

test('auth: only the right username AND password create a session; logout ends it', () => {
  assert.throws(() => a.login('sam', 'wrong', 'ip1'), (e) => e.status === 401);
  assert.throws(() => a.login('bob', 'correct-horse-9', 'ip1'), (e) => e.status === 401);
  const r = a.login('sam', 'correct-horse-9', 'ip1');
  assert.equal(r.username, 'sam');
  const s = a.sessionFromReq(req(r.token));
  assert.equal(s.username, 'sam');
  assert.equal(a.sessionFromReq(req('forged-token')), null);
  a.logout(req(r.token));
  assert.equal(a.sessionFromReq(req(r.token)), null);
});

test('auth: 5 bad attempts lock that IP, even for the right password; other IPs unaffected', () => {
  for (let i = 0; i < 5; i++) assert.throws(() => a.login('sam', 'bad', 'ip2'), (e) => e.status === 401);
  assert.throws(() => a.login('sam', 'correct-horse-9', 'ip2'), (e) => e.status === 429);
  assert.ok(a.login('sam', 'correct-horse-9', 'ip3').token);
});

test('auth: changing credentials signs everyone out', () => {
  const r = a.login('sam', 'correct-horse-9', 'ip4');
  assert.ok(a.sessionFromReq(req(r.token)));
  a.setCredentials('sam', 'another-pass-77');
  assert.equal(a.sessionFromReq(req(r.token)), null);
  assert.throws(() => a.login('sam', 'correct-horse-9', 'ip4'), (e) => e.status === 401);
  assert.ok(a.login('sam', 'another-pass-77', 'ip4').token);
});

test('auth: cookie is HttpOnly + SameSite, Secure only over https', () => {
  assert.match(a.cookieHeader('t', 60, false), /HttpOnly; SameSite=Lax; Max-Age=60$/);
  assert.match(a.cookieHeader('t', 60, true), /; Secure$/);
});
