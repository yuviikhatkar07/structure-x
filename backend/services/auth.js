import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import { bus, HttpError } from '../bus.js';

/**
 * Single-operator authentication.
 *  - Credentials: AUTH_USERNAME + AUTH_PASSWORD env vars, or backend/data/auth.json created by `npm run set-password`
 *    (only a scrypt hash is stored, never the password).
 *  - Login creates a random server-side session; the browser holds it in an HttpOnly, SameSite=Lax cookie.
 *  - Sessions live in memory: a backend restart or logout signs the operator out (and closes their WebSocket).
 *  - Failed logins are rate-limited per IP.
 */
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');
export const COOKIE = 'stx_session';
const SESSION_MS = Math.max(1, Number(process.env.AUTH_SESSION_HOURS || 12)) * 3600_000;
const MAX_FAILS = 5;
const LOCK_MS = 60_000;

/* ---------------- password hashing ---------------- */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password, stored) {
  try {
    const [alg, saltHex, hashHex] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
const sameText = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

/* ---------------- credential store ---------------- */
let envCreds = null;
function loadCreds() {
  if (process.env.AUTH_USERNAME && process.env.AUTH_PASSWORD) {
    envCreds ??= { username: process.env.AUTH_USERNAME, passwordHash: hashPassword(process.env.AUTH_PASSWORD) };
    return envCreds;
  }
  try {
    const j = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (j.username && j.passwordHash) return j;
  } catch {
    /* not configured */
  }
  return null;
}
export const authConfigured = () => !!loadCreds();

export function setCredentials(username, password) {
  username = String(username || '').trim();
  if (username.length < 3) throw new Error('Username must be at least 3 characters');
  if (String(password || '').length < 8) throw new Error('Password must be at least 8 characters');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify({ username, passwordHash: hashPassword(password), updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  sessions.clear(); // new credentials: everyone signs in again
}

/* ---------------- sessions ---------------- */
const sessions = new Map(); // sha256(token) -> { username, exp }
const wsTickets = new Map(); // sha256(ticket) -> { sessionId, exp }
const WS_TICKET_MS = 30_000;
const idOf = (token) => crypto.createHash('sha256').update(token).digest('hex');
const sweep = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (v.exp < now) sessions.delete(k);
  for (const [k, v] of wsTickets) if (v.exp < now) wsTickets.delete(k);
}, 60_000);
sweep.unref();

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** Returns { id, username } for a valid session cookie on a Node request, else null. */
export function sessionFromReq(req) {
  const token = parseCookies(req.headers?.cookie)[COOKIE];
  if (!token) return null;
  const id = idOf(token);
  const s = sessions.get(id);
  if (!s || s.exp < Date.now()) {
    sessions.delete(id);
    return null;
  }
  return { id, username: s.username, exp: s.exp };
}
export const sessionValid = (id) => {
  const s = sessions.get(id);
  return !!s && s.exp >= Date.now();
};

/* ---------------- one-time WebSocket tickets ---------------- */

export function createWsTicket(req) {
  const session = sessionFromReq(req);
  if (!session) throw new HttpError(401, 'Please sign in', 'unauthorized');

  const ticket = crypto.randomBytes(32).toString('base64url');
  wsTickets.set(idOf(ticket), {
    sessionId: session.id,
    exp: Date.now() + WS_TICKET_MS,
  });

  return ticket;
}

export function consumeWsTicket(ticket) {
  if (typeof ticket !== 'string' || !ticket) return null;

  const id = idOf(ticket);
  const entry = wsTickets.get(id);

  // Delete before validating: every ticket can be attempted only once.
  wsTickets.delete(id);

  if (!entry || entry.exp < Date.now() || !sessionValid(entry.sessionId)) {
    return null;
  }

  return { id: entry.sessionId };
}

/* ---------------- login with rate limit ---------------- */
const fails = new Map(); // ip -> { n, until }
export function login(username, password, ip = 'unknown') {
  const creds = loadCreds();
  if (!creds) throw new HttpError(503, 'Login is not set up yet. On the computer running the backend run: npm run set-password', 'auth_not_configured');
  const f = fails.get(ip);
  if (f && f.until > Date.now()) throw new HttpError(429, `Too many failed attempts. Try again in ${Math.ceil((f.until - Date.now()) / 1000)} s.`, 'rate_limited');
  // Always run the password check so timing does not reveal whether the username exists.
  const passOk = verifyPassword(String(password ?? ''), creds.passwordHash);
  const userOk = sameText(String(username ?? '').trim(), creds.username);
  if (!(passOk && userOk)) {
    const expired = !f || (f.until > 0 && f.until <= Date.now()); // lockout finished => start counting again
    const n = (expired ? 0 : f.n) + 1;
    fails.set(ip, { n: n >= MAX_FAILS ? 0 : n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    throw new HttpError(401, 'Incorrect username or password', 'bad_credentials');
  }
  fails.delete(ip);
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(idOf(token), { username: creds.username, exp: Date.now() + SESSION_MS });
  return { token, username: creds.username, maxAgeSec: Math.floor(SESSION_MS / 1000) };
}

export function logout(req) {
  const s = sessionFromReq(req);
  if (s) {
    sessions.delete(s.id);
    bus.emit('logout', s.id); // WebSocket hub closes this operator's sockets
  }
}

export function cookieHeader(token, maxAgeSec, secure) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}
export const clearCookieHeader = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/* ---------------- express middleware ---------------- */
export function requireAuth(req, res, next) {
  if (sessionFromReq(req)) return next();
  res.status(401).json({ error: authConfigured() ? 'unauthorized' : 'auth_not_configured', message: 'Please sign in' });
}
