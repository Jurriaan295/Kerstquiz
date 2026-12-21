// Gedeelde instellingen voor tv, telefoon en editor
window.KQ = {
  VERSION: '29',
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
  if (KQ.inApp) return; // Firestick-app is al volledig scherm
  const d = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) return;
  const f = d.requestFullscreen || d.webkitRequestFullscreen;
  if (f) try { const r = f.call(d, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch (e) {}
};

// ---------- verbinding via een openbare MQTT-server (werkt ook op 4G/5G en andere wifi) ----------
// tv luistert op alle servers; telefoon gebruikt de eerste die werkt
KQ.BROKERS = window.KQ_BROKERS || ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt'];
KQ.topic = code => 'kerstquiz26-jv7q/' + code;
function kqEmitter(o) {
  const h = {};
  o.on = (ev, fn) => { (h[ev] = h[ev] || []).push(fn); return o; };
  o.emit = (ev, x) => (h[ev] || []).forEach(fn => { try { fn(x); } catch (e) { console.error(e); } });
  return o;
}
// tv-kant: onConn(conn) voor elke nieuwe telefoon/quizmaster
KQ.relayHost = function (code, onConn, onStatus) {
  const base = KQ.topic(code), conns = new Map();
  const clients = KQ.BROKERS.map((url, bi) => {
    const c = mqtt.connect(url, { reconnectPeriod: 3000, connectTimeout: 8000, clean: true, keepalive: 20 });
    c.on('connect', () => { c.subscribe(base + '/tv', { qos: 0 }); onStatus && onStatus(bi, true); });
    c.on('close', () => onStatus && onStatus(bi, false));
    c.on('message', (topic, buf) => {
      let d; try { d = JSON.parse(buf.toString()); } catch (e) { return; }
      if (!d || typeof d.from !== 'string') return;
      const key = bi + ':' + d.from;
      let conn = conns.get(key);
      if (!conn) {
        conn = kqEmitter({ open: true, relay: true });
        conn.send = m => { if (conn.open) c.publish(base + '/c/' + d.from, JSON.stringify(m)); };
        conn.close = () => { if (!conn.open) return; conn.open = false; conns.delete(key); conn.emit('close'); };
        conns.set(key, conn);
        onConn(conn);
      }
      conn.seen = Date.now();
      if (d.m && d.m.t !== 'ping') conn.emit('data', d.m);
    });
    return c;
  });
  setInterval(() => { for (const conn of [...conns.values()]) if (Date.now() - conn.seen > 12000) conn.close(); }, 2000);
  return { clients };
};
// telefoon-kant: geeft een verbinding terug met on('open'|'data'|'close'), send(), close()
KQ.relayConnect = function (code) {
  const base = KQ.topic(code), id = Math.random().toString(36).slice(2, 12);
  const conn = kqEmitter({ open: false, relay: true });
  let client = null, bi = 0, ping = null, closed = false, everOpen = false;
  const tryBroker = () => {
    if (closed) return;
    const url = KQ.BROKERS[bi % KQ.BROKERS.length];
    const c = client = mqtt.connect(url, { reconnectPeriod: 0, connectTimeout: 7000, clean: true, keepalive: 20 });
    let ok = false;
    c.on('connect', () => {
      c.subscribe(base + '/c/' + id, { qos: 0 }, err => {
        if (err || closed) return;
        ok = true; everOpen = true; conn.open = true; conn.emit('open');
        clearInterval(ping); ping = setInterval(() => conn.send({ t: 'ping' }), 3000);
      });
    });
    c.on('message', (t, buf) => { let d; try { d = JSON.parse(buf.toString()); } catch (e) { return; } conn.emit('data', d); });
    let dead = false;
    const fail = () => {
      if (c !== client || dead) return;
      dead = true;
      clearInterval(ping);
      try { c.end(true); } catch (e) {}
      if (ok) { conn.open = false; ok = false; if (!closed) { closed = true; conn.emit('close'); } return; }
      bi++; setTimeout(tryBroker, everOpen ? 1500 : 300); // volgende server proberen
    };
    c.on('error', fail); c.on('close', fail);
  };
  conn.send = m => { if (client && conn.open) client.publish(base + '/tv', JSON.stringify({ from: id, m })); };
  conn.close = () => { closed = true; conn.open = false; clearInterval(ping); try { client && client.end(true); } catch (e) {} };
  setTimeout(tryBroker, 0);
  return conn;
};

KQ.inApp = /[?&]app=1/.test(location.search);
if (KQ.inApp) document.documentElement.classList.add('inapp');
