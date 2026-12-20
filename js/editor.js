(function () {
  const { el } = KQ;
  const $app = document.getElementById('app');
  let quiz;

  function store() { localStorage.setItem('kq_editor', JSON.stringify(quiz)); }
  async function loadDefault() { const r = await fetch('quiz.json?v=' + Date.now()); return r.json(); }

  function blank() { return { text: '', type: 'multiple', options: ['', '', '', ''], correct: 0, time: 20 }; }

  function field(obj, key, attrs, conv) {
    const i = el('input', Object.assign({ type: 'text' }, attrs || {}));
    i.value = obj[key] == null ? '' : obj[key];
    i.addEventListener('input', () => { obj[key] = conv ? conv(i.value) : i.value; store(); });
    return i;
  }
  const num = v => v === '' ? undefined : Number(String(v).replace(',', '.'));

  async function mediaUrl(m) {
    if (!m.file) return m.src;
    const rec = await KQ.files.get(m.file).catch(() => null);
    return rec ? URL.createObjectURL(rec.blob) : null;
  }
  async function preview(q, box) {
    box.replaceChildren();
    const m = q.media; if (!m || !m.kind) return;
    const src = m.kind === 'youtube' ? null : await mediaUrl(m);
    if (m.kind === 'youtube') {
      const id = KQ.youtubeId(m.id);
      const u = 'https://www.youtube.com/embed/' + encodeURIComponent(id) + '?autoplay=1&start=' + Math.floor(m.start || 0) + (m.end ? '&end=' + Math.ceil(m.end) : '');
      box.append(el('iframe', { src: u, allow: 'autoplay; encrypted-media' }));
    } else if (m.kind === 'image') box.append(el('img', { src: src || '', style: 'max-width:320px;border-radius:8px' }));
    else {
      const v = document.createElement(m.kind); v.src = src || ''; v.controls = true; v.style.maxWidth = '320px';
      v.addEventListener('loadedmetadata', () => { v.currentTime = m.start || 0; v.play(); });
      v.addEventListener('timeupdate', () => { if (m.end && v.currentTime >= m.end) v.pause(); });
      box.append(v);
    }
  }

  function qCard(q, idx) {
    const opts = el('div', { class: 'opts' });
    const drawOpts = () => {
      opts.replaceChildren();
      const list = q.type === 'truefalse' ? ['Waar', 'Niet waar'] : q.options;
      list.forEach((o, i) => {
        const r = el('input', { type: 'radio', name: 'c' + idx, title: 'Goed antwoord' });
        r.checked = (q.correct || 0) === i;
        r.addEventListener('change', () => { q.correct = i; store(); });
        const row = el('label', { class: 'opt', style: 'background:' + KQ.COLORS[i] }, r, el('span', {}, KQ.SYMBOLS[i]));
        if (q.type === 'truefalse') row.append(el('span', {}, o));
        else row.append(field(q.options, i, { placeholder: 'Antwoord ' + (i + 1) + (i >= 2 ? ' (mag leeg)' : '') }));
        opts.append(row);
      });
    };
    if (!Array.isArray(q.options)) q.options = ['', '', '', ''];
    while (q.options.length < 4) q.options.push('');
    drawOpts();

    const type = el('select', {}, el('option', { value: 'multiple' }, 'Meerkeuze'), el('option', { value: 'truefalse' }, 'Waar / niet waar'));
    type.value = q.type || 'multiple';
    type.addEventListener('change', () => { q.type = type.value; if (q.correct > 1 && q.type === 'truefalse') q.correct = 0; store(); drawOpts(); });

    q.media = q.media || {};
    const m = q.media;
    const kind = el('select', {}, ['', 'youtube', 'audio', 'video', 'image', 'emoji'].map(k => el('option', { value: k }, { '': 'Geen media', youtube: 'YouTube-link', audio: 'Audiobestand (mp3)', video: 'Videobestand (mp4)', image: 'Afbeelding (foto)', emoji: 'Emoji-puzzel' }[k])));
    kind.value = m.kind || '';
    const mediaFields = el('div', {});
    const pv = el('div', { class: 'preview' });
    const drawMedia = () => {
      mediaFields.replaceChildren();
      if (!m.kind) return;
      const hide = el('input', { type: 'checkbox' }); hide.checked = !!m.hide;
      hide.addEventListener('change', () => { m.hide = hide.checked; store(); });
      const first = el('input', { type: 'checkbox' }); first.checked = !!q.mediaFirst;
      first.addEventListener('change', () => { q.mediaFirst = first.checked; store(); });
      const pick = () => {
        const i = el('input', { type: 'file', accept: { audio: 'audio/*', video: 'video/*', image: 'image/*' }[m.kind] });
        i.addEventListener('change', async () => {
          const f = i.files[0]; if (!f) return;
          if (f.size > 40e6) { alert('Dit bestand is groter dan 40 MB. Knip liever een kort fragment, of kies een kleiner bestand.'); return; }
          const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
          await KQ.files.put(id, { blob: f, name: f.name, type: f.type });
          m.file = id; m.name = f.name; delete m.src; store(); drawMedia();
        });
        i.click();
      };
      if (m.kind === 'emoji') { mediaFields.append(el('div', { class: 'grid3' }, el('label', { style: 'flex:1' }, 'Emoji\'s:', field(m, 'text', { style: 'flex:1;font-size:24px', placeholder: '🏠 👦 😱' })))); return; }
      const srcRow = m.kind === 'youtube'
        ? el('div', { class: 'grid3' }, el('label', { style: 'flex:1' }, 'Link:', field(m, 'id', { style: 'flex:1', placeholder: 'https://www.youtube.com/watch?v=…' }, KQ.youtubeId)))
        : el('div', { class: 'grid3' },
            el('button', { class: 'btn green', onclick: pick }, '📁 Kies bestand van je computer'),
            m.file ? el('span', { class: 'filename' }, '✓ ' + (m.name || 'bestand')) : el('span', { class: 'mini' }, 'of een link:'),
            m.file ? el('button', { class: 'btn ghost', onclick: () => { delete m.file; delete m.name; store(); drawMedia(); } }, 'Weghalen') : field(m, 'src', { style: 'flex:1', placeholder: 'https://…/liedje.mp3' }));
      mediaFields.append(srcRow,
        m.kind !== 'image' ? el('div', { class: 'grid3' },
          el('label', {}, 'Start (sec):', field(m, 'start', { size: '5', inputmode: 'decimal' }, num)),
          el('label', {}, 'Eind (sec):', field(m, 'end', { size: '5', inputmode: 'decimal' }, num)),
          m.kind !== 'audio' ? el('label', {}, hide, 'Beeld verbergen (alleen geluid)') : null,
          el('label', {}, first, 'Eerst afspelen, dan pas antwoorden')) : null,
        el('div', { class: 'grid3' }, el('button', { class: 'btn ghost', onclick: () => preview(q, pv) }, '▶ Proef fragment'), el('button', { class: 'btn ghost', onclick: () => pv.replaceChildren() }, '■ Stop')),
        pv);
    };
    kind.addEventListener('change', () => { m.kind = kind.value; delete m.file; delete m.name; if (!m.kind) { delete q.media; q.media = {}; } store(); drawMedia(); });
    drawMedia();

    const tx = el('textarea', { placeholder: 'De vraag…' }); tx.value = q.text || '';
    tx.addEventListener('input', () => { q.text = tx.value; store(); });
    const fact = el('input', { type: 'text', placeholder: 'Leuk weetje bij het antwoord (optioneel)', style: 'width:100%' }); fact.value = q.fact || '';
    fact.addEventListener('input', () => { q.fact = fact.value || undefined; store(); });

    const move = d => { const j = idx + d; if (j < 0 || j >= quiz.questions.length) return; const a = quiz.questions; [a[idx], a[j]] = [a[j], a[idx]]; store(); render(); };
    return el('div', { class: 'qcard' },
      el('div', { class: 'top' }, el('b', {}, (idx + 1) + '.'), type,
        (() => { const sel = el('select', {}, el('option', { value: '' }, 'Geen ronde'), (quiz.rounds || []).map((r, k) => el('option', { value: String(k + 1) }, 'Ronde ' + (k + 1) + ': ' + (r.title || '')))); sel.value = q.round ? String(q.round) : ''; sel.addEventListener('change', () => { q.round = sel.value ? Number(sel.value) : undefined; store(); }); return sel; })(),
        el('label', {}, 'Tijd: ', field(q, 'time', { size: '3', inputmode: 'numeric' }, num), ' s'),
        el('span', { style: 'flex:1' }),
        el('button', { class: 'btn ghost', onclick: () => move(-1), title: 'Omhoog' }, '↑'),
        el('button', { class: 'btn ghost', onclick: () => move(1), title: 'Omlaag' }, '↓'),
        el('button', { class: 'btn ghost', onclick: () => { quiz.questions.splice(idx + 1, 0, JSON.parse(JSON.stringify(q))); store(); render(); } }, 'Kopie'),
        el('button', { class: 'btn', onclick: () => { quiz.questions.splice(idx, 1); store(); render(); } }, 'Verwijder')),
      tx, opts,
      el('div', { class: 'grid3' }, 'Media: ', kind), mediaFields, fact);
  }

  function clean() {
    const q = JSON.parse(JSON.stringify(quiz));
    q.questions.forEach(x => {
      if (x.type === 'truefalse') delete x.options; else x.options = (x.options || []).filter(o => o !== '');
      if (!x.media || !x.media.kind) delete x.media;
    });
    return q;
  }

  function download() {
    const b = new Blob([JSON.stringify(clean(), null, 2)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(b), download: 'quiz.json' }); document.body.append(a); a.click(); a.remove();
  }
  function importFile() {
    const i = el('input', { type: 'file', accept: '.json,application/json' });
    i.addEventListener('change', async () => {
      try { quiz = JSON.parse(await i.files[0].text()); store(); render(); } catch (e) { alert('Dit is geen geldig quiz-bestand.'); }
    });
    i.click();
  }

  let sendPeer = null;
  function sendToTv(status) {
    const code = (localStorage.getItem('kq_tvcode') || '');
    const box = el('input', { type: 'text', placeholder: 'Code op de tv', value: code, size: '6', style: 'text-transform:uppercase' });
    const say = t => { status.replaceChildren(t); };
    const go = () => {
      const c = box.value.toUpperCase().replace(/[^A-Z]/g, ''); if (!c) return;
      localStorage.setItem('kq_tvcode', c);
      say('Verbinden met tv ' + c + '…');
      if (sendPeer) try { sendPeer.destroy(); } catch (e) {}
      const peer = sendPeer = new Peer(KQ.peerOptions);
      peer.on('error', e => say(e.type === 'peer-unavailable' ? 'Geen tv gevonden met code ' + c + '. Staat het tv-scherm open?' : 'Fout: ' + e.type));
      peer.on('open', () => {
        const conn = peer.connect(KQ.PREFIX + c, { reliable: true });
        const waiters = [];
        const waitFor = pred => new Promise((res, rej) => { const w = { pred, res }; waiters.push(w); setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); rej(new Error('De tv reageert niet')); } }, 60000); });
        conn.on('data', d => { for (const w of [...waiters]) if (w.pred(d)) { waiters.splice(waiters.indexOf(w), 1); w.res(d); } });
        conn.on('open', async () => {
          try {
            const q = clean();
            const ids = KQ.fileIds(q);
            let missing = [];
            if (ids.length) {
              conn.send({ t: 'have', ids });
              missing = (await waitFor(d => d.t === 'haveres')).missing || [];
            }
            for (let k = 0; k < missing.length; k++) {
              const id = missing[k];
              const rec = await KQ.files.get(id);
              if (!rec) throw new Error('Bestand ontbreekt in deze browser: kies het opnieuw');
              const buf = await rec.blob.arrayBuffer();
              conn.send({ t: 'filestart', id, name: rec.name, type: rec.type, size: buf.byteLength });
              await waitFor(d => d.t === 'ack' && d.id === id);
              const CH = 192 * 1024;
              for (let o = 0; o < buf.byteLength; o += CH) {
                conn.send({ t: 'chunk', id, data: buf.slice(o, o + CH) });
                await waitFor(d => d.t === 'ack' && d.id === id);
                say('Bestand ' + (k + 1) + ' van ' + missing.length + ' (' + rec.name + '): ' + Math.min(100, Math.round((o + CH) / buf.byteLength * 100)) + '%');
              }
              conn.send({ t: 'fileend', id });
              const r = await waitFor(d => d.t === 'filedone' && d.id === id);
              if (!r.ok) throw new Error('Tv kon bestand niet opslaan: ' + (r.msg || ''));
            }
            conn.send({ t: 'quiz', quiz: q });
            const res = await waitFor(d => d.t === 'quizres');
            say((res.ok ? '✅ ' : '⚠️ ') + res.msg + (missing.length ? ' (' + missing.length + ' bestand(en) verstuurd)' : ''));
          } catch (e) { say('⚠️ ' + e.message); }
          setTimeout(() => peer.destroy(), 1000);
        });
      });
    };
    status.replaceChildren('Tv-code: ', box, ' ', el('button', { class: 'btn green', onclick: go }, 'Versturen'));
    box.focus();
  }

  function render() {
    const status = el('span', { class: 'mini', style: 'align-self:center' }, 'Wijzigingen worden automatisch bewaard in deze browser.');
    const title = field(quiz, 'title', { style: 'font-size:22px;width:100%;margin-bottom:6px' });
    $app.replaceChildren(
      el('h1', {}, '✏️ Quiz-editor'),
      title,
      (() => { if (!Array.isArray(quiz.teams) || quiz.teams.length !== 2) quiz.teams = [{ name: 'Team Jildou', color: '#d62839', icon: '🎅' }, { name: 'Team Siemen', color: '#1f6fd1', icon: '⛪' }];
        if (!Array.isArray(quiz.rounds)) quiz.rounds = [];
        return el('div', {}, el('div', { class: 'grid3' }, 'Rondes:', quiz.rounds.map((r, k) => el('label', {}, (k + 1) + '.', field(r, 'title', { size: '16' })))), el('div', { class: 'grid3' }, 'Teams:', field(quiz.teams[0], 'name', { size: '14' }), 'tegen', field(quiz.teams[1], 'name', { size: '14' }))); })(),
      el('div', { class: 'grid3' }, el('label', {}, 'Standaardtijd per vraag: ', field(quiz, 'defaultTime', { size: '3' }, num), ' s'),
        el('span', { class: 'mini' }, 'Tip: kies per vraag een mp3 of mp4 van je computer. Met "Stuur naar tv" gaan die direct naar de tv (niet openbaar op internet).')),
      el('div', { class: 'tools' },
        el('button', { class: 'btn green', onclick: () => sendToTv(status) }, '📺 Stuur naar tv'),
        el('button', { class: 'btn ghost', onclick: download }, '⬇ Download quiz.json'),
        el('button', { class: 'btn ghost', onclick: importFile }, '⬆ Open bestand'),
        el('button', { class: 'btn ghost', onclick: async () => { if (confirm('Je eigen wijzigingen in deze browser weggooien en de standaard-quiz laden?')) { quiz = await loadDefault(); store(); render(); } } }, '↺ Standaard-quiz'),
        el('a', { class: 'btn ghost', href: 'index.html', target: '_blank', style: 'text-decoration:none' }, 'Open tv-scherm'),
        status),
      ...quiz.questions.map(qCard),
      el('button', { class: 'btn green', onclick: () => { quiz.questions.push(blank()); store(); render(); window.scrollTo(0, document.body.scrollHeight); } }, '+ Vraag toevoegen')
    );
  }

  (async function () {
    try { quiz = JSON.parse(localStorage.getItem('kq_editor') || 'null'); } catch (e) { quiz = null; }
    if (!quiz || !Array.isArray(quiz.rounds)) quiz = await loadDefault(); // oude versie zonder rondes vervangen
    quiz.questions = quiz.questions || [];
    render();
    KQ.watchVersion(() => true);
  })();
})();
