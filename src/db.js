import Database from 'better-sqlite3';
import { config } from './config.js';

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS galleries (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug            TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  event_date      TEXT NOT NULL DEFAULT '',
  cover_photo_id  TEXT,
  cover_style     TEXT NOT NULL DEFAULT 'hero',      -- hero | banner | none
  bg_color        TEXT NOT NULL DEFAULT '#ffffff',
  text_color      TEXT NOT NULL DEFAULT '',          -- '' = automatico in base allo sfondo
  accent_color    TEXT NOT NULL DEFAULT '#1f1f1f',
  font            TEXT NOT NULL DEFAULT 'serif',     -- serif | sans
  layout          TEXT NOT NULL DEFAULT 'justified', -- justified | masonry | grid
  thumb_size      TEXT NOT NULL DEFAULT 'm',         -- s | m | l
  spacing         INTEGER NOT NULL DEFAULT 8,        -- px tra le foto
  sort_by         TEXT NOT NULL DEFAULT 'taken',     -- taken | uploaded | name | manual
  sort_dir        TEXT NOT NULL DEFAULT 'asc',       -- asc | desc
  show_filenames  INTEGER NOT NULL DEFAULT 0,
  allow_download  INTEGER NOT NULL DEFAULT 1,        -- download foto singola
  allow_zip       INTEGER NOT NULL DEFAULT 1,        -- download di tutte le foto (ZIP)
  password_hash   TEXT,
  published       INTEGER NOT NULL DEFAULT 1,
  view_count      INTEGER NOT NULL DEFAULT 0,
  download_count  INTEGER NOT NULL DEFAULT 0,
  zip_count       INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_galleries_user ON galleries(user_id);

CREATE TABLE IF NOT EXISTS photos (
  id            TEXT PRIMARY KEY,
  gallery_id    TEXT NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  ext           TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  width         INTEGER NOT NULL,
  height        INTEGER NOT NULL,
  taken_at      INTEGER,            -- data di scatto da EXIF (ms), se disponibile
  uploaded_at   INTEGER NOT NULL,
  position      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_photos_gallery ON photos(gallery_id);
`);

// Migrazioni leggere per database creati con versioni precedenti.
const galleryCols = db.prepare("PRAGMA table_info(galleries)").all().map((c) => c.name);
if (!galleryCols.includes("allow_favorites")) db.exec("ALTER TABLE galleries ADD COLUMN allow_favorites INTEGER NOT NULL DEFAULT 1");
// Copertina: punto focale (in %) e foto di copertina caricata a parte ('' = nessuna; altrimenti marcatore di versione).
if (!galleryCols.includes("cover_focus_x")) db.exec("ALTER TABLE galleries ADD COLUMN cover_focus_x INTEGER NOT NULL DEFAULT 50");
if (!galleryCols.includes("cover_focus_y")) db.exec("ALTER TABLE galleries ADD COLUMN cover_focus_y INTEGER NOT NULL DEFAULT 50");
if (!galleryCols.includes("cover_custom")) db.exec("ALTER TABLE galleries ADD COLUMN cover_custom TEXT NOT NULL DEFAULT ''");
if (!galleryCols.includes("expires_at")) db.exec("ALTER TABLE galleries ADD COLUMN expires_at TEXT NOT NULL DEFAULT ''");

// Preferiti dei clienti: un visitatore anonimo (cookie) può indicare nome ed email facoltativi.
db.exec(`
CREATE TABLE IF NOT EXISTS favorites (
  photo_id      TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  gallery_id    TEXT NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  visitor_id    TEXT NOT NULL,
  visitor_name  TEXT NOT NULL DEFAULT '',
  visitor_email TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (photo_id, visitor_id)
);
CREATE INDEX IF NOT EXISTS idx_fav_gallery ON favorites(gallery_id);
`);

// Pulizia periodica delle sessioni scadute.
export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}
purgeExpiredSessions();
setInterval(purgeExpiredSessions, 6 * 3600 * 1000).unref();
