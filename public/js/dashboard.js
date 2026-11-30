import { api, esc, toast, formatBytes, formatDate, initTopbar } from './common.js';

await initTopbar();

const list = document.getElementById('list');

async function load() {
  const { galleries } = await api('/galleries');
  const totalPhotos = galleries.reduce((s, g) => s + g.photo_count, 0);
  const totalSize = galleries.reduce((s, g) => s + g.total_size, 0);
  document.getElementById('summary').textContent = galleries.length
    ? `${galleries.length} ${galleries.length === 1 ? 'galleria' : 'gallerie'} · ${totalPhotos} foto · ${formatBytes(totalSize)}`
    : '';

  if (!galleries.length) {
    list.innerHTML = `
      <div class="card empty-state">
        <h2>Nessuna galleria</h2>
        <p>Crea la tua prima galleria, carica le foto e condividi il link con il tuo cliente.</p>
        <button class="btn btn-primary" type="button" data-new>Crea la prima galleria</button>
      </div>`;
    list.querySelector('[data-new]').addEventListener('click', openNew);
    return;
  }

  list.innerHTML = `<div class="gallery-grid">${galleries.map((g) => `
    <a class="card g-card" href="/dashboard/g/${esc(g.id)}">
      <div class="cover">
        ${g.cover_id ? `<img src="/media/${esc(g.cover_id)}/thumb" alt="" loading="lazy">` : '<div class="empty">Nessuna foto</div>'}
        <div class="badges">
          ${g.published ? '' : '<span class="badge draft">Bozza</span>'}
          ${g.has_password ? '<span class="badge lock">Protetta</span>' : ''}
        </div>
      </div>
      <div class="body">
        <h3>${esc(g.title)}</h3>
        <div class="meta">
          <span>${g.photo_count} foto</span>
          ${g.event_date ? `<span>${esc(formatDate(g.event_date))}</span>` : ''}
          <span>${g.view_count} visite</span>
          <span>${g.download_count + g.zip_count} download</span>
        </div>
      </div>
    </a>`).join('')}</div>`;
}

const newDialog = document.getElementById('new-dialog');
function openNew() {
  document.getElementById('new-form').reset();
  newDialog.showModal();
}
document.getElementById('new-btn').addEventListener('click', openNew);

newDialog.addEventListener('close', async () => {
  if (newDialog.returnValue !== 'ok') return;
  const title = document.getElementById('new-title').value.trim();
  if (!title) return;
  try {
    const { gallery } = await api('/galleries', {
      method: 'POST',
      body: { title, event_date: document.getElementById('new-date').value },
    });
    location.href = `/dashboard/g/${gallery.id}`;
  } catch (e) {
    toast(e.message, 'error');
  }
});

const accDialog = document.getElementById('account-dialog');
document.getElementById('account-btn').addEventListener('click', () => {
  document.getElementById('account-form').reset();
  accDialog.showModal();
});
accDialog.addEventListener('close', async () => {
  if (accDialog.returnValue !== 'ok') return;
  try {
    await api('/auth/password', {
      method: 'POST',
      body: { current: document.getElementById('pw-current').value, password: document.getElementById('pw-new').value },
    });
    toast('Password aggiornata');
  } catch (e) {
    toast(e.message, 'error');
  }
});

load().catch((e) => {
  list.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`;
});
