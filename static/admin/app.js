/* PixelVault admin panel — vanilla JS, no build step */
(() => {
  'use strict';

  // ── Utils ────────────────────────────────────────────────────────────────
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
  };
  const nf = new Intl.NumberFormat();
  const num = (n) => nf.format(n ?? 0);
  const fmtKB = (kb) => {
    kb = Number(kb) || 0;
    if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
    if (kb < 1024 * 1024) return `${(kb / 1024).toFixed(kb < 10240 ? 2 : 1)} MB`;
    return `${(kb / 1024 / 1024).toFixed(2)} GB`;
  };
  const fmtMB = (mb) => fmtKB((Number(mb) || 0) * 1024);
  const shortId = (id) => (id ? `${id.slice(0, 8)}…` : '');
  const fullDate = (iso) => (iso ? new Date(iso).toLocaleString() : '');
  const ago = (iso) => {
    if (!iso) return '';
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    const units = [['y', 31536000], ['mo', 2592000], ['d', 86400], ['h', 3600], ['m', 60]];
    for (const [u, sec] of units) if (s >= sec) return `${Math.floor(s / sec)}${u} ago`;
    return 'just now';
  };
  const savedPct = (orig, kb) => (orig ? Math.max(0, Math.round(100 * (1 - kb / orig))) : 0);

  // ── Item helpers (optimized images + any file) ───────────────────────────
  const TYPES = {
    optimized: { label: 'Optimized images', short: 'Optimized', icon: 'images' },
    image: { label: 'Image files', short: 'Image', icon: 'images' },
    video: { label: 'Video', short: 'Video', icon: 'video' },
    audio: { label: 'Audio', short: 'Audio', icon: 'audio' },
    document: { label: 'Documents', short: 'Document', icon: 'doc' },
    text: { label: 'Text & code', short: 'Text', icon: 'code' },
    archive: { label: 'Archives', short: 'Archive', icon: 'archive' },
    other: { label: 'Other', short: 'Other', icon: 'file' },
  };
  const typeKey = (it) => (it.kind === 'image' ? 'optimized' : (TYPES[it.category] ? it.category : 'other'));
  const imgUrl = (id, variant = 'thumb') => `/image?image_id=${encodeURIComponent(id)}&variant=${variant}`;
  const thumbUrl = (it) => (it.kind === 'image' || it.has_preview ? `/files/${encodeURIComponent(it.id)}/preview` : null);
  const fileUrl = (it, download = false) => (it.kind === 'image'
    ? imgUrl(it.id, 'large')
    : `/files/${encodeURIComponent(it.id)}${download ? '?download=1' : ''}`);
  const extOf = (name) => { const m = /\.([a-z0-9]{1,6})$/i.exec(name || ''); return m ? m[1].toUpperCase() : ''; };
  const nameOf = (it) => it.filename || (it.kind === 'image' ? `Image ${shortId(it.id)}` : shortId(it.id));
  const typeLabel = (it) => {
    const k = typeKey(it);
    return k === 'optimized' ? 'Optimized image' : (extOf(it.filename) || TYPES[k].short);
  };
  const typeVar = (k) => `--tc: var(--t-${k})`;
  const fileIcon = (it, cls = '') => {
    const k = typeKey(it);
    return `<div class="ficon ${cls}" style="${typeVar(k)}">${icon(TYPES[k].icon)}<span>${esc(extOf(it.filename) || TYPES[k].short)}</span></div>`;
  };
  // thumbnail <img> with an icon fallback if it fails to load
  const visual = (it, cls) => {
    const t = thumbUrl(it);
    if (!t) return fileIcon(it, cls);
    return `<img class="${cls}" loading="lazy" src="${t}" alt="" data-fallback="${esc(typeKey(it))}" data-ext="${esc(extOf(it.filename))}">`;
  };
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.fallback) return;
    const k = img.dataset.fallback;
    const div = document.createElement('div');
    div.className = `ficon ${img.className}`;
    div.style.cssText = typeVar(k);
    div.innerHTML = `${icon(TYPES[k].icon)}<span>${esc(img.dataset.ext || TYPES[k].short)}</span>`;
    img.replaceWith(div);
  }, true);

  const ICON = {
    overview: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    images: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
    library: '<path d="M4 4h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    system: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    ext: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    left: '<path d="m15 18-6-6 6-6"/>', right: '<path d="m9 18 6-6-6-6"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5"/><path d="M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/>',
    saved: '<path d="M20 6 9 17l-5-5"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 15v3M12 10v8M17 6v12"/>',
    file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
    doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    code: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M10 13l-2 2 2 2M14 13l2 2-2 2"/>',
    video: '<rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3"/>',
    audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    archive: '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
  };
  const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name] || ''}</svg>`;

  function toast(msg, err = false) {
    const t = document.createElement('div');
    t.className = `toast${err ? ' err' : ''}`;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), err ? 5000 : 2200);
  }

  async function copy(text, label = 'Copied') {
    try { await navigator.clipboard.writeText(text); toast(label); }
    catch (e) { toast('Copy failed', true); }
  }

  // ── API ──────────────────────────────────────────────────────────────────
  class AuthError extends Error {}

  async function api(path, { method = 'GET', json, body } = {}) {
    const headers = { 'X-PixelVault': '1' };
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, {
      method, headers, credentials: 'same-origin',
      body: json !== undefined ? JSON.stringify(json) : body,
    });
    if (res.status === 401 && !path.startsWith('/admin/auth/')) { showLogin(); throw new AuthError('Signed out'); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) {
      const d = data && data.detail;
      throw new Error(typeof d === 'string' ? d : (Array.isArray(d) ? d.map((x) => x.msg).join(', ') : res.statusText));
    }
    return data;
  }

  const fail = (e) => { if (!(e instanceof AuthError)) toast(e.message || 'Something went wrong', true); };

  // ── State ────────────────────────────────────────────────────────────────
  const state = {
    me: null,
    config: null,
    system: null,
    lib: { q: '', user_id: '', type: '', sort: 'newest', page: 1, per_page: 24, view: store.get('pv-view', 'grid'), selected: new Set(), items: [], total: 0 },
    uploads: [],
  };

  const ROUTES = {
    overview: { title: 'Overview', icon: 'overview', render: renderOverview },
    library: { title: 'Library', icon: 'library', render: renderLibrary },
    upload: { title: 'Upload', icon: 'upload', render: renderUpload },
    lookup: { title: 'Lookup', icon: 'search', render: renderLookup },
    system: { title: 'System', icon: 'system', render: renderSystem },
  };
  const ALIASES = { images: 'library' };   // old links

  // ── Auth ─────────────────────────────────────────────────────────────────
  function showLogin(message) {
    state.me = null;
    $('#boot').hidden = true;
    $('#shell').hidden = true;
    $('#login').hidden = false;
    closeOverlay();
    const errBox = $('#login-error');
    if (message) { errBox.className = 'alert'; errBox.textContent = message; errBox.hidden = false; }
    initGoogle();
  }

  let googleReady = false;
  async function initGoogle() {
    if (!state.config) {
      try { state.config = await api('/admin/auth/config'); } catch (e) { state.config = { configured: false }; }
    }
    const errBox = $('#login-error');
    if (!state.config.configured) {
      errBox.className = 'alert info';
      errBox.innerHTML = 'Google sign-in isn\'t configured. Set <code>GOOGLE_CLIENT_ID</code> and <code>ADMIN_ALLOWED_EMAILS</code> in <code>.env</code> and restart the server.';
      errBox.hidden = false;
      return;
    }
    for (let i = 0; i < 100 && !(window.google && google.accounts && google.accounts.id); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!(window.google && google.accounts && google.accounts.id)) {
      errBox.className = 'alert';
      errBox.textContent = 'Couldn\'t load Google sign-in. Check your connection or ad blocker and reload.';
      errBox.hidden = false;
      return;
    }
    if (!googleReady) {
      google.accounts.id.initialize({
        client_id: state.config.client_id,
        callback: onGoogleCredential,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      googleReady = true;
    }
    $('#gbtn').innerHTML = '';
    google.accounts.id.renderButton($('#gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', width: 280 });
  }

  async function onGoogleCredential(resp) {
    const errBox = $('#login-error');
    errBox.hidden = true;
    try {
      const r = await api('/admin/auth/google', { method: 'POST', json: { credential: resp.credential } });
      state.me = r.user;
      startApp();
    } catch (e) {
      errBox.className = 'alert';
      errBox.textContent = e.message;
      errBox.hidden = false;
    }
  }

  async function logout() {
    try { await api('/admin/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    try { window.google && google.accounts.id.disableAutoSelect(); } catch (e) { /* ignore */ }
    showLogin();
  }

  // ── Shell ────────────────────────────────────────────────────────────────
  function buildShell() {
    $('#nav').innerHTML = Object.entries(ROUTES)
      .map(([k, r]) => `<a href="#/${k}" data-route="${k}">${icon(r.icon)}<span>${r.title}</span></a>`)
      .join('');
    $('#menu-btn').innerHTML = icon('menu');
    $('#topsearch-icon').outerHTML = icon('search');
    $('#topsearch input').placeholder = 'Search name, id, user_id…';
    updateThemeIcon();
    $('#menu-btn').onclick = () => $('#shell').classList.toggle('nav-open');
    $('#nav').onclick = () => $('#shell').classList.remove('nav-open');
    $('#logout-btn').onclick = logout;
    $('#theme-btn').onclick = toggleTheme;
    $('#topsearch').onsubmit = (e) => {
      e.preventDefault();
      const q = e.target.q.value.trim();
      Object.assign(state.lib, { q, user_id: '', type: '', page: 1 });
      e.target.q.value = '';
      if (currentRoute() === 'library') renderRoute(); else location.hash = '#/library';
    };
  }

  function isDark() {
    const t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function updateThemeIcon() { $('#theme-btn').innerHTML = icon(isDark() ? 'sun' : 'moon'); }
  function toggleTheme() {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store.set('pv-theme', next);
    updateThemeIcon();
  }

  let shellBuilt = false;
  async function startApp() {
    $('#boot').hidden = true;
    $('#login').hidden = true;
    $('#shell').hidden = false;
    if (!shellBuilt) { buildShell(); shellBuilt = true; }
    const me = state.me;
    $('#user-email').textContent = me.email;
    $('#avatar').innerHTML = me.picture
      ? `<img src="${esc(me.picture)}" alt="" referrerpolicy="no-referrer">`
      : esc((me.name || me.email)[0].toUpperCase());
    $('#avatar').title = me.email;
    try {
      state.system = await api('/admin/api/system');
      $('#version').textContent = state.system.version;
      $('#status-dot').classList.remove('bad');
      $('#status-text').textContent = 'Online';
    } catch (e) {
      $('#status-dot').classList.add('bad');
      $('#status-text').textContent = 'Error';
    }
    if (!location.hash) location.hash = '#/overview';
    renderRoute();
  }

  function currentRoute() {
    let key = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'overview';
    key = ALIASES[key] || key;
    return ROUTES[key] ? key : 'overview';
  }

  function renderRoute() {
    if (!state.me) return;
    const key = currentRoute();
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === key));
    $('#page-title').textContent = ROUTES[key].title;
    document.title = `${ROUTES[key].title} · PixelVault Admin`;
    closeOverlay();
    // fresh container per render so event listeners never stack up
    const page = document.createElement('div');
    $('#view').replaceChildren(page);
    ROUTES[key].render(page);
  }
  window.addEventListener('hashchange', renderRoute);

  // ── Overlay: drawer + confirm modal ──────────────────────────────────────
  function closeOverlay() {
    $$('#overlay video, #overlay audio').forEach((m) => m.pause());
    $('#overlay').innerHTML = '';
    document.removeEventListener('keydown', escClose);
  }
  function escClose(e) {
    if (e.key !== 'Escape') return;
    if ($('#overlay .modal')) { $('#overlay .modal').dispatchEvent(new Event('cancel')); return; }
    closeOverlay();
  }

  function confirmDialog({ title, body, okLabel = 'Delete' }) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="scrim top"></div>
        <div class="modal" role="dialog" aria-modal="true">
          <div class="mb"><div class="ic">${icon('alert')}</div><div><h3>${esc(title)}</h3><p>${body}</p></div></div>
          <div class="mf"><button class="btn" data-a="cancel">Cancel</button><button class="btn danger" data-a="ok">${icon('trash')}${esc(okLabel)}</button></div>
        </div>`;
      $('#overlay').appendChild(wrap);
      const done = (v) => { wrap.remove(); resolve(v); };
      const modal = $('.modal', wrap);
      modal.addEventListener('cancel', () => done(false));
      $('.scrim', wrap).onclick = () => done(false);
      $('[data-a=cancel]', wrap).onclick = () => done(false);
      $('[data-a=ok]', wrap).onclick = () => done(true);
      document.addEventListener('keydown', escClose);
      $('[data-a=cancel]', wrap).focus();
    });
  }

  async function deleteItems(ids, name) {
    const many = ids.length > 1;
    const ok = await confirmDialog({
      title: many ? `Delete ${ids.length} items?` : 'Delete this item?',
      body: many
        ? 'Each item\'s stored data and metadata will be removed. This can\'t be undone.'
        : `<b>${esc(name || ids[0])}</b><br>Its stored data and metadata will be removed. This can't be undone.`,
    });
    if (!ok) return false;
    try {
      if (many) {
        const r = await api('/admin/api/objects/bulk-delete', { method: 'POST', json: { ids } });
        toast(`Deleted ${r.deleted.length} item${r.deleted.length === 1 ? '' : 's'}${r.failed.length ? `, ${r.failed.length} failed` : ''}`, !!r.failed.length);
      } else {
        await api(`/admin/api/objects/${encodeURIComponent(ids[0])}`, { method: 'DELETE' });
        toast('Deleted');
      }
      return true;
    } catch (e) { fail(e); return false; }
  }

  // ── Detail drawer ────────────────────────────────────────────────────────
  const TEXT_PREVIEW_BYTES = 200 * 1024;

  function previewHtml(it) {
    const url = fileUrl(it);
    const cat = it.category;
    const ct = it.content_type || '';
    if (it.kind === 'image') return '<div class="preview"><img id="vimg" alt="Preview"></div>';
    if (cat === 'image') {
      const src = it.size_kb > 20 * 1024 && it.has_preview ? thumbUrl(it) : url;
      return `<div class="preview"><img src="${src}" alt="Preview" data-fallback="image" data-ext="${esc(extOf(it.filename))}"></div>`;
    }
    if (cat === 'video') return `<div class="preview dark"><video controls preload="metadata" src="${url}"></video></div>`;
    if (cat === 'audio') return `<div class="preview audio">${fileIcon(it, 'big')}<audio controls preload="metadata" src="${url}"></audio></div>`;
    if (ct === 'application/pdf') return `<div class="preview pdf"><iframe src="${url}" title="PDF preview"></iframe></div>`;
    if (cat === 'text') return '<div class="preview text"><pre id="txt">Loading…</pre></div>';
    return `<div class="preview none">${fileIcon(it, 'big')}<div class="muted">No preview for this file type</div>
      <a class="btn sm" href="${fileUrl(it, true)}">${icon('download')}Download to open</a></div>`;
  }

  async function loadTextPreview(it) {
    const pre = $('#txt');
    if (!pre) return;
    try {
      const res = await fetch(`/files/${encodeURIComponent(it.id)}?view=text`, { headers: { Range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` } });
      if (!res.ok && res.status !== 206) throw new Error(res.statusText);
      let text = await res.text();
      const partial = it.size_kb * 1024 > TEXT_PREVIEW_BYTES;
      if (it.content_type === 'application/json' && !partial) {
        try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* show raw */ }
      }
      pre.textContent = text + (partial ? `\n\n… showing the first ${fmtKB(TEXT_PREVIEW_BYTES / 1024)} of ${fmtKB(it.size_kb)}` : '');
    } catch (e) { pre.textContent = `Couldn't load preview: ${e.message}`; }
  }

  async function openDetail(id, onChange) {
    closeOverlay();
    let it;
    try { it = await api(`/admin/api/objects/${encodeURIComponent(id)}`); } catch (e) { fail(e); return; }
    const isImg = it.kind === 'image';
    const variants = (state.system && state.system.variants) || [
      { name: 'thumb', max_px: 150, quality: 40 }, { name: 'medium', max_px: 720, quality: 72 }, { name: 'large', max_px: 1080, quality: 85 },
    ];
    let current = 'medium';
    const absUrl = location.origin + fileUrl(it);
    const kvRow = (label, value, copyVal, mono = true) => `
      <div><dt>${label}</dt><dd class="${mono ? 'id' : ''}" title="${esc(value)}">${esc(value)}</dd>
      ${copyVal ? `<button class="btn sm icon ghost" data-copy="${esc(copyVal)}" title="Copy">${icon('copy')}</button>` : '<span></span>'}</div>`;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="scrim"></div>
      <aside class="drawer" role="dialog" aria-label="Item details">
        <div class="drawer-head">
          <div class="dh-title"><h2 title="${esc(nameOf(it))}">${esc(nameOf(it))}</h2>
            <div class="sub"><span class="tag" style="${typeVar(typeKey(it))}">${esc(typeLabel(it))}</span> <span class="pill">${esc(it.user_id)}</span></div></div>
          <button class="btn icon ghost" data-a="close" aria-label="Close">${icon('x')}</button>
        </div>
        <div class="drawer-body">
          ${isImg ? `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <div class="seg" id="vseg">${variants.map((v) => `<button data-v="${v.name}" class="${v.name === current ? 'on' : ''}">${v.name[0].toUpperCase() + v.name.slice(1)}</button>`).join('')}</div>
            <span class="muted" id="vsize"></span></div>` : ''}
          ${previewHtml(it)}

          <div class="section-title">Metadata</div>
          <dl class="kv">
            ${kvRow(isImg ? 'image_id' : 'file_id', it.id, it.id)}
            ${kvRow('meta_id', it.meta_id, it.meta_id)}
            ${kvRow('user_id', it.user_id, it.user_id)}
            ${it.filename ? kvRow('Filename', it.filename, it.filename, false) : ''}
            ${isImg ? '' : kvRow('Content type', it.content_type || '—', null)}
            ${kvRow(isImg ? 'Original' : 'Size', [it.original_res, fmtKB(it.size_kb)].filter(Boolean).join(' · '), null, false)}
            ${kvRow('MD5 checksum', it.checksum || '—', it.checksum)}
            ${kvRow('Uploaded', `${fullDate(it.uploaded_at)} (${ago(it.uploaded_at)})`, it.uploaded_at, false)}
            ${kvRow('Public URL', absUrl, absUrl)}
          </dl>

          ${isImg ? `<div class="section-title">Variants</div>
          <div class="card"><div class="table-wrap"><table>
            <thead><tr><th>Variant</th><th class="num">Max px</th><th class="num">Quality</th><th class="num">Size</th><th class="num">Saved</th></tr></thead>
            <tbody>${variants.map((v) => {
              const kb = (it.variants[v.name] || {}).size_kb || 0;
              return `<tr><td>${v.name}</td><td class="num">${v.max_px}</td><td class="num">${v.quality}</td><td class="num">${fmtKB(kb)}</td><td class="num"><span class="badge ok">${savedPct(it.size_kb, kb)}%</span></td></tr>`;
            }).join('')}</tbody>
          </table></div></div>` : ''}
        </div>
        <div class="drawer-foot">
          <a class="btn" id="d-open" target="_blank" rel="noopener" href="${fileUrl(it)}">${icon('ext')}Open</a>
          <a class="btn" id="d-dl" href="${fileUrl(it, true)}" download="${esc(it.filename || '')}">${icon('download')}Download</a>
          <button class="btn" data-copy="${esc(absUrl)}">${icon('link')}Copy link</button>
          <div style="flex:1"></div>
          <button class="btn danger-ghost" data-a="delete">${icon('trash')}Delete</button>
        </div>
      </aside>`;
    $('#overlay').appendChild(wrap);

    if (isImg) {
      const setVariant = (name) => {
        current = name;
        const url = imgUrl(it.id, name);
        $('#vimg').src = url;
        $('#d-open').href = url;
        $('#d-dl').href = url;
        $('#d-dl').setAttribute('download', `${(it.filename || it.id).replace(/\.[^.]+$/, '')}_${name}.jpg`);
        $('#vsize').textContent = fmtKB((it.variants[name] || {}).size_kb);
        $$('#vseg button').forEach((b) => b.classList.toggle('on', b.dataset.v === name));
      };
      setVariant(current);
      $('#vseg').onclick = (e) => { const b = e.target.closest('button'); if (b) setVariant(b.dataset.v); };
    }
    if (!isImg && it.category === 'text') loadTextPreview(it);

    $('.scrim', wrap).onclick = closeOverlay;
    $('[data-a=close]', wrap).onclick = closeOverlay;
    wrap.addEventListener('click', (e) => { const c = e.target.closest('[data-copy]'); if (c) copy(c.dataset.copy); });
    $('[data-a=delete]', wrap).onclick = async () => {
      if (await deleteItems([it.id], nameOf(it))) { closeOverlay(); onChange && onChange(); }
    };
    document.addEventListener('keydown', escClose);
  }

  // ── Overview ─────────────────────────────────────────────────────────────
  async function renderOverview(view) {
    view.innerHTML = '<div class="empty">Loading…</div>';
    let s;
    try { s = await api('/admin/api/stats'); } catch (e) { fail(e); view.innerHTML = '<div class="empty">Couldn\'t load stats.</div>'; return; }
    if (currentRoute() !== 'overview') return;

    const typeTotal = s.by_type.reduce((a, t) => a + t.mb, 0) || 1;
    const disk = s.disk && s.disk.free_gb !== undefined ? `${s.disk.free_gb} GB free of ${s.disk.total_gb} GB` : 'all stored data';
    view.innerHTML = `
      <div class="stack">
        <div class="grid stats">
          <div class="card stat"><div class="label">${icon('library')}Stored items</div><div class="value">${num(s.total_objects)}</div><div class="hint">${num(s.total_images)} optimized images · ${num(s.total_files)} files</div></div>
          <div class="card stat"><div class="label">${icon('db')}Storage used</div><div class="value">${fmtMB(s.stored_mb)}</div><div class="hint">${esc(disk)}</div></div>
          <div class="card stat"><div class="label">${icon('users')}Users</div><div class="value">${num(s.total_users)}</div><div class="hint">distinct user_id values</div></div>
          <div class="card stat"><div class="label">${icon('chart')}Uploads (30 days)</div><div class="value">${num(s.uploads_30d)}</div><div class="hint">+${num(s.uploads_today)} today</div></div>
        </div>

        <div class="grid two">
          <div class="card">
            <div class="card-head"><div><h2>Uploads</h2><div class="sub">Last 30 days</div></div>
              <div class="chart-legend"><span><i style="background:var(--t-optimized)"></i>Optimized images</span><span><i style="background:var(--t-files)"></i>Files</span></div></div>
            <div class="card-body">${barChart(s.daily)}</div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>Storage by type</h2><div class="sub">${fmtMB(s.stored_mb)} total</div></div></div>
            <div class="card-body">
              ${s.by_type.length ? `
              <div class="split">${s.by_type.map((t) => `<span style="width:${(t.mb / typeTotal) * 100}%;background:var(--t-${t.key})" title="${esc(TYPES[t.key].label)}"></span>`).join('')}</div>
              <div class="legend">
                ${s.by_type.map((t) => `<a class="legend-row" href="#/library" data-type="${t.key}"><span class="sw" style="background:var(--t-${t.key})"></span><span>${esc(TYPES[t.key].label)} <small>${num(t.count)}</small></span><span class="n">${fmtMB(t.mb)}</span></a>`).join('')}
              </div>` : '<div class="muted">Nothing stored yet.</div>'}
              ${s.total_images ? `<div class="kpi-line"><span class="muted">Image compression saved</span><span><span class="badge ok">${s.images.saved_pct}%</span> of ${fmtMB(s.images.original_mb)}</span></div>` : ''}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>Recent uploads</h2><a href="#/library" class="btn sm">View all</a></div>
          ${s.recent.length ? itemTable(s.recent, false) : `<div class="empty">${icon('library')}<div>Nothing stored yet. <a href="#/upload">Upload something</a>.</div></div>`}
        </div>
      </div>`;
    bindChart(view);
    bindTable(view, renderRoute);
    view.addEventListener('click', (e) => {
      const a = e.target.closest('[data-type]');
      if (a) Object.assign(state.lib, { type: a.dataset.type, q: '', user_id: '', page: 1 });
    });
  }

  function barChart(daily) {
    const W = 720, H = 200, pl = 32, pr = 8, pt = 10, pb = 24;
    const max = Math.max(1, ...daily.map((d) => d.count));
    const nice = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
    const cw = (W - pl - pr) / daily.length;
    const bw = Math.max(2, cw * 0.66);
    const y = (v) => pt + (H - pt - pb) * (1 - v / nice);
    const hgt = (v) => (H - pt - pb) * (v / nice);
    let g = '';
    for (let i = 0; i <= 4; i++) {
      const v = (nice / 4) * i;
      g += `<line class="gridline" x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`;
    }
    const bars = daily.map((d, i) => {
      const x = pl + i * cw + (cw - bw) / 2;
      const label = new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const tip = `${label} · ${num(d.images)} image${d.images === 1 ? '' : 's'}, ${num(d.files)} file${d.files === 1 ? '' : 's'} · ${fmtMB(d.uploaded_mb)}`;
      const hi = hgt(d.images), hf = hgt(d.files);
      const tick = (i % 5 === 0 || i === daily.length - 1) ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${label}</text>` : '';
      return `${d.images ? `<rect class="bar" style="fill:var(--t-optimized)" x="${x}" y="${H - pb - hi}" width="${bw}" height="${hi}"/>` : ''}
        ${d.files ? `<rect class="bar" style="fill:var(--t-files)" x="${x}" y="${H - pb - hi - hf}" width="${bw}" height="${hf}"/>` : ''}
        <rect x="${pl + i * cw}" y="${pt}" width="${cw}" height="${H - pt - pb}" fill="transparent" data-tip="${esc(tip)}"/>${tick}`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Uploads per day">${g}${bars}</svg>`;
  }

  function bindChart(root) {
    const svg = $('.chart', root);
    if (!svg) return;
    let tip;
    svg.addEventListener('mousemove', (e) => {
      const t = e.target.closest('[data-tip]');
      if (!t) { tip && tip.remove(); tip = null; return; }
      if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; document.body.appendChild(tip); }
      tip.textContent = t.dataset.tip;
      tip.style.left = `${Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`;
      tip.style.top = `${e.clientY - 34}px`;
    });
    svg.addEventListener('mouseleave', () => { tip && tip.remove(); tip = null; });
  }

  // ── Shared item table ────────────────────────────────────────────────────
  function itemTable(items, selectable) {
    const sel = state.lib.selected;
    return `<div class="table-wrap"><table>
      <thead><tr>
        ${selectable ? `<th style="width:32px"><input type="checkbox" data-selall ${items.length && items.every((i) => sel.has(i.id)) ? 'checked' : ''} aria-label="Select all"></th>` : ''}
        <th style="width:52px"></th><th>Name</th><th>Type</th><th>user_id</th>
        <th class="num">Size</th><th class="num">Stored</th><th>Uploaded</th><th style="width:76px"></th>
      </tr></thead>
      <tbody>${items.map((it) => `
        <tr class="click" data-id="${esc(it.id)}">
          ${selectable ? `<td><input type="checkbox" data-sel="${esc(it.id)}" ${sel.has(it.id) ? 'checked' : ''} aria-label="Select"></td>` : ''}
          <td>${visual(it, 'tthumb')}</td>
          <td class="namecell"><span class="name" title="${esc(nameOf(it))}">${esc(nameOf(it))}</span>
              <span class="id faint" title="${esc(it.id)}">${esc(shortId(it.id))}</span>
              <button class="btn sm icon ghost" data-copy="${esc(it.id)}" title="Copy id">${icon('copy')}</button></td>
          <td><span class="tag" style="${typeVar(typeKey(it))}">${esc(typeLabel(it))}</span></td>
          <td><span class="pill" title="${esc(it.user_id)}">${esc(it.user_id)}</span></td>
          <td class="num">${fmtKB(it.size_kb)}${it.original_res ? `<div class="faint">${esc(it.original_res)}</div>` : ''}</td>
          <td class="num muted">${fmtKB(it.stored_kb)}</td>
          <td class="muted" title="${esc(fullDate(it.uploaded_at))}">${ago(it.uploaded_at)}</td>
          <td class="actions"><a class="btn sm icon ghost" href="${fileUrl(it, true)}" download title="Download">${icon('download')}</a><button class="btn sm icon ghost" data-del="${esc(it.id)}" data-name="${esc(nameOf(it))}" title="Delete">${icon('trash')}</button></td>
        </tr>`).join('')}
      </tbody></table></div>`;
  }

  function bindTable(root, reload) {
    root.addEventListener('click', async (e) => {
      const c = e.target.closest('[data-copy]');
      if (c) { e.stopPropagation(); copy(c.dataset.copy); return; }
      if (e.target.closest('a[download]')) { e.stopPropagation(); return; }
      const d = e.target.closest('[data-del]');
      if (d) { e.stopPropagation(); if (await deleteItems([d.dataset.del], d.dataset.name)) reload(); return; }
      if (e.target.closest('input[type=checkbox]')) return;
      const row = e.target.closest('[data-id]');
      if (row) openDetail(row.dataset.id, reload);
    });
  }

  // ── Library ──────────────────────────────────────────────────────────────
  async function renderLibrary(view) {
    const st = state.lib;
    view.innerHTML = `
      <div class="card" id="libcard">
        <div class="toolbar">
          <div class="grow"><input type="search" id="f-q" placeholder="Search by name, id, meta_id, user_id or checksum" value="${esc(st.q)}"></div>
          <select id="f-type" aria-label="Filter by type">
            <option value="">All types</option>
            ${Object.entries(TYPES).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join('')}
          </select>
          <select id="f-user" aria-label="Filter by user"><option value="">All users</option></select>
          <select id="f-sort" aria-label="Sort">
            <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
            <option value="largest">Largest first</option><option value="smallest">Smallest first</option>
            <option value="name">Name A–Z</option>
          </select>
          <div class="seg" id="f-view">
            <button data-v="grid" class="${st.view === 'grid' ? 'on' : ''}" title="Grid">${icon('grid')}</button>
            <button data-v="table" class="${st.view === 'table' ? 'on' : ''}" title="Table">${icon('list')}</button>
          </div>
          <button class="btn icon" id="f-refresh" title="Refresh">${icon('refresh')}</button>
        </div>
        <div id="lib-results"><div class="empty">Loading…</div></div>
        <div class="pager" id="lib-pager"></div>
      </div>
      <div id="bulk"></div>`;
    $('#f-sort').value = st.sort;
    $('#f-type').value = st.type;

    api('/admin/api/users').then((users) => {
      const sel = $('#f-user');
      if (!sel) return;
      sel.insertAdjacentHTML('beforeend', users.map((u) => `<option value="${esc(u.user_id)}">${esc(u.user_id)} (${num(u.count)})</option>`).join(''));
      sel.value = st.user_id;
    }).catch(fail);

    let t;
    $('#f-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; loadLibrary(); }, 250); };
    $('#f-type').onchange = (e) => { st.type = e.target.value; st.page = 1; loadLibrary(); };
    $('#f-user').onchange = (e) => { st.user_id = e.target.value; st.page = 1; loadLibrary(); };
    $('#f-sort').onchange = (e) => { st.sort = e.target.value; st.page = 1; loadLibrary(); };
    $('#f-refresh').onclick = () => loadLibrary();
    $('#f-view').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      st.view = b.dataset.v; store.set('pv-view', st.view);
      $$('#f-view button').forEach((x) => x.classList.toggle('on', x === b));
      drawLibrary();
    };

    const results = $('#lib-results');
    bindTable(results, loadLibrary);
    results.addEventListener('change', (e) => {
      const cb = e.target;
      if (cb.dataset.sel) { cb.checked ? st.selected.add(cb.dataset.sel) : st.selected.delete(cb.dataset.sel); drawLibrary(); }
      if (cb.hasAttribute('data-selall')) { st.items.forEach((i) => (cb.checked ? st.selected.add(i.id) : st.selected.delete(i.id))); drawLibrary(); }
    });
    results.addEventListener('click', (e) => {
      const tile = e.target.closest('.tile');
      if (!tile) return;
      const id = tile.dataset.tile;
      if (e.target.closest('.chk') || st.selected.size) {
        e.preventDefault();
        st.selected.has(id) ? st.selected.delete(id) : st.selected.add(id);
        drawLibrary();
      } else {
        openDetail(id, loadLibrary);
      }
    });
    results.addEventListener('keydown', (e) => {
      const tile = e.target.closest('.tile');
      if (tile && e.key === 'Enter') openDetail(tile.dataset.tile, loadLibrary);
    });

    await loadLibrary();
  }

  async function loadLibrary() {
    const st = state.lib;
    const p = new URLSearchParams({ q: st.q, user_id: st.user_id, sort: st.sort, page: st.page, per_page: st.per_page });
    if (st.type === 'optimized') p.set('kind', 'image');
    else if (st.type) { p.set('kind', 'file'); p.set('category', st.type); }
    try {
      const r = await api(`/admin/api/objects?${p}`);
      if (currentRoute() !== 'library') return;
      if (!r.items.length && st.page > 1) { st.page -= 1; return loadLibrary(); }
      st.items = r.items; st.total = r.total;
      drawLibrary();
    } catch (e) { fail(e); }
  }

  function drawLibrary() {
    const st = state.lib;
    const results = $('#lib-results');
    if (!results) return;
    if (!st.items.length) {
      results.innerHTML = `<div class="empty">${icon('library')}<div>${st.q || st.user_id || st.type ? 'Nothing matches these filters.' : 'Nothing stored yet.'}</div></div>`;
    } else if (st.view === 'table') {
      results.innerHTML = itemTable(st.items, true);
    } else {
      results.innerHTML = `<div class="gallery ${st.selected.size ? 'selecting' : ''}">${st.items.map((it) => `
        <div class="tile ${st.selected.has(it.id) ? 'sel' : ''}" data-tile="${esc(it.id)}" tabindex="0">
          <span class="chk" title="Select"><input type="checkbox" ${st.selected.has(it.id) ? 'checked' : ''} tabindex="-1" style="pointer-events:none"></span>
          <span class="tag on-tile" style="${typeVar(typeKey(it))}">${esc(typeLabel(it))}</span>
          ${visual(it, 'ph')}
          <div class="info">
            <span class="name" title="${esc(nameOf(it))}">${esc(nameOf(it))}</span>
            <div class="row"><span title="${esc(it.user_id)}">${esc(it.user_id)}</span><span>${ago(it.uploaded_at)}</span></div>
            <div class="row"><span>${esc(it.original_res || it.content_type || '')}</span><span>${fmtKB(it.size_kb)}</span></div>
          </div>
        </div>`).join('')}</div>`;
    }
    const pages = Math.max(1, Math.ceil(st.total / st.per_page));
    const from = st.total ? (st.page - 1) * st.per_page + 1 : 0;
    const to = Math.min(st.total, st.page * st.per_page);
    $('#lib-pager').innerHTML = `
      <span>Showing <b>${num(from)}–${num(to)}</b> of <b>${num(st.total)}</b></span>
      <div class="pages">
        <select id="pp" aria-label="Per page">${[24, 48, 96].map((n) => `<option ${n === st.per_page ? 'selected' : ''} value="${n}">${n} / page</option>`).join('')}</select>
        <button class="btn sm" id="pg-prev" ${st.page <= 1 ? 'disabled' : ''}>${icon('left')}Prev</button>
        <span>Page ${num(st.page)} of ${num(pages)}</span>
        <button class="btn sm" id="pg-next" ${st.page >= pages ? 'disabled' : ''}>Next${icon('right')}</button>
      </div>`;
    $('#pg-prev').onclick = () => { st.page -= 1; loadLibrary(); };
    $('#pg-next').onclick = () => { st.page += 1; loadLibrary(); };
    $('#pp').onchange = (e) => { st.per_page = +e.target.value; st.page = 1; loadLibrary(); };

    const bulk = $('#bulk');
    if (st.selected.size) {
      bulk.innerHTML = `<div class="bulkbar"><b>${st.selected.size} selected</b>
        <button class="btn sm ghost" id="b-all">Select page</button>
        <button class="btn sm ghost" id="b-clear">Clear</button>
        <button class="btn sm danger" id="b-del">${icon('trash')}Delete</button></div>`;
      $('#b-all').onclick = () => { st.items.forEach((i) => st.selected.add(i.id)); drawLibrary(); };
      $('#b-clear').onclick = () => { st.selected.clear(); drawLibrary(); };
      $('#b-del').onclick = async () => {
        if (await deleteItems([...st.selected])) { st.selected.clear(); loadLibrary(); }
      };
    } else bulk.innerHTML = '';
  }

  // ── Upload ───────────────────────────────────────────────────────────────
  const limits = () => (state.system ? state.system.limits : { max_upload_mb: 25, max_file_mb: 1024 });

  function renderUpload(view) {
    const lim = limits();
    const optimize = store.get('pv-optimize', '1') === '1';
    view.innerHTML = `
      <div class="stack" style="max-width:860px">
        <div class="card">
          <div class="card-head"><div><h2>Upload</h2><div class="sub">Store any file: documents, video, audio, archives, data, code, images.</div></div></div>
          <div class="card-body stack">
            <div class="upload-opts">
              <label class="field" style="flex:1;max-width:340px">user_id
                <input type="text" id="u-user" placeholder="e.g. admin or a user's ID" value="${esc(store.get('pv-upload-user', ''))}" maxlength="128">
              </label>
              <label class="check">
                <input type="checkbox" id="u-opt" ${optimize ? 'checked' : ''}>
                <span><b>Optimize images</b><small>Store JPG/PNG/WebP… as thumb, medium and large JPEGs and drop the original (up to ${lim.max_upload_mb} MB). Turn off to keep originals.</small></span>
              </label>
            </div>
            <div class="drop" id="drop" tabindex="0" role="button">
              ${icon('upload')}
              <b>Drop files here or click to browse</b>
              <span>Any file type · up to ${fmtMB(lim.max_file_mb)} each</span>
            </div>
            <input type="file" id="u-file" multiple hidden>
          </div>
        </div>
        <div class="card" id="u-queue-card" ${state.uploads.length ? '' : 'hidden'}>
          <div class="card-head"><h2>Upload queue</h2><button class="btn sm ghost" id="u-clear">Clear finished</button></div>
          <div id="u-queue"></div>
        </div>
      </div>`;
    const drop = $('#drop');
    const input = $('#u-file');
    $('#u-opt').onchange = (e) => store.set('pv-optimize', e.target.checked ? '1' : '0');
    drop.onclick = () => input.click();
    drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
    input.onchange = () => { addUploads([...input.files]); input.value = ''; };
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => addUploads([...e.dataTransfer.files]));
    $('#u-clear').onclick = () => { state.uploads = state.uploads.filter((u) => u.status === 'uploading' || u.status === 'queued'); drawQueue(); };
    $('#u-queue').addEventListener('click', (e) => {
      const c = e.target.closest('[data-copy]'); if (c) { copy(c.dataset.copy); return; }
      const o = e.target.closest('[data-open]'); if (o) openDetail(o.dataset.open);
      const x = e.target.closest('[data-cancel]');
      if (x) { const u = state.uploads.find((q) => q.id === +x.dataset.cancel); if (u && u.xhr) u.xhr.abort(); }
    });
    drawQueue();
  }

  let uploadSeq = 0;
  function addUploads(files) {
    const userId = $('#u-user').value.trim();
    if (!userId) { toast('Enter a user_id first', true); $('#u-user').focus(); return; }
    store.set('pv-upload-user', userId);
    const maxBytes = limits().max_file_mb * 1024 * 1024;
    const optimize = $('#u-opt').checked;
    for (const f of files) {
      const isImg = f.type.startsWith('image/');
      const u = {
        id: ++uploadSeq, file: f, name: f.name, size: f.size, userId, optimize, status: 'queued', progress: 0,
        preview: isImg ? URL.createObjectURL(f) : null, ctype: f.type,
      };
      if (f.size === 0) { u.status = 'error'; u.error = 'Empty file'; }
      else if (f.size > maxBytes) { u.status = 'error'; u.error = `Larger than ${fmtMB(limits().max_file_mb)}`; }
      state.uploads.unshift(u);
    }
    drawQueue();
    pumpUploads();
  }

  function pumpUploads() {
    const active = state.uploads.filter((u) => u.status === 'uploading').length;
    const next = state.uploads.filter((u) => u.status === 'queued').reverse();
    for (let i = 0; i < Math.min(2 - active, next.length); i++) sendUpload(next[i]);
  }

  function sendUpload(u) {
    u.status = 'uploading';
    const fd = new FormData();
    fd.append('file', u.file);
    fd.append('user_id', u.userId);
    fd.append('optimize', u.optimize ? 'true' : 'false');
    const xhr = new XMLHttpRequest();
    u.xhr = xhr;
    xhr.open('POST', '/admin/api/upload');
    xhr.setRequestHeader('X-PixelVault', '1');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) { u.progress = e.loaded / e.total; updateQueueItem(u); } };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
      if (xhr.status === 401) { showLogin(); return; }
      if (xhr.status >= 200 && xhr.status < 300) { u.status = 'done'; u.result = data; }
      else if (xhr.status === 413 && !data) { u.status = 'error'; u.error = 'Rejected as too large (check nginx client_max_body_size)'; }
      else { u.status = 'error'; u.error = (data && typeof data.detail === 'string' && data.detail) || `Upload failed (${xhr.status})`; }
      u.xhr = null; drawQueue(); pumpUploads();
    };
    xhr.onerror = () => { u.status = 'error'; u.error = 'Network error'; u.xhr = null; drawQueue(); pumpUploads(); };
    xhr.onabort = () => { u.status = 'error'; u.error = 'Cancelled'; u.xhr = null; drawQueue(); pumpUploads(); };
    xhr.send(fd);
    drawQueue();
  }

  function queueItemHtml(u) {
    const r = u.result;
    const pseudo = { kind: 'file', category: (u.ctype || '').split('/')[0], filename: u.name };
    if (!TYPES[pseudo.category]) pseudo.category = 'other';
    let thumb = u.preview ? `<img class="qthumb" src="${u.preview}" alt="">` : fileIcon(pseudo, 'qthumb');
    let meta = `<span>${fmtKB(u.size / 1024)}</span><span>user_id: ${esc(u.userId)}</span>`;
    let badge = '<span class="badge wait">Queued</span>';
    if (u.status === 'uploading') badge = `<span class="badge wait">${Math.round(u.progress * 100)}%</span><button class="btn sm icon ghost" data-cancel="${u.id}" title="Cancel">${icon('x')}</button>`;
    if (u.status === 'error') { badge = '<span class="badge err">Failed</span>'; meta += `<span style="color:var(--danger)">${esc(u.error)}</span>`; }
    if (u.status === 'done' && r) {
      const isImg = r.stored_as === 'image';
      const item = { ...r, id: r.image_id || r.file_id, kind: isImg ? 'image' : 'file' };
      thumb = visual(item, 'qthumb');
      const idLabel = isImg ? 'image_id' : 'file_id';
      badge = isImg
        ? `<span class="badge ok">Optimized · saved ${savedPct(r.original_kb, r.variants.large.size_kb)}%</span>`
        : '<span class="badge ok">Stored</span>';
      const url = location.origin + fileUrl(item);
      meta = `<span>${isImg ? `${esc(r.original_res)} · ${fmtKB(r.original_kb)} → ${fmtKB(r.variants.thumb.size_kb + r.variants.medium.size_kb + r.variants.large.size_kb)}` : `${esc(r.content_type)} · ${fmtKB(r.size_kb)}`}</span>
        <span>${idLabel} <span class="id">${esc(shortId(item.id))}</span><button class="btn sm icon ghost" data-copy="${esc(item.id)}" title="Copy ${idLabel}">${icon('copy')}</button></span>
        <span>meta_id <span class="id">${esc(shortId(r.meta_id))}</span><button class="btn sm icon ghost" data-copy="${esc(r.meta_id)}" title="Copy meta_id">${icon('copy')}</button></span>
        <span><button class="btn sm ghost" data-copy="${esc(url)}">${icon('link')}Copy link</button><button class="btn sm ghost" data-open="${esc(item.id)}">Details</button></span>
        ${r.note ? `<span class="note">${esc(r.note)}</span>` : ''}`;
    }
    return `${thumb}
      <div class="qmain"><div class="qname">${esc(u.name)}</div><div class="qmeta">${meta}</div>
      ${u.status === 'uploading' ? `<div class="progress"><span style="width:${u.progress * 100}%"></span></div>` : ''}</div><div class="qbadge">${badge}</div>`;
  }

  function drawQueue() {
    const q = $('#u-queue');
    if (!q) return;
    $('#u-queue-card').hidden = !state.uploads.length;
    q.innerHTML = state.uploads.map((u) => `<div class="queue-item" data-u="${u.id}">${queueItemHtml(u)}</div>`).join('');
  }
  function updateQueueItem(u) {
    const el = $(`[data-u="${u.id}"]`);
    if (!el) return;
    const bar = $('.progress span', el);
    const pct = $('.qbadge .badge', el);
    if (bar && pct) { bar.style.width = `${u.progress * 100}%`; pct.textContent = `${Math.round(u.progress * 100)}%`; }
    else el.innerHTML = queueItemHtml(u);
  }

  // ── Lookup ───────────────────────────────────────────────────────────────
  function renderLookup(view) {
    view.innerHTML = `
      <div class="stack" style="max-width:860px">
        <div class="card">
          <div class="card-head"><div><h2>Lookup</h2><div class="sub">Find stored metadata by meta_id, or an item by its image_id / file_id.</div></div></div>
          <div class="card-body">
            <form class="lookup-form" id="lk-form">
              <select id="lk-type" aria-label="ID type"><option value="meta">meta_id</option><option value="item">image_id / file_id</option></select>
              <input type="text" id="lk-id" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autocomplete="off" spellcheck="false" required>
              <button class="btn primary" type="submit">${icon('search')}Look up</button>
            </form>
          </div>
        </div>
        <div id="lk-result"></div>
      </div>`;
    $('#lk-form').onsubmit = async (e) => {
      e.preventDefault();
      const type = $('#lk-type').value;
      const id = $('#lk-id').value.trim();
      const out = $('#lk-result');
      out.innerHTML = '<div class="card"><div class="empty">Looking up…</div></div>';
      try {
        const data = await api(type === 'meta' ? `/admin/api/meta/${encodeURIComponent(id)}` : `/admin/api/objects/${encodeURIComponent(id)}`);
        const json = JSON.stringify(data, null, 2);
        const itemId = data.id || data.image_id || data.file_id;
        out.innerHTML = `
          <div class="card">
            <div class="card-head"><h2>Result</h2><div style="display:flex;gap:8px">
              <button class="btn sm" id="lk-open">${icon('library')}Open item</button>
              <button class="btn sm" id="lk-copy">${icon('copy')}Copy JSON</button></div></div>
            <pre class="json">${highlight(json)}</pre>
          </div>`;
        $('#lk-copy').onclick = () => copy(json);
        $('#lk-open').onclick = () => openDetail(itemId);
      } catch (err) {
        if (err instanceof AuthError) return;
        out.innerHTML = `<div class="card"><div class="empty">${icon('alert')}<div>${esc(err.message)}</div></div></div>`;
      }
    };
  }

  function highlight(json) {
    return esc(json).replace(
      /(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
      (m, str, colon, bool, n) => {
        if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
        if (bool) return `<span class="b">${bool}</span>`;
        if (n) return `<span class="n">${n}</span>`;
        return m;
      },
    );
  }

  // ── System ───────────────────────────────────────────────────────────────
  async function renderSystem(view) {
    view.innerHTML = '<div class="empty">Loading…</div>';
    let s;
    try { s = await api('/admin/api/system'); state.system = s; } catch (e) { fail(e); return; }
    if (currentRoute() !== 'system') return;
    const kv = (rows) => `<dl class="kv">${rows.map(([k, v, mono]) => `<div><dt>${k}</dt><dd class="${mono ? 'id' : ''}" title="${esc(v)}">${esc(v)}</dd><span></span></div>`).join('')}</dl>`;
    const ep = (m, p, d) => `<tr><td><span class="pill">${m}</span></td><td class="id">${p}</td><td class="muted">${d}</td></tr>`;
    view.innerHTML = `
      <div class="grid two" style="align-items:start">
        <div class="stack">
          <div class="card">
            <div class="card-head"><h2>Server</h2><span class="badge ok"><span class="status-dot"></span>Healthy</span></div>
            <div class="card-body">${kv([
              ['Version', s.version], ['Started', `${fullDate(s.started_at)} (${ago(s.started_at)})`],
              ['Python', s.python], ['Platform', s.platform],
              ['Items', `${num(s.total_objects)} (${num(s.total_images)} optimized images, ${num(s.total_files)} files)`],
              ['Disk', s.disk && s.disk.total_gb !== undefined ? `${s.disk.free_gb} GB free of ${s.disk.total_gb} GB` : '—'],
              ['Storage dir', s.storage_dir, true], ['Metadata dir', s.meta_dir, true],
            ])}</div>
          </div>
          <div class="card">
            <div class="card-head"><h2>Public API</h2></div>
            <div class="table-wrap"><table>
              <thead><tr><th>Method</th><th>Path</th><th>Purpose</th></tr></thead>
              <tbody>
                ${ep('POST', '/files?user_id=…', 'Store any file')}
                ${ep('GET', '/files/{file_id}', 'Download / stream (Range)')}
                ${ep('GET', '/files/{file_id}/meta', 'File metadata')}
                ${ep('DELETE', '/files/{file_id}', 'Delete file')}
                ${['audio', 'video', 'document', 'text', 'archive'].map((t) => ep('POST', `/${t}?user_id=…`, `Store ${t} file only`)
                  + ep('GET', `/${t}/{file_id}`, `Get ${t} file (also /meta, DELETE)`)).join('')}
                ${ep('POST', '/upload?user_id=…', 'Upload + optimize image')}
                ${ep('GET', '/image?image_id=…&amp;variant=…', 'Image variant')}
                ${ep('DELETE', '/image/{image_id}', 'Delete image')}
                ${ep('GET', '/image/meta?meta_id=…', 'Metadata by meta_id')}
                ${ep('GET', '/health', 'Status')}
              </tbody>
            </table></div>
            <div class="card-body" style="border-top:1px solid var(--border)"><a href="/docs" target="_blank" rel="noopener">${icon('ext')} Open API docs</a></div>
          </div>
        </div>
        <div class="stack">
          <div class="card">
            <div class="card-head"><div><h2>Admin access</h2><div class="sub">Google sign-in · edit <code>ADMIN_ALLOWED_EMAILS</code> in <code>.env</code></div></div></div>
            <div class="table-wrap"><table>
              <thead><tr><th>Allowed email</th><th></th></tr></thead>
              <tbody>${s.access.allowed_emails.map((e) => `<tr><td>${esc(e)}</td><td class="num">${e === s.access.you ? '<span class="badge ok">You</span>' : ''}</td></tr>`).join('')}</tbody>
            </table></div>
            <div class="card-body">${kv([
              ['Session length', `${s.access.session_days} days`],
              ['Secure cookie', s.access.cookie_secure ? 'Yes (HTTPS only)' : 'No — set COOKIE_SECURE=true in production'],
              ['Signed in as', s.access.you],
            ])}</div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>Limits</h2><div class="sub">Set in <code>.env</code></div></div></div>
            <div class="card-body">${kv([
              ['Max file size', `${fmtMB(s.limits.max_file_mb)} (MAX_FILE_MB)`],
              ['Max image to optimize', `${s.limits.max_upload_mb} MB (MAX_UPLOAD_MB)`],
              ['Max image resolution', `${s.limits.max_image_mp} megapixels`],
            ])}</div>
          </div>
          <div class="card">
            <div class="card-head"><div><h2>Image variants</h2><div class="sub">Defined in <code>core.py</code></div></div></div>
            <div class="table-wrap"><table>
              <thead><tr><th>Name</th><th class="num">Max size</th><th class="num">JPEG quality</th></tr></thead>
              <tbody>${s.variants.map((v) => `<tr><td>${v.name}</td><td class="num">${v.max_px}px</td><td class="num">${v.quality}</td></tr>`).join('')}</tbody>
            </table></div>
          </div>
        </div>
      </div>`;
  }

  // ── Boot ─────────────────────────────────────────────────────────────────
  (async function boot() {
    try {
      state.me = await api('/admin/auth/me');
      startApp();
    } catch (e) {
      showLogin();
    }
  })();
})();
