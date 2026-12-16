import { api, esc, toast, copyText, galleryUrl, initTopbar, icons, formatBytes } from './common.js';
import { textColorFor, onAccent } from './colors.js';

const status = await initTopbar();
const galleryId = location.pathname.split('/').pop();

const app = document.getElementById('app');
app.replaceChildren(document.getElementById('tpl').content.cloneNode(true));
const $ = (id) => document.getElementById(id);
const form = $('settings');

let gallery = null;   // stato salvato sul server
let photos = [];      // foto nell'ordine attuale
let favCounts = {};   // numero di cuori per foto
let favVisitors = []; // clienti che hanno scelto preferiti
const selected = new Set();

const BG_PRESETS = ['#ffffff', '#faf8f5', '#f1eee8', '#e9ece8', '#2b2b2b', '#151515', '#000000'];

/* ------------------------------------------------------------------ */
/* Caricamento iniziale                                                */
/* ------------------------------------------------------------------ */

try {
  const data = await api(`/galleries/${galleryId}`);
  gallery = data.gallery;
  photos = data.photos;
} catch (e) {
  app.innerHTML = `<div class="card empty-state"><h2>Galleria non trovata</h2><p>${esc(e.message)}</p><a class="btn" href="/dashboard">Torna alle gallerie</a></div>`;
  throw e;
}

$('max-mb').textContent = status.maxUploadMb;
$('slug-prefix').textContent = `${location.host}/g/`;
$('bg-presets').innerHTML = BG_PRESETS.map((c) => `<button type="button" style="background:${c}" data-color="${c}" title="${c}" aria-label="Sfondo ${c}"></button>`).join('');

/* ------------------------------------------------------------------ */
/* Intestazione e link                                                 */
/* ------------------------------------------------------------------ */

function renderHeader() {
  const url = galleryUrl(gallery.slug);
  $('head-title').textContent = gallery.title;
  document.title = `${gallery.title} — Lumina`;
  $('share-url').textContent = url;
  $('share-url').href = url;
  $('open-link').href = url;
  $('zip-link').href = `/api/public/g/${encodeURIComponent(gallery.slug)}/download`;
  const totalSize = photos.reduce((s, p) => s + p.size, 0);
  $('stats').innerHTML = `
    <span><b>${gallery.view_count}</b> visite</span>
    <span><b>${gallery.download_count}</b> foto scaricate</span>
    <span><b>${gallery.zip_count}</b> ZIP</span>
    <span>${formatBytes(totalSize)}</span>`;
}
$('copy-link').addEventListener('click', () => copyText(galleryUrl(gallery.slug)));

/* ------------------------------------------------------------------ */
/* Impostazioni                                                        */
/* ------------------------------------------------------------------ */

const TEXT_FIELDS = ['title', 'description', 'event_date', 'slug', 'bg_color', 'accent_color', 'sort_by', 'expires_at'];
const RADIO_FIELDS = ['font', 'cover_style', 'layout', 'thumb_size', 'sort_dir'];
const CHECK_FIELDS = ['show_filenames', 'published', 'allow_download', 'allow_zip', 'allow_favorites'];

function fillForm(g) {
  for (const k of TEXT_FIELDS) form.elements[k].value = g[k] ?? '';
  for (const k of RADIO_FIELDS) form.elements[k].value = g[k];
  for (const k of CHECK_FIELDS) form.elements[k].checked = !!g[k];
  form.elements.spacing.value = g.spacing;
  $('text-auto').checked = !g.text_color;
  form.elements.text_color.value = g.text_color || textColorFor(g.bg_color, '');
  $('f-password').value = '';
  syncUi();
}

function readForm() {
  const v = {};
  for (const k of TEXT_FIELDS) v[k] = form.elements[k].value.trim();
  for (const k of RADIO_FIELDS) v[k] = form.elements[k].value;
  for (const k of CHECK_FIELDS) v[k] = form.elements[k].checked;
  v.spacing = Number(form.elements.spacing.value);
  v.text_color = $('text-auto').checked ? '' : form.elements.text_color.value.trim().toLowerCase();
  v.bg_color = v.bg_color.toLowerCase();
  v.accent_color = v.accent_color.toLowerCase();
  return v;
}

function changedFields() {
  const v = readForm();
  const diff = {};
  for (const [k, val] of Object.entries(v)) if (val !== gallery[k]) diff[k] = val;
  const pw = $('f-password').value;
  if (pw) diff.password = pw;
  return diff;
}

const HEX = /^#[0-9a-f]{6}$/i;

function syncUi() {
  const v = readForm();
  // Selettori colore <-> campi testuali
  if (HEX.test(v.bg_color)) $('c-bg').value = v.bg_color;
  if (HEX.test(v.accent_color)) $('c-accent').value = v.accent_color;
  const textAuto = $('text-auto').checked;
  $('text-color-row').hidden = textAuto;
  if (textAuto) form.elements.text_color.value = textColorFor(HEX.test(v.bg_color) ? v.bg_color : '#ffffff', '');
  if (HEX.test(form.elements.text_color.value)) $('c-text').value = form.elements.text_color.value;

  // Anteprima colori
  const bg = HEX.test(v.bg_color) ? v.bg_color : '#ffffff';
  const fg = textColorFor(bg, HEX.test(v.text_color) ? v.text_color : '');
  const accent = HEX.test(v.accent_color) ? v.accent_color : '#1d1c1a';
  const sw = $('swatch');
  sw.style.background = bg;
  sw.style.color = fg;
  $('sw-title').textContent = v.title || 'Titolo';
  $('sw-title').style.fontFamily = v.font === 'serif' ? 'var(--serif)' : 'var(--font)';
  $('sw-btn').style.background = accent;
  $('sw-btn').style.color = onAccent(accent);

  $('spacing-val').textContent = v.spacing;
  const manual = v.sort_by === 'manual';
  $('sort-dir-field').hidden = manual;
  const byDate = v.sort_by === 'taken' || v.sort_by === 'uploaded';
  $('dir-asc').textContent = byDate ? 'Dal più vecchio' : 'A → Z';
  $('dir-desc').textContent = byDate ? 'Dal più recente' : 'Z → A';
  form.elements.allow_zip.disabled = !v.allow_download;

  $('pw-state').textContent = gallery.has_password
    ? 'La galleria è protetta da password. Inseriscine una nuova per sostituirla.'
    : 'Nessuna password: chiunque abbia il link può vedere la galleria.';
  $('pw-remove').hidden = !gallery.has_password;

  $('order-hint').textContent = manual
    ? 'Trascina le foto per cambiarne l\'ordine.'
    : 'Puoi trascinare le foto per creare un ordine personalizzato.';

  const dirty = Object.keys(changedFields()).length > 0;
  $('save-btn').disabled = !dirty;
  $('save-status').textContent = dirty ? 'Modifiche non salvate' : 'Tutte le modifiche sono salvate';
  $('save-status').classList.toggle('dirty', dirty);
}

form.addEventListener('input', syncUi);
form.addEventListener('change', syncUi);
$('text-auto').addEventListener('change', syncUi);

// Collegamento dei selettori colore nativi ai campi esadecimali.
for (const [picker, field] of [['c-bg', 'bg_color'], ['c-text', 'text_color'], ['c-accent', 'accent_color']]) {
  $(picker).addEventListener('input', () => {
    form.elements[field].value = $(picker).value;
    syncUi();
  });
}
$('bg-presets').addEventListener('click', (e) => {
  const c = e.target.closest('[data-color]')?.dataset.color;
  if (!c) return;
  form.elements.bg_color.value = c;
  syncUi();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  await save(changedFields());
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (!$('save-btn').disabled) form.requestSubmit();
  }
});

async function save(diff) {
  if (!Object.keys(diff).length) return;
  for (const k of ['bg_color', 'accent_color', 'text_color']) {
    if (k in diff && diff[k] !== '' && !HEX.test(diff[k])) {
      toast('I colori devono essere nel formato #rrggbb', 'error');
      return;
    }
  }
  $('save-btn').disabled = true;
  try {
    const data = await api(`/galleries/${galleryId}`, { method: 'PATCH', body: diff });
    gallery = data.gallery;
    photos = data.photos;
    fillForm(gallery);
    renderHeader();
    renderPhotos();
    loadFavorites();
    toast('Modifiche salvate');
  } catch (err) {
    toast(err.message, 'error');
    syncUi();
  }
}

$('pw-remove').addEventListener('click', async () => {
  if (!confirm('Rimuovere la password? Chiunque abbia il link potrà vedere la galleria.')) return;
  try {
    const data = await api(`/galleries/${galleryId}`, { method: 'PATCH', body: { password: null } });
    gallery = data.gallery;
    $('f-password').value = '';
    syncUi();
    toast('Password rimossa');
  } catch (err) { toast(err.message, 'error'); }
});

$('delete-gallery').addEventListener('click', async () => {
  const answer = prompt(`Per confermare l'eliminazione definitiva di "${gallery.title}" e di tutte le sue ${photos.length} foto, scrivi ELIMINA:`);
  if (answer?.trim().toUpperCase() !== 'ELIMINA') return;
  try {
    await api(`/galleries/${galleryId}`, { method: 'DELETE' });
    location.href = '/dashboard';
  } catch (err) { toast(err.message, 'error'); }
});

window.addEventListener('beforeunload', (e) => {
  if (Object.keys(changedFields()).length || uploading) e.preventDefault();
});

/* ------------------------------------------------------------------ */
/* Griglia foto                                                        */
/* ------------------------------------------------------------------ */

const grid = $('photo-grid');

function renderPhotos() {
  for (const id of [...selected]) if (!photos.some((p) => p.id === id)) selected.delete(id);
  $('photo-count').textContent = `${photos.length} foto`;
  $('zip-link').hidden = photos.length === 0;
  $('select-all').hidden = photos.length === 0;
  const coverId = gallery.cover_photo_id || photos[0]?.id;
  grid.innerHTML = photos.map((p) => `
    <div class="ph${selected.has(p.id) ? ' selected' : ''}" data-id="${esc(p.id)}" draggable="true">
      <img src="/media/${esc(p.id)}/thumb" alt="${esc(p.name)}" loading="lazy">
      <button class="sel" type="button" data-act="select" aria-label="Seleziona">${icons.check}</button>
      <div class="tools">
        <button type="button" data-act="cover" title="Usa come copertina" aria-label="Usa come copertina">${icons.star}</button>
        <button type="button" data-act="delete" title="Elimina" aria-label="Elimina">${icons.trash}</button>
      </div>
      ${favCounts[p.id] ? `<span class="badge fav-badge" title="Scelta da ${favCounts[p.id]} cliente/i">♥ ${favCounts[p.id]}</span>` : ''}
      ${p.id === coverId ? '<span class="badge cover-badge">Copertina</span>' : ''}
      <div class="name">${esc(p.name)}</div>
    </div>`).join('');
  updateSelectionUi();
  renderHeader();
  if (typeof renderCover === 'function') renderCover();
}

function updateSelectionUi() {
  grid.classList.toggle('has-selection', selected.size > 0);
  $('delete-selected').hidden = selected.size === 0;
  $('delete-selected').textContent = `Elimina selezionate (${selected.size})`;
  $('select-all').textContent = selected.size === photos.length && photos.length ? 'Deseleziona tutte' : 'Seleziona tutte';
}

grid.addEventListener('click', async (e) => {
  const tile = e.target.closest('.ph');
  if (!tile) return;
  const id = tile.dataset.id;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'cover') {
    try {
      if (gallery.cover_custom) { const r = await api(`/galleries/${galleryId}/cover`, { method: 'DELETE' }); gallery.cover_custom = ''; gallery.cover_focus_x = r.gallery.cover_focus_x; gallery.cover_focus_y = r.gallery.cover_focus_y; }
      const data = await api(`/galleries/${galleryId}`, { method: 'PATCH', body: { cover_photo_id: id, cover_focus_x: 50, cover_focus_y: 50 } });
      gallery.cover_photo_id = data.gallery.cover_photo_id;
      gallery.cover_focus_x = 50; gallery.cover_focus_y = 50;
      renderPhotos();
      toast('Copertina aggiornata');
    } catch (err) { toast(err.message, 'error'); }
  } else if (act === 'delete') {
    if (!confirm('Eliminare questa foto?')) return;
    await removePhotos([id]);
  } else if (act === 'select' || selected.size > 0) {
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    tile.classList.toggle('selected', selected.has(id));
    updateSelectionUi();
  } else {
    window.open(`/media/${id}/preview`, '_blank', 'noopener');
  }
});

$('select-all').addEventListener('click', () => {
  if (selected.size === photos.length) selected.clear();
  else photos.forEach((p) => selected.add(p.id));
  renderPhotos();
});

$('delete-selected').addEventListener('click', async () => {
  const n = selected.size;
  if (!confirm(`Eliminare definitivamente ${n} ${n === 1 ? 'foto' : 'foto'}?`)) return;
  await removePhotos([...selected]);
});

async function removePhotos(ids) {
  try {
    const { deleted } = await api(`/galleries/${galleryId}/photos/delete`, { method: 'POST', body: { ids } });
    await reload();
    toast(`${deleted} ${deleted === 1 ? 'foto eliminata' : 'foto eliminate'}`);
  } catch (err) { toast(err.message, 'error'); }
}

async function reload() {
  const data = await api(`/galleries/${galleryId}`);
  // Si aggiornano solo i dati che non sono in modifica nel modulo.
  gallery = { ...data.gallery };
  photos = data.photos;
  renderPhotos();
  syncUi();
}

/* ---------- Riordino con trascinamento ---------- */

let dragId = null;
grid.addEventListener('dragstart', (e) => {
  const tile = e.target.closest('.ph');
  if (!tile) return;
  dragId = tile.dataset.id;
  tile.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
});
grid.addEventListener('dragend', () => {
  dragId = null;
  grid.querySelectorAll('.dragging, .drop-before, .drop-after').forEach((el) => el.classList.remove('dragging', 'drop-before', 'drop-after'));
});
grid.addEventListener('dragover', (e) => {
  if (!dragId) return;
  const tile = e.target.closest('.ph');
  if (!tile || tile.dataset.id === dragId) return;
  e.preventDefault();
  const r = tile.getBoundingClientRect();
  const after = e.clientX > r.left + r.width / 2;
  grid.querySelectorAll('.drop-before, .drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'));
  tile.classList.add(after ? 'drop-after' : 'drop-before');
});
grid.addEventListener('drop', async (e) => {
  if (!dragId) return;
  const tile = e.target.closest('.ph');
  if (!tile) return;
  e.preventDefault();
  const after = tile.classList.contains('drop-after');
  const targetId = tile.dataset.id;
  const moving = dragId;
  if (targetId === moving) return;
  const ids = photos.map((p) => p.id).filter((id) => id !== moving);
  let idx = ids.indexOf(targetId);
  if (after) idx += 1;
  ids.splice(idx, 0, moving);
  const byId = new Map(photos.map((p) => [p.id, p]));
  photos = ids.map((id) => byId.get(id));
  renderPhotos();
  try {
    const data = await api(`/galleries/${galleryId}/order`, { method: 'PUT', body: { ids } });
    const wasManual = gallery.sort_by === 'manual';
    gallery.sort_by = data.gallery.sort_by;
    gallery.sort_dir = data.gallery.sort_dir;
    form.elements.sort_by.value = gallery.sort_by;
    form.elements.sort_dir.value = gallery.sort_dir;
    syncUi();
    if (!wasManual) toast('Ordinamento impostato su "personalizzato"');
  } catch (err) {
    toast(err.message, 'error');
    await reload();
  }
});

/* ------------------------------------------------------------------ */
/* Caricamento foto                                                    */
/* ------------------------------------------------------------------ */

const dz = $('dropzone');
const fileInput = $('file-input');
let uploading = false;

fileInput.addEventListener('change', () => {
  enqueue([...fileInput.files]);
  fileInput.value = '';
});
dz.addEventListener('dragover', (e) => {
  if (dragId) return;
  e.preventDefault();
  dz.classList.add('over');
});
dz.addEventListener('dragleave', () => dz.classList.remove('over'));
dz.addEventListener('drop', (e) => {
  if (dragId) return;
  e.preventDefault();
  dz.classList.remove('over');
  enqueue([...e.dataTransfer.files]);
});
// Trascinamento di file anche sull'intera pagina.
document.addEventListener('dragover', (e) => { if (!dragId && e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (dragId || !e.dataTransfer?.files?.length || dz.contains(e.target)) return;
  e.preventDefault();
  enqueue([...e.dataTransfer.files]);
});

const queue = [];
let totals = { files: 0, done: 0, failed: 0, bytes: 0, sentDone: 0 };
const inflight = new Map();
const errorsList = $('upload-errors');

function enqueue(files) {
  const images = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|tiff?|avif|gif|heic|heif)$/i.test(f.name));
  const skipped = files.length - images.length;
  if (skipped) toast(`${skipped} file ignorati perché non sono immagini`, 'error');
  const tooBig = images.filter((f) => f.size > status.maxUploadMb * 1024 * 1024);
  for (const f of tooBig) addError(f.name, `supera ${status.maxUploadMb} MB`);
  const ok = images.filter((f) => !tooBig.includes(f));
  if (!ok.length) return;
  if (!uploading) {
    totals = { files: 0, done: 0, failed: 0, bytes: 0, sentDone: 0 };
    errorsList.innerHTML = '';
    errorsList.hidden = true;
  }
  queue.push(...ok);
  totals.files += ok.length;
  totals.bytes += ok.reduce((s, f) => s + f.size, 0);
  $('upload-status').hidden = false;
  uploading = true;
  updateProgress();
  for (let i = inflight.size; i < 3; i++) next();
}

function addError(name, msg) {
  errorsList.hidden = false;
  errorsList.insertAdjacentHTML('beforeend', `<li>${esc(name)}: ${esc(msg)}</li>`);
  $('upload-status').hidden = false;
}

function updateProgress() {
  const sent = totals.sentDone + [...inflight.values()].reduce((s, v) => s + v, 0);
  const pct = totals.bytes ? Math.min(100, Math.round((sent / totals.bytes) * 100)) : 0;
  $('upload-bar').style.width = `${pct}%`;
  const processed = totals.done + totals.failed;
  $('upload-label').textContent = uploading
    ? `Caricamento ${processed} di ${totals.files} foto…`
    : `${totals.done} foto caricate${totals.failed ? `, ${totals.failed} non riuscite` : ''}`;
  $('upload-pct').textContent = uploading ? `${pct}%` : '';
}

let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => reload().catch(() => {}), 600);
}

function next() {
  const file = queue.shift();
  if (!file) {
    if (inflight.size === 0 && uploading) {
      uploading = false;
      updateProgress();
      reload().catch(() => {});
      if (!totals.failed) setTimeout(() => { if (!uploading) $('upload-status').hidden = true; }, 4000);
    }
    return;
  }
  const xhr = new XMLHttpRequest();
  const fd = new FormData();
  fd.append('photos', file, file.name);
  inflight.set(xhr, 0);
  xhr.upload.onprogress = (e) => { inflight.set(xhr, e.loaded); updateProgress(); };
  xhr.onloadend = () => {
    inflight.delete(xhr);
    totals.sentDone += file.size;
    let data = null;
    try { data = JSON.parse(xhr.responseText); } catch { /* risposta non JSON */ }
    if (xhr.status === 401) { location.href = '/login'; return; }
    if (xhr.status >= 200 && xhr.status < 300) {
      totals.done += data?.photos?.length || 1;
      for (const er of data?.errors || []) { totals.failed++; addError(er.name, er.error); }
      scheduleRefresh();
    } else {
      totals.failed++;
      addError(file.name, data?.error || (xhr.status ? `errore ${xhr.status}` : 'connessione interrotta'));
    }
    updateProgress();
    next();
  };
  xhr.open('POST', `/api/galleries/${galleryId}/photos`);
  xhr.send(fd);
}

/* ------------------------------------------------------------------ */
/* Avvio (dopo che tutte le dichiarazioni del modulo sono inizializzate) */
/* ------------------------------------------------------------------ */

async function loadFavorites() {
  try {
    const d = await api(`/galleries/${galleryId}/favorites`);
    favCounts = d.counts;
    favVisitors = d.visitors;
  } catch { /* non bloccante */ }
  renderFavPanel();
  renderPhotos();
}

function renderFavPanel() {
  const panel = $('fav-panel');
  panel.hidden = favVisitors.length === 0;
  const nameOf = (id) => photos.find((p) => p.id === id)?.name || id;
  $('fav-list').innerHTML = favVisitors.map((v, i) => `
    <div class="fav-visitor">
      <b>${esc(v.name || 'Visitatore anonimo')}</b> <span class="hint">${esc(v.email || '')}</span>
      <div>${v.photo_ids.length} foto <button class="btn btn-sm" type="button" data-copy="${i}">Copia nomi file</button></div>
    </div>`).join('');
  $('fav-list').onclick = (ev) => {
    const b = ev.target.closest('[data-copy]');
    if (b) copyText(favVisitors[Number(b.dataset.copy)].photo_ids.map(nameOf).join('\n'));
  };
}



/* ------------------------------------------------------------------ */
/* Copertina: immagine dedicata e punto focale                         */
/* ------------------------------------------------------------------ */

const coverEditor = $('cover-editor');
const frames = [$('cover-wide'), $('cover-tall')];

function coverSrc() {
  if (gallery.cover_custom) return `/api/public/g/${encodeURIComponent(gallery.slug)}/cover?v=${encodeURIComponent(gallery.cover_custom)}`;
  const id = gallery.cover_photo_id || photos[0]?.id;
  return id ? `/media/${id}/preview` : null;
}

function renderCover() {
  const src = coverSrc();
  coverEditor.hidden = !src || form.elements.cover_style.value === 'none';
  $('cover-reset').hidden = !gallery.cover_custom;
  $('cover-wide').classList.toggle('banner', form.elements.cover_style.value === 'banner');
  for (const f of frames) {
    const img = f.querySelector('img');
    if (src && img.getAttribute('src') !== src) img.src = src;
    img.style.objectPosition = `${gallery.cover_focus_x}% ${gallery.cover_focus_y}%`;
  }
}
form.addEventListener('change', (e) => { if (e.target.name === 'cover_style') renderCover(); });

let focusTimer = null;
function saveFocus() {
  clearTimeout(focusTimer);
  focusTimer = setTimeout(async () => {
    try {
      await api(`/galleries/${galleryId}`, { method: 'PATCH', body: { cover_focus_x: gallery.cover_focus_x, cover_focus_y: gallery.cover_focus_y } });
    } catch (err) { toast(err.message, 'error'); }
  }, 400);
}

for (const frame of frames) {
  const img = frame.querySelector('img');
  let drag = null;
  frame.addEventListener('pointerdown', (e) => {
    if (!img.naturalWidth) return;
    frame.setPointerCapture(e.pointerId);
    frame.classList.add('dragging');
    drag = { x: e.clientX, y: e.clientY, fx: gallery.cover_focus_x, fy: gallery.cover_focus_y };
  });
  frame.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const fw = frame.clientWidth;
    const fh = frame.clientHeight;
    const scale = Math.max(fw / img.naturalWidth, fh / img.naturalHeight);
    const overX = img.naturalWidth * scale - fw;
    const overY = img.naturalHeight * scale - fh;
    const clamp = (v) => Math.min(100, Math.max(0, Math.round(v)));
    // Trascinando l'immagine a destra, si mostra più parte sinistra (il punto focale diminuisce).
    if (overX > 1) gallery.cover_focus_x = clamp(drag.fx - ((e.clientX - drag.x) / overX) * 100);
    if (overY > 1) gallery.cover_focus_y = clamp(drag.fy - ((e.clientY - drag.y) / overY) * 100);
    for (const f of frames) f.querySelector('img').style.objectPosition = `${gallery.cover_focus_x}% ${gallery.cover_focus_y}%`;
  });
  const end = () => { if (drag) { drag = null; frame.classList.remove('dragging'); saveFocus(); } };
  frame.addEventListener('pointerup', end);
  frame.addEventListener('pointercancel', end);
}

$('cover-center').addEventListener('click', () => {
  gallery.cover_focus_x = 50;
  gallery.cover_focus_y = 50;
  renderCover();
  saveFocus();
});

$('cover-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const fd = new FormData();
  fd.append('cover', file);
  try {
    toast('Caricamento della copertina…');
    const res = await fetch(`/api/galleries/${galleryId}/cover`, { method: 'POST', body: fd, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Errore ${res.status}`);
    Object.assign(gallery, { cover_custom: data.gallery.cover_custom, cover_focus_x: data.gallery.cover_focus_x, cover_focus_y: data.gallery.cover_focus_y });
    renderCover();
    toast('Copertina aggiornata');
  } catch (err) { toast(err.message, 'error'); }
});

$('cover-reset').addEventListener('click', async () => {
  try {
    const data = await api(`/galleries/${galleryId}/cover`, { method: 'DELETE' });
    Object.assign(gallery, { cover_custom: '', cover_focus_x: data.gallery.cover_focus_x, cover_focus_y: data.gallery.cover_focus_y });
    renderCover();
    toast('Copertina ripristinata');
  } catch (err) { toast(err.message, 'error'); }
});

fillForm(gallery);
renderPhotos();
loadFavorites();
