// Gedeelde instellingen voor tv, telefoon en editor
window.KQ = {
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
      try { return JSON.parse(local); } catch (e) {}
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
