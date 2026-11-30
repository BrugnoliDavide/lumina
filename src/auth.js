import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import { parseCookies, setCookie, sha256, HttpError } from './util.js';

const SESSION_COOKIE = 'lumina_session';

export function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + config.sessionDays * 86400 * 1000;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(sha256(token), userId, expires);
  setCookie(req, res, SESSION_COOKIE, token, { maxAgeSec: config.sessionDays * 86400 });
}

export function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  setCookie(req, res, SESSION_COOKIE, '', { maxAgeSec: 0 });
}

// Restituisce l'utente autenticato (o null). Il risultato è memorizzato sulla richiesta.
export function currentUser(req) {
  if (req._user !== undefined) return req._user;
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  let user = null;
  if (token) {
    user = db.prepare(`
      SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now()) || null;
  }
  req._user = user;
  return user;
}

export function requireUser(req, _res, next) {
  if (!currentUser(req)) return next(new HttpError(401, 'Accesso richiesto'));
  next();
}

// Protezione CSRF di base: le richieste che modificano dati devono provenire dalla stessa origine.
// (Il cookie di sessione è anche SameSite=Lax.)
export function sameOrigin(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  try {
    const host = req.headers['x-forwarded-host'] && config.trustProxy
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : req.headers.host;
    if (new URL(origin).host === host) return next();
  } catch { /* origin malformato */ }
  next(new HttpError(403, 'Origine della richiesta non consentita'));
}

// Limitatore molto semplice in memoria per i tentativi di login / sblocco password.
const attempts = new Map();
export function rateLimit(key, { max = 10, windowMs = 10 * 60 * 1000 } = {}) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.reset < now) {
    attempts.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > max) throw new HttpError(429, 'Troppi tentativi. Riprova tra qualche minuto.');
}
export function clearRateLimit(key) {
  attempts.delete(key);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
}, 60 * 1000).unref();
