import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './src/config.js';
import { db } from './src/db.js';
import { sameOrigin, currentUser } from './src/auth.js';
import { adminRouter } from './src/routes/admin.js';
import { publicRouter, mediaRouter } from './src/routes/public.js';
import { HttpError } from './src/util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');

// Rimozione di eventuali upload temporanei rimasti da un riavvio precedente.
for (const f of fs.readdirSync(config.tmpDir)) fs.rmSync(path.join(config.tmpDir, f), { force: true });

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', true);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

app.get('/healthz', (_req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ ok: true });
});

app.use('/static', express.static(PUBLIC, { maxAge: '1h', index: false }));
app.get('/favicon.ico', (_req, res) => res.sendFile(path.join(PUBLIC, 'favicon.svg')));

app.use('/api', express.json({ limit: '1mb' }), sameOrigin);
app.use('/api', adminRouter);
app.use('/api/public', publicRouter);
app.use('/media', mediaRouter);

const page = (file) => (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC, file));
};

app.get('/', (req, res) => res.redirect(currentUser(req) ? '/dashboard' : '/login'));
app.get('/login', page('login.html'));
app.get('/dashboard', page('dashboard.html'));
app.get('/dashboard/g/:id', page('editor.html'));
app.get('/g/:slug', page('gallery.html'));

// 404 e gestione errori
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint non trovato')));
app.use((_req, res) => res.status(404).sendFile(path.join(PUBLIC, '404.html')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return res.destroy();
  const message = status >= 500 ? 'Errore interno del server' : err.message;
  if (req.path.startsWith('/api') || req.path.startsWith('/media')) return res.status(status).json({ error: message });
  res.status(status).sendFile(path.join(PUBLIC, '404.html'));
});

const server = app.listen(config.port, config.host, () => {
  console.log(`Lumina in ascolto su http://${config.host}:${config.port}  (dati: ${config.dataDir})`);
});
// Upload e ZIP di grandi dimensioni possono richiedere molto tempo.
server.requestTimeout = 0;
server.headersTimeout = 120 * 1000;

const shutdown = () => {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 10000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
