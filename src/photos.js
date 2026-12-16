import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import exifr from 'exifr';
import { db } from './db.js';
import { config } from './config.js';
import { newId, HttpError } from './util.js';

sharp.cache(false);

export const THUMB_SIZE = 900;     // lato lungo massimo delle miniature (griglia)
export const PREVIEW_SIZE = 2400;  // lato lungo massimo dell'anteprima a schermo intero

const FORMATS = {
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
  tiff: { ext: 'tif', mime: 'image/tiff' },
  gif: { ext: 'gif', mime: 'image/gif' },
  avif: { ext: 'avif', mime: 'image/avif' },
  heif: { ext: 'heic', mime: 'image/heic' },
};

export const galleryDir = (galleryId) => path.join(config.galleriesDir, galleryId);

export const coverPath = (galleryId) => path.join(galleryDir(galleryId), 'cover.webp');

// Salva una foto di copertina dedicata (non fa parte delle foto della galleria).
export async function saveCustomCover(galleryId, tmpFile) {
  await fsp.mkdir(galleryDir(galleryId), { recursive: true });
  try {
    await sharp(tmpFile, { failOn: 'none' }).rotate()
      .resize({ width: PREVIEW_SIZE, height: PREVIEW_SIZE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 }).toFile(coverPath(galleryId));
  } catch {
    throw new HttpError(400, 'Immagine non valida o formato non supportato');
  }
}

export function photoPath(photo, variant) {
  const dir = galleryDir(photo.gallery_id);
  if (variant === 'original') return path.join(dir, 'original', `${photo.id}.${photo.ext}`);
  return path.join(dir, variant, `${photo.id}.webp`);
}

async function readTakenAt(file) {
  try {
    const exif = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate', 'ModifyDate']);
    const d = exif?.DateTimeOriginal || exif?.CreateDate || exif?.ModifyDate;
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null;
  } catch {
    return null;
  }
}

// Elabora un file caricato: valida, genera miniatura e anteprima, salva l'originale e registra la foto.
export async function ingestPhoto(galleryId, tmpFile, originalName) {
  let meta;
  try {
    meta = await sharp(tmpFile, { failOn: 'none' }).metadata();
  } catch {
    throw new HttpError(400, `"${originalName}" non è un'immagine valida o il formato non è supportato`);
  }
  const fmt = FORMATS[meta.format];
  if (!fmt || !meta.width || !meta.height) {
    throw new HttpError(400, `Formato di "${originalName}" non supportato`);
  }

  const id = newId(12);
  const photo = { id, gallery_id: galleryId, ext: fmt.ext };
  const dir = galleryDir(galleryId);
  await Promise.all(['original', 'thumb', 'preview'].map((d) => fsp.mkdir(path.join(dir, d), { recursive: true })));

  const rotated = (meta.orientation || 1) >= 5;
  const width = rotated ? meta.height : meta.width;
  const height = rotated ? meta.width : meta.height;

  try {
    const base = sharp(tmpFile, { failOn: 'none' }).rotate();
    await Promise.all([
      base.clone()
        .resize({ width: THUMB_SIZE, height: THUMB_SIZE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toFile(photoPath(photo, 'thumb')),
      base.clone()
        .resize({ width: PREVIEW_SIZE, height: PREVIEW_SIZE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 86 })
        .toFile(photoPath(photo, 'preview')),
    ]);
  } catch {
    await removePhotoFiles(photo);
    throw new HttpError(400, `Impossibile elaborare "${originalName}"`);
  }

  const takenAt = await readTakenAt(tmpFile);
  const size = (await fsp.stat(tmpFile)).size;
  // Spostamento dell'originale (rename se possibile, copia in caso di filesystem diversi).
  try {
    await fsp.rename(tmpFile, photoPath(photo, 'original'));
  } catch {
    await fsp.copyFile(tmpFile, photoPath(photo, 'original'));
    await fsp.unlink(tmpFile).catch(() => {});
  }

  const now = Date.now();
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM photos WHERE gallery_id = ?').get(galleryId).p;
  db.prepare(`INSERT INTO photos (id, gallery_id, original_name, ext, mime, size, width, height, taken_at, uploaded_at, position)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, galleryId, originalName, fmt.ext, fmt.mime, size, width, height, takenAt, now, pos);
  db.prepare('UPDATE galleries SET updated_at = ? WHERE id = ?').run(now, galleryId);
  return db.prepare('SELECT * FROM photos WHERE id = ?').get(id);
}

export async function removePhotoFiles(photo) {
  await Promise.all(['original', 'thumb', 'preview'].map((v) => fsp.unlink(photoPath(photo, v)).catch(() => {})));
}

export async function deletePhotos(gallery, ids) {
  const photos = db.prepare(
    `SELECT * FROM photos WHERE gallery_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
  ).all(gallery.id, ...ids);
  const del = db.prepare('DELETE FROM photos WHERE id = ?');
  db.transaction(() => {
    for (const p of photos) del.run(p.id);
    if (photos.some((p) => p.id === gallery.cover_photo_id)) {
      db.prepare('UPDATE galleries SET cover_photo_id = NULL WHERE id = ?').run(gallery.id);
    }
    db.prepare('UPDATE galleries SET updated_at = ? WHERE id = ?').run(Date.now(), gallery.id);
  })();
  await Promise.all(photos.map(removePhotoFiles));
  return photos.length;
}

export async function deleteGalleryFiles(galleryId) {
  await fsp.rm(galleryDir(galleryId), { recursive: true, force: true });
}

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });

// Ordina le foto secondo le impostazioni della galleria.
export function sortPhotos(photos, sortBy, sortDir) {
  // L'ordine personalizzato è sempre quello definito dal fotografo (nessuna inversione).
  const dir = sortDir === 'desc' && sortBy !== 'manual' ? -1 : 1;
  const byName = (a, b) => collator.compare(a.original_name, b.original_name);
  const cmp = {
    taken: (a, b) => ((a.taken_at ?? a.uploaded_at) - (b.taken_at ?? b.uploaded_at)) || byName(a, b),
    uploaded: (a, b) => (a.uploaded_at - b.uploaded_at) || (a.position - b.position),
    name: (a, b) => byName(a, b) || (a.uploaded_at - b.uploaded_at),
    manual: (a, b) => (a.position - b.position) || (a.uploaded_at - b.uploaded_at),
  }[sortBy] || ((a, b) => a.position - b.position);
  return [...photos].sort((a, b) => dir * cmp(a, b));
}

export function getSortedPhotos(gallery) {
  const photos = db.prepare('SELECT * FROM photos WHERE gallery_id = ?').all(gallery.id);
  return sortPhotos(photos, gallery.sort_by, gallery.sort_dir);
}

export function fileExists(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
