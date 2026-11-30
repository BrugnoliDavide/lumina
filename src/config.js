import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const bool = (v, def = false) => {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
};

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Segreto usato per firmare i cookie di sblocco delle gallerie protette.
// Se non è fornito via ambiente viene generato una volta e salvato nella cartella dati.
function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, '.secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: DATA_DIR,
  galleriesDir: path.join(DATA_DIR, 'galleries'),
  tmpDir: path.join(DATA_DIR, 'tmp'),
  dbFile: path.join(DATA_DIR, 'lumina.sqlite'),
  // URL pubblico (es. https://foto.miodominio.it). Se vuoto viene ricavato dalla richiesta.
  baseUrl: (process.env.BASE_URL || '').replace(/\/+$/, ''),
  allowRegistration: bool(process.env.ALLOW_REGISTRATION, false),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 100),
  // Impostare a true quando l'app è dietro un reverse proxy (Nginx, Caddy, Traefik...).
  trustProxy: bool(process.env.TRUST_PROXY, false),
  // 'auto' = cookie Secure quando la richiesta è HTTPS.
  cookieSecure: process.env.COOKIE_SECURE || 'auto',
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  secret: loadSecret(),
};

fs.mkdirSync(config.galleriesDir, { recursive: true });
fs.mkdirSync(config.tmpDir, { recursive: true });
