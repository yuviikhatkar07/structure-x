import { Router } from 'express';
import { ah } from '../middleware/index.js';
import { HttpError } from '../bus.js';
import { authConfigured, clearCookieHeader, cookieHeader, createWsTicket, login, logout, sessionFromReq } from '../services/auth.js';

export const authRouter = Router();

authRouter.post('/ws-ticket', ah(async (req, res) => {
  const ticket = createWsTicket(req);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.json({ ticket });
}));

const isSecure = (req) => req.secure || req.get('x-forwarded-proto') === 'https';

authRouter.get('/me', (req, res) => {
  const s = sessionFromReq(req);
  res.json({ authenticated: !!s, username: s?.username ?? null, configured: authConfigured() });
});

authRouter.post('/login', ah(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) throw new HttpError(400, 'Enter username and password', 'bad_request');
  const r = login(username, password, req.ip || req.socket.remoteAddress);
  res.setHeader('Set-Cookie', cookieHeader(r.token, r.maxAgeSec, isSecure(req)));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ authenticated: true, username: r.username, configured: true });
}));

authRouter.post('/logout', (req, res) => {
  logout(req);
  res.setHeader('Set-Cookie', clearCookieHeader());
  res.json({ authenticated: false });
});
