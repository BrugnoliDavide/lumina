import express from 'express';
import fs from 'node:fs';
import { ZipArchive } from 'archiver';
import { db } from '../db.js';
import {
  hmac, safeEqual, parseCookies, setCookie, verifyPassword, safeFilename, contentDisposition, HttpError,
} from '../util.js';
import { newId } from '../util.js';
import { currentUser, rateLimit, clearRateLimit } from '../auth.js';
import { getSortedPhotos, photoPath, fileExists, coverPath } from '../photos.js';

export const publicRouter = express.Router();
export const mediaRouter = express.Router();

const unlockCookieName = (g) => `lumina_g_${g.id}`;
// Il valore dipende dall'hash della password: cambiandola, i vecchi accessi vengono invalidati.
const unlockToken = (g) => hmac(`${g.id}:${g.password_hash}`);

const isOwner = (req, g) => currentUser(req)?.id === g.user_id;

function isUnlocked(req, g) {
  if (!g.password_hash) return true;
  const c = parseCookies(req.headers.cookie)[unlockCookieName(g)];
  return !!c && safeEqual(c, unlockToken(g));
}

// Determina se la richiesta può vedere la galleria. Restituisce 'ok' | 'locked'; lancia 404 se non visibile.
function access(req, g) {
  if (!g) throw new HttpError(404, 'Galleria non trovata');
  if (isOwner(req, g)) return 'ok';
  if (!g.published) throw new HttpError(404, 'Galleria non trovata');
  // Galleria scaduta: non più visibile ai clienti (il fotografo la vede ancora).
  if (g.expires_at && g.expires_at < new Date().toISOString().slice(0, 10)) throw new HttpError(404, 'Galleria scaduta');
  return isUnlocked(req, g) ? 'ok' : 'locked';
}

const bySlug = (slug) => db.prepare('SELECT * FROM galleries WHERE slug = ?').get(String(slug));

function publicSettings(g) {
  return {
    title: g.title,
    description: g.description,
    event_date: g.event_date,
    cover_style: g.cover_style,
    bg_color: g.bg_color,
    text_color: g.text_color,
    accent_color: g.accent_color,
    font: g.font,
    layout: g.layout,
    thumb_size: g.thumb_size,
    spacing: g.spacing,
    show_filenames: !!g.show_filenames,
    allow_download: !!g.allow_download,
    allow_zip: !!g.allow_zip,
    allow_favorites: !!g.allow_favorites,
    cover_focus_x: g.cover_focus_x,
    cover_focus_y: g.cover_focus_y,
  };
}

publicRouter.get('/g/:slug', (req, res) => {
  const g = bySlug(req.params.slug);
  const state = access(req, g);
  const owner = isOwner(req, g);
  if (state === 'locked') {
    // Anche se bloccata, si mostrano titolo e colori per una pagina di accesso coerente.
    return res.json({ locked: true, gallery: { title: g.title, bg_color: g.bg_color, text_color: g.text_color, accent_color: g.accent_color, font: g.font } });
  }
  if (!owner) db.prepare('UPDATE galleries SET view_count = view_count + 1 WHERE id = ?').run(g.id);
  const photos = getSortedPhotos(g);
  const cover = photos.find((p) => p.id === g.cover_photo_id) || photos[0] || null;
  // Copertina: foto dedicata se presente, altrimenti la foto scelta nella galleria (o la prima).
  const coverSrc = g.cover_custom
    ? `/api/public/g/${encodeURIComponent(g.slug)}/cover?v=${encodeURIComponent(g.cover_custom)}`
    : (cover ? `/media/${cover.id}/preview` : null);
  const vid = visitorId(req);
  const favs = vid ? db.prepare('SELECT photo_id FROM favorites WHERE gallery_id = ? AND visitor_id = ?').all(g.id, vid).map((r) => r.photo_id) : [];
  res.json({
    favorites: favs,
    locked: false,
    preview: owner && !g.published,
    owner,
    gallery: { ...publicSettings(g), cover: coverSrc ? { src: coverSrc } : null },
    photos: photos.map((p) => ({
      id: p.id,
      w: p.width,
      h: p.height,
      name: p.original_name,
      size: p.size,
    })),
  });
});

// File della foto di copertina dedicata (stesse regole di accesso della galleria).
publicRouter.get('/g/:slug/cover', (req, res) => {
  const g = bySlug(req.params.slug);
  if (access(req, g) !== 'ok' || !g.cover_custom) throw new HttpError(404, 'Non trovato');
  res.setHeader('Content-Type', 'image/webp');
  // L'indirizzo contiene la versione (?v=): quando la copertina cambia, cambia anche l'URL.
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(coverPath(g.id), { cacheControl: false });
});

const VISITOR_COOKIE = 'lumina_v';
const visitorId = (req) => {
  const v = parseCookies(req.headers.cookie)[VISITOR_COOKIE];
  return v && /^[A-Za-z0-9_-]{10,40}$/.test(v) ? v : null;
};

// Aggiunge o rimuove un preferito. Nome ed email del visitatore sono facoltativi.
publicRouter.post('/g/:slug/favorite', (req, res) => {
  const g = bySlug(req.params.slug);
  if (access(req, g) !== 'ok') throw new HttpError(403, 'Galleria protetta da password');
  if (!g.allow_favorites) throw new HttpError(403, 'Preferiti non abilitati');
  if (isOwner(req, g)) throw new HttpError(403, 'Anteprima del fotografo: i preferiti sono riservati ai clienti');
  rateLimit(`fav:${req.ip}`, { max: 600, windowMs: 10 * 60 * 1000 });
  const photoId = String(req.body?.photo_id || '');
  if (!db.prepare('SELECT 1 FROM photos WHERE id = ? AND gallery_id = ?').get(photoId, g.id)) throw new HttpError(404, 'Foto non trovata');
  let vid = visitorId(req);
  if (!vid) {
    vid = newId(16);
    setCookie(req, res, VISITOR_COOKIE, vid, { maxAgeSec: 365 * 86400 });
  }
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const rawEmail = String(req.body?.email || '').trim().slice(0, 120);
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail) ? rawEmail : '';
  if (req.body?.on === false) {
    db.prepare('DELETE FROM favorites WHERE photo_id = ? AND visitor_id = ?').run(photoId, vid);
  } else {
    db.prepare('INSERT INTO favorites (photo_id, gallery_id, visitor_id, visitor_name, visitor_email, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(photo_id, visitor_id) DO NOTHING')
      .run(photoId, g.id, vid, name, email, Date.now());
  }
  // Nome/email forniti dopo il primo preferito aggiornano tutte le righe del visitatore.
  if (name || email) {
    db.prepare("UPDATE favorites SET visitor_name = CASE WHEN ? != '' THEN ? ELSE visitor_name END, visitor_email = CASE WHEN ? != '' THEN ? ELSE visitor_email END WHERE gallery_id = ? AND visitor_id = ?")
      .run(name, name, email, email, g.id, vid);
  }
  res.json({ ok: true });
});

publicRouter.post('/g/:slug/unlock', async (req, res) => {
  const g = bySlug(req.params.slug);
  if (!g || !g.published) throw new HttpError(404, 'Galleria non trovata');
  if (!g.password_hash) return res.json({ ok: true });
  const key = `unlock:${g.id}:${req.ip}`;
  rateLimit(key, { max: 15 });
  if (!(await verifyPassword(String(req.body?.password || ''), g.password_hash))) {
    throw new HttpError(401, 'Password non corretta');
  }
  clearRateLimit(key);
  setCookie(req, res, unlockCookieName(g), unlockToken(g), { maxAgeSec: 30 * 86400 });
  res.json({ ok: true });
});

// Download di tutte le foto in un unico archivio ZIP (in streaming, senza file temporanei).
publicRouter.get('/g/:slug/download', (req, res) => {
  const g = bySlug(req.params.slug);
  if (access(req, g) !== 'ok') throw new HttpError(403, 'Galleria protetta da password');
  const owner = isOwner(req, g);
  if (!owner && !(g.allow_download && g.allow_zip)) throw new HttpError(403, 'Download non consentito');

  let photos = getSortedPhotos(g);
  // Eventuale selezione parziale: ?ids=a,b,c
  if (typeof req.query.ids === 'string' && req.query.ids) {
    const wanted = new Set(req.query.ids.split(',').slice(0, 5000));
    photos = photos.filter((p) => wanted.has(p.id));
  }
  if (!photos.length) throw new HttpError(404, 'Nessuna foto da scaricare');

  if (!owner) db.prepare('UPDATE galleries SET zip_count = zip_count + 1 WHERE id = ?').run(g.id);

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', contentDisposition(`${safeFilename(g.title, 'galleria')}.zip`));
  res.setHeader('Cache-Control', 'no-store');

  // Le foto sono già compresse: le si archivia senza ricomprimerle (più veloce, stessa dimensione).
  const zip = new ZipArchive({ store: true, zlib: { level: 0 } });
  zip.on('warning', (err) => console.warn('ZIP warning:', err.message));
  zip.on('error', (err) => {
    console.error('ZIP error:', err);
    res.destroy(err);
  });
  res.on('close', () => { if (!res.writableFinished) zip.abort(); });
  zip.pipe(res);

  const used = new Set();
  for (const p of photos) {
    const file = photoPath(p, 'original');
    if (!fileExists(file)) continue;
    let name = safeFilename(p.original_name, `${p.id}.${p.ext}`);
    if (used.has(name.toLowerCase())) {
      const dot = name.lastIndexOf('.');
      const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      let i = 2;
      while (used.has(`${base} (${i})${ext}`.toLowerCase())) i++;
      name = `${base} (${i})${ext}`;
    }
    used.add(name.toLowerCase());
    // append() con stream mantiene nello ZIP lo stesso ordine della galleria.
    zip.append(fs.createReadStream(file), { name, date: new Date(p.taken_at || p.uploaded_at) });
  }
  zip.finalize();
});

/* ------------------------------------------------------------------ */
/* File immagine: /media/:photoId/:variant  (thumb | preview | original) */
/* ------------------------------------------------------------------ */

mediaRouter.get('/:pid/:variant', (req, res) => {
  const { pid, variant } = req.params;
  if (!['thumb', 'preview', 'original'].includes(variant)) throw new HttpError(404, 'Non trovato');
  const photo = db.prepare('SELECT * FROM photos WHERE id = ?').get(pid);
  if (!photo) throw new HttpError(404, 'Non trovato');
  const g = db.prepare('SELECT * FROM galleries WHERE id = ?').get(photo.gallery_id);
  if (access(req, g) !== 'ok') throw new HttpError(403, 'Accesso negato');
  const owner = isOwner(req, g);

  if (variant === 'original') {
    if (!owner && !g.allow_download) throw new HttpError(403, 'Download non consentito');
    if (req.query.dl !== undefined) {
      res.setHeader('Content-Disposition', contentDisposition(safeFilename(photo.original_name, `${photo.id}.${photo.ext}`)));
      if (!owner) db.prepare('UPDATE galleries SET download_count = download_count + 1 WHERE id = ?').run(g.id);
    }
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Cache-Control', 'private, no-cache');
  } else {
    res.setHeader('Content-Type', 'image/webp');
    // Gli ID foto sono univoci e i file non cambiano mai: cache lunga, solo nel browser del visitatore.
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  }
  const file = photoPath(photo, variant);
  if (!fs.existsSync(file)) throw new HttpError(404, 'File non trovato');
  res.sendFile(file, { headers: { 'X-Content-Type-Options': 'nosniff' }, cacheControl: false, lastModified: true });
});
