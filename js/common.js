// Gedeelde instellingen voor tv, telefoon en editor
window.KQ = {
  VERSION: '15',
  PREFIX: 'kerstquiz26-',
  SYMBOLS: ['★', '❄', '🔔', '🎄'],
  COLORS: ['#d62839', '#1f6fd1', '#e0a400', '#1e9e4a'],
  CODE_CHARS: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  peerOptions: Object.assign({ debug: 1 }, window.KQ_PEER || {}),
  newCode(len) {
    let s = '';
    for (let i = 0; i < (len || 4); i++) s += this.CODE_CHARS[Math.floor(Math.random() * this.CODE_CHARS.length)];
    return s;
  },
  el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  },
  options(q) {
    if (q.type === 'truefalse') return ['Waar', 'Niet waar'];
    return (q.options || []).filter(o => o !== '' && o != null);
  },
  async loadQuiz() {
    const p = new URLSearchParams(location.search);
    const local = localStorage.getItem('kq_quiz');
    if (!p.get('quiz') && local) {
      try { const q = JSON.parse(local); if (Array.isArray(q.rounds)) return q; } catch (e) {} // oude versie zonder rondes: negeren
    }
    const r = await fetch((p.get('quiz') || 'quiz.json') + '?v=' + Date.now());
    return r.json();
  },
  youtubeId(s) {
    if (!s) return '';
    s = String(s).trim();
    const m = s.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : s;
  }
};

// Opslag van eigen mediabestanden (IndexedDB) — op laptop (editor) en tv
KQ.files = {
  _db: null,
  db() {
    if (this._db) return this._db;
    this._db = new Promise((res, rej) => {
      const r = indexedDB.open('kerstquiz', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this._db;
  },
  async tx(mode, fn) {
    const db = await this.db();
    return new Promise((res, rej) => {
      const t = db.transaction('files', mode); const st = t.objectStore('files');
      const r = fn(st);
      t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error);
    });
  },
  get(id) { return this.tx('readonly', s => s.get(id)); },        // {blob, name, type}
  put(id, rec) { return this.tx('readwrite', s => s.put(rec, id)); },
  keys() { return this.tx('readonly', s => s.getAllKeys()); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); }
};
KQ.fileIds = function (quiz) {
  const s = new Set();
  (quiz.questions || []).forEach(q => { if (q.media && q.media.file) s.add(q.media.file); });
  return [...s];
};

// Nieuwe versie online gezet? Dan de pagina verversen (alleen als het veilig kan).
KQ.watchVersion = function (canReload) {
  const check = () => fetch('version.txt?t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.text() : null).then(v => {
    v = (v || '').trim();
    if (v && v !== KQ.VERSION && canReload()) location.reload();
  }).catch(() => {});
  setTimeout(check, 3000); setInterval(check, 60000);
};

// Scherm aan houden (niet dimmen/uitgaan) zolang de pagina open is
KQ.keepAwake = function () {
  let lock = null;
  const get = () => {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || lock) return;
    navigator.wakeLock.request('screen').then(l => { lock = l; l.addEventListener('release', () => { lock = null; }); }).catch(() => {});
  };
  document.addEventListener('visibilitychange', get);
  document.addEventListener('pointerdown', get, true);
  get();
};
KQ.fullscreen = function () {
  const d = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) return;
  const f = d.requestFullscreen || d.webkitRequestFullscreen;
  if (f) try { const r = f.call(d, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch (e) {}
};
