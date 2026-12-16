import express from 'express';
import multer from 'multer';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db.js';
import { config } from '../config.js';
import {
  newId, hashPassword, verifyPassword, slugify, isValidSlug, isHexColor, HttpError,
} from '../util.js';
import {
  currentUser, requireUser, createSession, destroySession, rateLimit, clearRateLimit,
} from '../auth.js';
import {
  ingestPhoto, deletePhotos, deleteGalleryFiles, getSortedPhotos, sortPhotos, saveCustomCover, coverPath,
} from '../photos.js';

export const adminRouter = express.Router();

const usersCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
const clientIp = (req) => req.ip || req.socket.remoteAddress || 'unknown';

/* ------------------------------------------------------------------ */
/* Autenticazione                                                      */
/* ------------------------------------------------------------------ */

adminRouter.get('/auth/status', (req, res) => {
  const n = usersCount();
  res.json({
    user: currentUser(req),
    needsSetup: n === 0,
    allowRegistration: n === 0 || config.allowRegistration,
    maxUploadMb: config.maxUploadMb,
  });
});

adminRouter.post('/auth/register', async (req, res) => {
  const { email, password, name } = req.body || {};
  if (usersCount() > 0 && !config.allowRegistration) throw new HttpError(403, 'Registrazione disabilitata');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Email non valida');
  if (!password || String(password).length < 8) throw new HttpError(400, 'La password deve avere almeno 8 caratteri');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Email già registrata');
  const id = newId();
  db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, String(email).trim(), String(name || '').trim().slice(0, 100), await hashPassword(String(password)), Date.now());
  createSession(req, res, id);
  res.status(201).json({ ok: true });
});

adminRouter.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const key = `login:${clientIp(req)}`;
  rateLimit(key, { max: 10 });
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim());
  if (!user || !(await verifyPassword(password || '', user.password_hash))) {
    throw new HttpError(401, 'Email o password non corretti');
  }
  clearRateLimit(key);
  createSession(req, res, user.id);
  res.json({ ok: true });
});

adminRouter.post('/auth/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

adminRouter.post('/auth/password', requireUser, async (req, res) => {
  const { current, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(currentUser(req).id);
  if (!(await verifyPassword(current || '', user.password_hash))) throw new HttpError(400, 'Password attuale non corretta');
  if (!password || String(password).length < 8) throw new HttpError(400, 'La nuova password deve avere almeno 8 caratteri');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(String(password)), user.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Gallerie                                                            */
/* ------------------------------------------------------------------ */

adminRouter.use('/galleries', requireUser);

function loadOwnedGallery(req) {
  const g = db.prepare('SELECT * FROM galleries WHERE id = ? AND user_id = ?').get(req.params.gid, currentUser(req).id);
  if (!g) throw new HttpError(404, 'Galleria non trovata');
  return g;
}

function serializeGallery(g, extra = {}) {
  const { password_hash: pw, user_id: _u, ...rest } = g;
  return {
    ...rest,
    show_filenames: !!g.show_filenames,
    allow_download: !!g.allow_download,
    allow_zip: !!g.allow_zip,
    allow_favorites: !!g.allow_favorites,
    published: !!g.published,
    has_password: !!pw,
    ...extra,
  };
}

const serializePhoto = (p) => ({
  id: p.id,
  name: p.original_name,
  width: p.width,
  height: p.height,
  size: p.size,
  taken_at: p.taken_at,
  uploaded_at: p.uploaded_at,
  position: p.position,
});

function uniqueSlug(base) {
  const root = slugify(base) || 'galleria';
  for (let i = 0; i < 20; i++) {
    const slug = `${root}-${newId(4).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'x'}`;
    if (isValidSlug(slug) && !db.prepare('SELECT 1 FROM galleries WHERE slug = ?').get(slug)) return slug;
  }
  return newId(9).toLowerCase().replace(/[^a-z0-9]/g, 'x');
}

adminRouter.get('/galleries', (req, res) => {
  const rows = db.prepare(`
    SELECT g.*, (SELECT COUNT(*) FROM photos p WHERE p.gallery_id = g.id) AS photo_count,
           (SELECT COALESCE(SUM(size), 0) FROM photos p WHERE p.gallery_id = g.id) AS total_size,
           COALESCE(g.cover_photo_id,
             (SELECT p.id FROM photos p WHERE p.gallery_id = g.id ORDER BY p.position LIMIT 1)) AS cover_id
    FROM galleries g WHERE g.user_id = ? ORDER BY g.created_at DESC`).all(currentUser(req).id);
  res.json({ galleries: rows.map((g) => serializeGallery(g)) });
});

adminRouter.post('/galleries', (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 150);
  if (!title) throw new HttpError(400, 'Il titolo è obbligatorio');
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.event_date || '') ? req.body.event_date : '';
  const id = newId();
  const now = Date.now();
  db.prepare(`INSERT INTO galleries (id, user_id, slug, title, event_date, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, currentUser(req).id, uniqueSlug(title), title, eventDate, now, now);
  res.status(201).json({ gallery: serializeGallery(db.prepare('SELECT * FROM galleries WHERE id = ?').get(id)) });
});

adminRouter.get('/galleries/:gid', (req, res) => {
  const g = loadOwnedGallery(req);
  res.json({ gallery: serializeGallery(g), photos: getSortedPhotos(g).map(serializePhoto) });
});

// Validatori dei campi modificabili dalla dashboard.
const FIELDS = {
  title: (v) => { const s = String(v).trim().slice(0, 150); if (!s) throw new HttpError(400, 'Il titolo è obbligatorio'); return s; },
  description: (v) => String(v).slice(0, 2000),
  event_date: (v) => (v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : bad('Data non valida')),
  cover_style: (v) => oneOf(v, ['hero', 'banner', 'none']),
  cover_focus_x: (v) => pct(v),
  cover_focus_y: (v) => pct(v),
  bg_color: (v) => (isHexColor(v) ? v.toLowerCase() : bad('Colore di sfondo non valido')),
  text_color: (v) => (v === '' || isHexColor(v) ? v.toLowerCase() : bad('Colore del testo non valido')),
  accent_color: (v) => (isHexColor(v) ? v.toLowerCase() : bad('Colore di accento non valido')),
  font: (v) => oneOf(v, ['serif', 'sans']),
  layout: (v) => oneOf(v, ['justified', 'masonry', 'grid']),
  thumb_size: (v) => oneOf(v, ['s', 'm', 'l']),
  spacing: (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 40) bad('Spaziatura non valida'); return n; },
  sort_by: (v) => oneOf(v, ['taken', 'uploaded', 'name', 'manual']),
  sort_dir: (v) => oneOf(v, ['asc', 'desc']),
  show_filenames: (v) => (v ? 1 : 0),
  allow_download: (v) => (v ? 1 : 0),
  allow_zip: (v) => (v ? 1 : 0),
  allow_favorites: (v) => (v ? 1 : 0),
  expires_at: (v) => (v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : bad('Data di scadenza non valida')),
  published: (v) => (v ? 1 : 0),
};
function pct(v) { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0 || n > 100) bad('Posizione della copertina non valida'); return n; }
function bad(msg) { throw new HttpError(400, msg); }
function oneOf(v, list) { if (!list.includes(v)) bad(`Valore non valido: ${v}`); return v; }

adminRouter.patch('/galleries/:gid', async (req, res) => {
  const g = loadOwnedGallery(req);
  const body = req.body || {};
  const updates = {};
  for (const [k, fn] of Object.entries(FIELDS)) if (k in body) updates[k] = fn(body[k]);

  if ('slug' in body) {
    const slug = slugify(body.slug);
    if (!isValidSlug(slug)) throw new HttpError(400, 'Indirizzo (slug) non valido');
    if (db.prepare('SELECT 1 FROM galleries WHERE slug = ? AND id != ?').get(slug, g.id)) {
      throw new HttpError(409, 'Questo indirizzo è già in uso da un\'altra galleria');
    }
    updates.slug = slug;
  }
  if ('cover_photo_id' in body) {
    const cid = body.cover_photo_id;
    if (cid !== null && !db.prepare('SELECT 1 FROM photos WHERE id = ? AND gallery_id = ?').get(cid, g.id)) {
      throw new HttpError(400, 'Foto di copertina non valida');
    }
    updates.cover_photo_id = cid;
  }
  if ('password' in body) {
    const pw = body.password;
    if (pw === null || pw === '') updates.password_hash = null;
    else if (String(pw).length < 4) throw new HttpError(400, 'La password della galleria deve avere almeno 4 caratteri');
    else updates.password_hash = await hashPassword(String(pw));
  }

  const keys = Object.keys(updates);
  db.transaction(() => {
    // Passando all'ordinamento personalizzato, si parte dall'ordine attualmente visibile.
    if (updates.sort_by === 'manual' && g.sort_by !== 'manual') {
      const upd = db.prepare('UPDATE photos SET position = ? WHERE id = ?');
      getSortedPhotos(g).forEach((p, i) => upd.run(i, p.id));
    }
    if (keys.length) {
      db.prepare(`UPDATE galleries SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @updated_at WHERE id = @id`)
        .run({ ...updates, updated_at: Date.now(), id: g.id });
    }
  })();

  const fresh = db.prepare('SELECT * FROM galleries WHERE id = ?').get(g.id);
  res.json({ gallery: serializeGallery(fresh), photos: getSortedPhotos(fresh).map(serializePhoto) });
});

adminRouter.delete('/galleries/:gid', async (req, res) => {
  const g = loadOwnedGallery(req);
  db.prepare('DELETE FROM galleries WHERE id = ?').run(g.id);
  await deleteGalleryFiles(g.id);
  res.json({ ok: true });
});

// Preferiti scelti dai clienti: conteggio per foto ed elenco per visitatore.
adminRouter.get('/galleries/:gid/favorites', (req, res) => {
  const g = loadOwnedGallery(req);
  const rows = db.prepare('SELECT photo_id, visitor_id, visitor_name, visitor_email, created_at FROM favorites WHERE gallery_id = ?').all(g.id);
  const counts = {};
  const visitors = new Map();
  for (const r of rows) {
    counts[r.photo_id] = (counts[r.photo_id] || 0) + 1;
    const v = visitors.get(r.visitor_id) || { name: r.visitor_name, email: r.visitor_email, photo_ids: [], last: 0 };
    if (r.visitor_name) v.name = r.visitor_name;
    if (r.visitor_email) v.email = r.visitor_email;
    v.photo_ids.push(r.photo_id);
    v.last = Math.max(v.last, r.created_at);
    visitors.set(r.visitor_id, v);
  }
  res.json({ counts, visitors: [...visitors.values()].sort((a, b) => b.last - a.last) });
});

/* ------------------------------------------------------------------ */
/* Foto                                                                */
/* ------------------------------------------------------------------ */

const upload = multer({
  storage: multer.diskStorage({
    destination: config.tmpDir,
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${newId(8)}`),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 50 },
  defParamCharset: 'utf8',
});

adminRouter.post('/galleries/:gid/photos', (req, res, next) => {
  // Verifica della proprietà prima di accettare i file.
  try { req.gallery = loadOwnedGallery(req); } catch (e) { return next(e); }
  upload.array('photos', 50)(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, `File troppo grande (massimo ${config.maxUploadMb} MB)`));
    if (err) return next(new HttpError(400, err.message));
    next();
  });
}, async (req, res) => {
  const files = req.files || [];
  if (!files.length) throw new HttpError(400, 'Nessun file ricevuto');
  const photos = [];
  const errors = [];
  for (const f of files) {
    const name = path.basename(f.originalname || 'foto').slice(0, 200);
    try {
      photos.push(serializePhoto(await ingestPhoto(req.gallery.id, f.path, name)));
    } catch (e) {
      errors.push({ name, error: e instanceof HttpError ? e.message : 'Errore durante l\'elaborazione' });
      if (!(e instanceof HttpError)) console.error(e);
    } finally {
      await fsp.unlink(f.path).catch(() => {});
    }
  }
  res.status(photos.length ? 201 : 400).json({ photos, errors, error: photos.length ? undefined : errors[0]?.error });
});

// Foto di copertina dedicata, diversa dalle foto della galleria.
const coverUpload = multer({
  storage: multer.diskStorage({
    destination: config.tmpDir,
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${newId(8)}`),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
});

adminRouter.post('/galleries/:gid/cover', (req, res, next) => {
  try { req.gallery = loadOwnedGallery(req); } catch (e) { return next(e); }
  coverUpload.single('cover')(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, `File troppo grande (massimo ${config.maxUploadMb} MB)`));
    if (err) return next(new HttpError(400, err.message));
    next();
  });
}, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Nessun file ricevuto');
  try {
    await saveCustomCover(req.gallery.id, req.file.path);
  } finally {
    await fsp.unlink(req.file.path).catch(() => {});
  }
  // Una nuova foto riparte con il punto focale al centro.
  db.prepare('UPDATE galleries SET cover_custom = ?, cover_focus_x = 50, cover_focus_y = 50, updated_at = ? WHERE id = ?')
    .run(String(Date.now()), Date.now(), req.gallery.id);
  res.status(201).json({ gallery: serializeGallery(db.prepare('SELECT * FROM galleries WHERE id = ?').get(req.gallery.id)) });
});

adminRouter.delete('/galleries/:gid/cover', async (req, res) => {
  const g = loadOwnedGallery(req);
  await fsp.rm(coverPath(g.id), { force: true });
  db.prepare("UPDATE galleries SET cover_custom = '', cover_focus_x = 50, cover_focus_y = 50, updated_at = ? WHERE id = ?").run(Date.now(), g.id);
  res.json({ gallery: serializeGallery(db.prepare('SELECT * FROM galleries WHERE id = ?').get(g.id)) });
});

adminRouter.post('/galleries/:gid/photos/delete', async (req, res) => {
  const g = loadOwnedGallery(req);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string').slice(0, 5000) : [];
  if (!ids.length) throw new HttpError(400, 'Nessuna foto selezionata');
  const deleted = await deletePhotos(g, ids);
  res.json({ deleted });
});

adminRouter.put('/galleries/:gid/order', (req, res) => {
  const g = loadOwnedGallery(req);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const existing = db.prepare('SELECT id FROM photos WHERE gallery_id = ?').all(g.id).map((r) => r.id);
  const set = new Set(existing);
  if (ids.length !== existing.length || !ids.every((id) => set.has(id)) || new Set(ids).size !== ids.length) {
    throw new HttpError(400, 'Ordine non valido: aggiorna la pagina e riprova');
  }
  const upd = db.prepare('UPDATE photos SET position = ? WHERE id = ?');
  db.transaction(() => {
    ids.forEach((id, i) => upd.run(i, id));
    db.prepare("UPDATE galleries SET sort_by = 'manual', sort_dir = 'asc', updated_at = ? WHERE id = ?").run(Date.now(), g.id);
  })();
  const fresh = db.prepare('SELECT * FROM galleries WHERE id = ?').get(g.id);
  res.json({ gallery: serializeGallery(fresh), photos: sortPhotos(db.prepare('SELECT * FROM photos WHERE gallery_id = ?').all(g.id), 'manual').map(serializePhoto) });
});
