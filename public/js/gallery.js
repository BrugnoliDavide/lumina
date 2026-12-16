import { textColorFor, onAccent } from './colors.js';

const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');
const root = document.getElementById('root');
const apiBase = `/api/public/g/${encodeURIComponent(slug)}`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatDate = (iso) => {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
};
const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-5-5m5 5l5-5M4 21h16"/></svg>';

let G = null;       // impostazioni galleria
let allPhotos = []; // tutte le foto della galleria
let photos = [];    // foto attualmente mostrate (tutte, oppure solo i preferiti)
let favs = new Set();
let onlyFavs = false;
const HEART = '<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0112 7.6 4.3 4.3 0 0119.5 10c0 5.4-7.5 10-7.5 10z"/></svg>';

function applyTheme(g) {
  const s = document.documentElement.style;
  const fg = textColorFor(g.bg_color, g.text_color);
  s.setProperty('--bg', g.bg_color);
  s.setProperty('--fg', fg);
  s.setProperty('--accent', g.accent_color);
  s.setProperty('--on-accent', onAccent(g.accent_color));
  if (g.font === 'sans') s.setProperty('--title-font', 'var(--ui-font)');
  if (g.spacing !== undefined) s.setProperty('--gap', `${g.spacing}px`);
  document.querySelector('meta[name=theme-color]')?.remove();
  document.head.insertAdjacentHTML('beforeend', `<meta name="theme-color" content="${esc(g.bg_color)}">`);
  document.title = g.title;
}

async function load() {
  const res = await fetch(apiBase, { credentials: 'same-origin' });
  if (res.status === 404) {
    root.innerHTML = '<div class="center"><div><h1 style="font-weight:400">Galleria non disponibile</h1><p style="opacity:.7">Il link potrebbe essere errato oppure la galleria non è più online.</p></div></div>';
    return;
  }
  if (!res.ok) throw new Error(`Errore ${res.status}`);
  const data = await res.json();
  applyTheme(data.gallery);
  if (data.locked) return renderLock(data.gallery);
  G = data.gallery;
  OWNER = !!data.owner;
  allPhotos = data.photos;
  photos = allPhotos;
  favs = new Set(data.favorites || []);
  onlyFavs = false;
  renderGallery(data);
}

/* ------------------------------------------------------------------ */
/* Schermata password                                                  */
/* ------------------------------------------------------------------ */

function renderLock(g) {
  root.innerHTML = `
    <div class="center">
      <form class="lock-card" id="lock-form">
        <h1>${esc(g.title)}</h1>
        <p>Questa galleria è protetta. Inserisci la password che ti è stata fornita.</p>
        <input type="password" id="lock-pw" placeholder="Password" autocomplete="current-password" required autofocus aria-label="Password">
        <button class="btn" type="submit">Accedi alla galleria</button>
        <div class="err" id="lock-err" role="alert"></div>
      </form>
    </div>`;
  document.getElementById('lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('lock-err');
    err.textContent = '';
    const res = await fetch(`${apiBase}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('lock-pw').value }),
    });
    if (res.ok) return load();
    const data = await res.json().catch(() => ({}));
    err.textContent = data.error || 'Password non corretta';
  });
}

/* ------------------------------------------------------------------ */
/* Galleria                                                            */
/* ------------------------------------------------------------------ */

let OWNER = false;
const favButton = (id, cls) => (G.allow_favorites && !OWNER
  ? `<button type="button" class="heart-btn ${cls} ${favs.has(id) ? 'on' : ''}" data-fav="${esc(id)}" aria-label="Preferito" aria-pressed="${favs.has(id)}">${HEART}</button>`
  : '');

function toastMsg(text) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'g-toast'; document.body.append(t); }
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), 2600);
}

function updateFavUi() {
  document.querySelectorAll('[data-fav]').forEach((b) => {
    const on = favs.has(b.dataset.fav);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  });
  const lf = document.getElementById('lb-fav');
  if (lf && photos[current]) lf.classList.toggle('on', favs.has(photos[current].id));
  const f = document.getElementById('fav-filter');
  if (f) {
    f.classList.toggle('active', onlyFavs);
    f.setAttribute('aria-pressed', onlyFavs);
    document.getElementById('fav-filter-label').textContent = onlyFavs ? `Tutte le foto` : `Preferiti (${favs.size})`;
  }
  // Con il filtro attivo, "Scarica" riguarda solo i preferiti.
  document.querySelectorAll('[data-zip]').forEach((a) => { a.href = onlyFavs ? `${zipUrl()}?ids=${photos.map((p) => p.id).join(',')}` : zipUrl(); });
  const c = document.getElementById('count');
  if (c) c.textContent = onlyFavs ? `${photos.length} preferite` : `${allPhotos.length} foto`;
}

// Prima volta: chiede (facoltativamente) nome ed email, così il fotografo sa chi ha scelto cosa.
function askIdentity() {
  return new Promise((resolve) => {
    const dlg = document.createElement('div');
    dlg.className = 'modal-back';
    dlg.innerHTML = `<form class="modal" role="dialog" aria-modal="true" aria-label="I tuoi preferiti">
      <h2>I tuoi preferiti</h2>
      <p>Lascia nome ed email: il fotografo vedrà quali foto hai scelto. Puoi anche saltare questo passaggio.</p>
      <input class="m-in" name="name" placeholder="Nome" maxlength="80" autocomplete="name">
      <input class="m-in" name="email" type="email" placeholder="Email (facoltativa)" maxlength="120" autocomplete="email">
      <div class="m-actions"><button type="button" class="btn btn-outline" data-skip>Salta</button><button type="submit" class="btn">Continua</button></div>
    </form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    form.name.focus();
    const done = (v) => { dlg.remove(); resolve(v); };
    form.addEventListener('submit', (e) => { e.preventDefault(); done({ name: form.name.value.trim(), email: form.email.value.trim() }); });
    dlg.querySelector('[data-skip]').addEventListener('click', () => done({}));
  });
}

async function toggleFav(id) {
  const on = !favs.has(id);
  let ident = {};
  const key = `lumina_ident_${slug}`;
  if (on) {
    const saved = localStorage.getItem(key);
    if (saved === null) { ident = await askIdentity(); localStorage.setItem(key, JSON.stringify(ident)); } else ident = JSON.parse(saved);
  }
  if (on) favs.add(id); else favs.delete(id);
  updateFavUi();
  try {
    const res = await fetch(`${apiBase}/favorite`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photo_id: id, on, ...ident }) });
    if (!res.ok) throw new Error();
  } catch {
    if (on) favs.delete(id); else favs.add(id);
    updateFavUi();
    toastMsg('Impossibile salvare il preferito, riprova');
  }
}

const canZip = () => G.allow_download && G.allow_zip && photos.length > 0;
const zipUrl = () => `${apiBase}/download`;

function renderGallery(data) {
  const g = G;
  const date = formatDate(g.event_date);
  const showHero = g.cover && g.cover_style !== 'none';
  const zipBtn = (cls = '') => (canZip()
    ? `<a class="btn ${cls}" href="${zipUrl()}" download data-zip>${DOWNLOAD_ICON}<span>Scarica <span class="btn-label-long">tutte le foto</span></span></a>`
    : '');

  root.innerHTML = `
    ${data.preview ? '<p class="notice">Anteprima: questa galleria non è pubblicata ed è visibile solo a te.</p>' : ''}
    ${showHero ? `
      <header class="hero ${g.cover_style === 'banner' ? 'banner' : ''}">
        <img src="${esc(g.cover.src)}" alt="" fetchpriority="high" style="object-position:${Number(g.cover_focus_x)}% ${Number(g.cover_focus_y)}%">
        <div class="inner">
          <h1>${esc(g.title)}</h1>
          ${date ? `<div class="date">${esc(date)}</div>` : ''}
          ${g.cover_style === 'hero' && photos.length ? '<a class="btn btn-outline enter" href="#foto">Guarda le foto</a>' : ''}
        </div>
      </header>` : ''}
    <section class="intro ${showHero ? 'after-hero' : ''}">${
      showHero
        ? (g.description ? `<p class="desc">${esc(g.description)}</p>` : '')
        : `<h1>${esc(g.title)}</h1>${date ? `<div class="date">${esc(date)}</div>` : ''}${g.description ? `<p class="desc">${esc(g.description)}</p>` : ''}`
    }</section>
    <div class="toolbar" id="foto">
      <span class="t">${esc(g.title)}</span>
      <span class="count" id="count">${photos.length} foto</span>
      ${G.allow_favorites && !data.owner ? `<button class="btn btn-sm btn-outline" id="fav-filter" type="button" aria-pressed="false">${HEART}<span id="fav-filter-label"></span></button>` : ''}
      ${zipBtn('btn-sm')}
    </div>
    <main class="photos ${g.layout === 'grid' ? 'grid' : ''}" id="photos"></main>
    <footer>
      ${photos.length ? '' : '<p>Le foto saranno disponibili a breve.</p>'}
      ${photos.length > 12 ? zipBtn() : ''}
      <div>${photos.length} foto</div>
    </footer>`;

  // Se il cliente usa il pulsante "Guarda le foto", scorrimento morbido.
  root.querySelector('.enter')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('foto').scrollIntoView({ behavior: 'smooth' });
  });
  const toolbar = document.getElementById('foto');
  new IntersectionObserver(([en]) => toolbar.classList.toggle('stuck', en.intersectionRatio < 1), { threshold: [1], rootMargin: '-1px 0px 0px 0px' }).observe(toolbar);

  if (!g.allow_download) {
    document.addEventListener('contextmenu', (e) => { if (e.target.tagName === 'IMG') e.preventDefault(); });
  }

  buildTiles();
  layout();
  updateFavUi();
  document.getElementById('fav-filter')?.addEventListener('click', () => {
    if (!onlyFavs && !favs.size) return toastMsg('Tocca il cuore su una foto per aggiungerla ai preferiti');
    onlyFavs = !onlyFavs;
    photos = onlyFavs ? allPhotos.filter((p) => favs.has(p.id)) : allPhotos;
    buildTiles();
    layout();
    updateFavUi();
    window.scrollTo({ top: 0 });
  });
  let raf = null;
  let lastW = 0;
  new ResizeObserver(() => {
    const w = document.getElementById('photos').clientWidth;
    if (w === lastW) return;
    lastW = w;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(layout);
  }).observe(document.getElementById('photos'));

  openFromHash();
}

function buildTiles() {
  const box = document.getElementById('photos');
  box.innerHTML = photos.map((p, i) => `
    <a class="tile" href="#${esc(p.id)}" data-i="${i}" aria-label="Apri foto ${i + 1}">
      ${favButton(p.id, 'tile-fav')}
      <img src="/media/${esc(p.id)}/thumb" alt="${G.show_filenames ? esc(p.name) : ''}" loading="${i < 12 ? 'eager' : 'lazy'}" decoding="async" draggable="false">
    </a>`).join('');
  box.querySelectorAll('img').forEach((img) => {
    if (img.complete) img.classList.add('loaded');
    else img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
  });
  box.onclick = (e) => {
    const a = e.target.closest('.tile');
    if (!a) return;
    e.preventDefault();
    const heart = e.target.closest('.tile-fav');
    if (heart) { toggleFav(photos[Number(a.dataset.i)].id); return; }
    openLightbox(Number(a.dataset.i));
  };
}

// Calcolo della disposizione: "righe" (giustificata), "mosaico" (colonne) o "quadrati" (CSS grid).
function layout() {
  const box = document.getElementById('photos');
  if (!box || !photos.length) return;
  const W = box.clientWidth;
  const gap = G.spacing;
  const small = W < 640;
  const tiles = box.children;

  if (G.layout === 'grid') {
    const cell = { s: 150, m: 220, l: 320 }[G.thumb_size] * (small ? 0.62 : 1);
    box.style.setProperty('--cell', `${Math.round(cell)}px`);
    box.style.height = '';
    return;
  }

  if (G.layout === 'masonry') {
    const target = { s: 220, m: 300, l: 420 }[G.thumb_size];
    let cols = Math.max(1, Math.round(W / target));
    if (small) cols = G.thumb_size === 'l' ? 1 : 2;
    const colW = (W - gap * (cols - 1)) / cols;
    const heights = new Array(cols).fill(0);
    photos.forEach((p, i) => {
      const c = heights.indexOf(Math.min(...heights));
      const h = colW * (p.h / p.w);
      Object.assign(tiles[i].style, { left: `${c * (colW + gap)}px`, top: `${heights[c]}px`, width: `${colW}px`, height: `${h}px` });
      heights[c] += h + gap;
    });
    box.style.height = `${Math.max(...heights) - gap}px`;
    return;
  }

  // Righe giustificate: ogni riga riempie la larghezza mantenendo le proporzioni.
  const targetH = { s: 170, m: 250, l: 360 }[G.thumb_size] * (small ? 0.6 : 1);
  let y = 0;
  let row = [];
  let rowAR = 0;
  const place = (items, h) => {
    let x = 0;
    for (const { i, ar } of items) {
      const w = ar * h;
      Object.assign(tiles[i].style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      x += w + gap;
    }
    y += h + gap;
  };
  photos.forEach((p, i) => {
    const ar = Math.min(Math.max(p.w / p.h, 0.25), 4);
    row.push({ i, ar });
    rowAR += ar;
    const rowW = rowAR * targetH + gap * (row.length - 1);
    if (rowW >= W) {
      place(row, (W - gap * (row.length - 1)) / rowAR);
      row = [];
      rowAR = 0;
    }
  });
  if (row.length) place(row, Math.min(targetH, (W - gap * (row.length - 1)) / rowAR));
  box.style.height = `${Math.max(0, y - gap)}px`;
}

/* ------------------------------------------------------------------ */
/* Visualizzazione singola (lightbox)                                  */
/* ------------------------------------------------------------------ */

const lb = document.getElementById('lightbox');
const lbImg = document.getElementById('lb-img');
const lbSpinner = document.getElementById('lb-spinner');
let current = -1;
let loadToken = 0;
let pushedEntry = false; // true se l'apertura ha aggiunto una voce alla cronologia del browser

function openLightbox(i, push = true) {
  if (i < 0 || i >= photos.length) return;
  const wasOpen = !lb.hidden;
  current = i;
  lb.hidden = false;
  document.body.classList.add('no-scroll');
  const p = photos[i];
  const url = `#${p.id}`;
  if (push && !wasOpen) {
    history.pushState({ lb: true }, '', url);
    pushedEntry = true;
  } else {
    history.replaceState(history.state, '', url);
  }
  show(p);
}

function show(p) {
  const token = ++loadToken;
  document.getElementById('lb-counter').textContent = `${current + 1} / ${photos.length}`;
  document.getElementById('lb-name').textContent = G.show_filenames ? p.name : '';
  const dl = document.getElementById('lb-download');
  dl.hidden = !G.allow_download;
  dl.href = `/media/${p.id}/original?dl=1`;
  const lf = document.getElementById('lb-fav');
  lf.hidden = !G.allow_favorites || !!OWNER;
  lf.classList.toggle('on', favs.has(p.id));
  lf.setAttribute('aria-pressed', favs.has(p.id));
  document.getElementById('lb-prev').disabled = current === 0;
  document.getElementById('lb-next').disabled = current === photos.length - 1;

  // Prima la miniatura (già in cache), poi l'immagine ad alta risoluzione.
  lbImg.src = `/media/${p.id}/thumb`;
  lbImg.alt = G.show_filenames ? p.name : `Foto ${current + 1}`;
  lbSpinner.hidden = false;
  const hi = new Image();
  hi.onload = () => { if (token === loadToken) { lbImg.src = hi.src; lbSpinner.hidden = true; } };
  hi.onerror = () => { if (token === loadToken) lbSpinner.hidden = true; };
  hi.src = `/media/${p.id}/preview`;

  // Precaricamento delle foto adiacenti.
  for (const j of [current + 1, current - 1]) {
    if (photos[j]) new Image().src = `/media/${photos[j].id}/preview`;
  }
}

function closeLightbox(fromPop = false) {
  if (lb.hidden) return;
  lb.hidden = true;
  document.body.classList.remove('no-scroll');
  lbImg.removeAttribute('src');
  const tile = document.querySelector(`.tile[data-i="${current}"]`);
  if (!fromPop && pushedEntry) history.back();
  else if (!fromPop) history.replaceState(null, '', location.pathname + location.search);
  pushedEntry = false;
  tile?.focus({ preventScroll: true });
  tile?.scrollIntoView({ block: 'nearest' });
}

const go = (d) => { if (photos[current + d]) openLightbox(current + d, false); };

document.getElementById('lb-fav').addEventListener('click', () => { if (photos[current]) toggleFav(photos[current].id); });
document.getElementById('lb-close').addEventListener('click', () => closeLightbox());
document.getElementById('lb-prev').addEventListener('click', () => go(-1));
document.getElementById('lb-next').addEventListener('click', () => go(1));
document.getElementById('lb-stage').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeLightbox();
});

document.addEventListener('keydown', (e) => {
  if (lb.hidden) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
});

// Scorrimento con il dito su smartphone e tablet.
let touchX = null;
let touchY = null;
const stage = document.getElementById('lb-stage');
stage.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) { touchX = null; return; }
  touchX = e.touches[0].clientX;
  touchY = e.touches[0].clientY;
}, { passive: true });
stage.addEventListener('touchmove', (e) => {
  if (touchX === null || e.touches.length !== 1) return;
  const dx = e.touches[0].clientX - touchX;
  if (Math.abs(dx) > Math.abs(e.touches[0].clientY - touchY)) lbImg.style.transform = `translateX(${dx * 0.4}px)`;
}, { passive: true });
stage.addEventListener('touchend', (e) => {
  lbImg.style.transform = '';
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  const dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
  else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) closeLightbox();
});

window.addEventListener('popstate', () => {
  if (!G) return;
  const i = photos.findIndex((p) => `#${p.id}` === location.hash);
  if (i >= 0) openLightbox(i, false);
  else closeLightbox(true);
});

function openFromHash() {
  const i = photos.findIndex((p) => `#${p.id}` === location.hash);
  if (i >= 0) openLightbox(i, false);
}

load().catch((err) => {
  root.innerHTML = `<div class="center"><p>Impossibile caricare la galleria (${esc(err.message)}). Riprova più tardi.</p></div>`;
});
