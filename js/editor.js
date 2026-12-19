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

  function preview(q, box) {
    box.replaceChildren();
    const m = q.media; if (!m || !m.kind) return;
    if (m.kind === 'youtube') {
      const id = KQ.youtubeId(m.id);
      const u = 'https://www.youtube.com/embed/' + encodeURIComponent(id) + '?autoplay=1&start=' + Math.floor(m.start || 0) + (m.end ? '&end=' + Math.ceil(m.end) : '');
      box.append(el('iframe', { src: u, allow: 'autoplay; encrypted-media' }));
    } else if (m.kind === 'image') box.append(el('img', { src: m.src, style: 'max-width:320px;border-radius:8px' }));
    else {
      const v = document.createElement(m.kind); v.src = m.src; v.controls = true; v.style.maxWidth = '320px';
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
    const kind = el('select', {}, ['', 'youtube', 'audio', 'video', 'image'].map(k => el('option', { value: k }, { '': 'Geen media', youtube: 'YouTube-link', audio: 'Audiobestand (mp3)', video: 'Videobestand (mp4)', image: 'Afbeelding' }[k])));
    kind.value = m.kind || '';
    const mediaFields = el('div', {});
    const pv = el('div', { class: 'preview' });
    const drawMedia = () => {
      mediaFields.replaceChildren();
      if (!m.kind) return;
      const srcKey = m.kind === 'youtube' ? 'id' : 'src';
      const hide = el('input', { type: 'checkbox' }); hide.checked = !!m.hide;
      hide.addEventListener('change', () => { m.hide = hide.checked; store(); });
      const first = el('input', { type: 'checkbox' }); first.checked = !!q.mediaFirst;
      first.addEventListener('change', () => { q.mediaFirst = first.checked; store(); });
      mediaFields.append(el('div', { class: 'grid3' },
        el('label', { style: 'flex:1' }, m.kind === 'youtube' ? 'Link:' : 'Bestand/URL:', field(m, srcKey, { style: 'flex:1', placeholder: m.kind === 'youtube' ? 'https://www.youtube.com/watch?v=…' : 'media/liedje.mp3' }, m.kind === 'youtube' ? KQ.youtubeId : null))),
        m.kind !== 'image' ? el('div', { class: 'grid3' },
          el('label', {}, 'Start (sec):', field(m, 'start', { size: '5', inputmode: 'decimal' }, num)),
          el('label', {}, 'Eind (sec):', field(m, 'end', { size: '5', inputmode: 'decimal' }, num)),
          m.kind !== 'audio' ? el('label', {}, hide, 'Beeld verbergen (alleen geluid)') : null,
          el('label', {}, first, 'Eerst afspelen, dan pas antwoorden')) : null,
        el('div', { class: 'grid3' }, el('button', { class: 'btn ghost', onclick: () => preview(q, pv) }, '▶ Proef fragment'), el('button', { class: 'btn ghost', onclick: () => pv.replaceChildren() }, '■ Stop')),
        pv);
    };
    kind.addEventListener('change', () => { m.kind = kind.value; if (!m.kind) { delete q.media; q.media = {}; } store(); drawMedia(); });
    drawMedia();

    const tx = el('textarea', { placeholder: 'De vraag…' }); tx.value = q.text || '';
    tx.addEventListener('input', () => { q.text = tx.value; store(); });
    const fact = el('input', { type: 'text', placeholder: 'Leuk weetje bij het antwoord (optioneel)', style: 'width:100%' }); fact.value = q.fact || '';
    fact.addEventListener('input', () => { q.fact = fact.value || undefined; store(); });

    const move = d => { const j = idx + d; if (j < 0 || j >= quiz.questions.length) return; const a = quiz.questions; [a[idx], a[j]] = [a[j], a[idx]]; store(); render(); };
    return el('div', { class: 'qcard' },
      el('div', { class: 'top' }, el('b', {}, (idx + 1) + '.'), type,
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
    const go = () => {
      const c = box.value.toUpperCase().replace(/[^A-Z]/g, ''); if (!c) return;
      localStorage.setItem('kq_tvcode', c);
      status.textContent = 'Verbinden met tv ' + c + '…';
      if (sendPeer) try { sendPeer.destroy(); } catch (e) {}
      sendPeer = new Peer(KQ.peerOptions);
      sendPeer.on('error', e => { status.textContent = e.type === 'peer-unavailable' ? 'Geen tv gevonden met code ' + c : 'Fout: ' + e.type; });
      sendPeer.on('open', () => {
        const conn = sendPeer.connect(KQ.PREFIX + c, { reliable: true });
        conn.on('open', () => conn.send({ t: 'quiz', quiz: clean() }));
        conn.on('data', d => { if (d && d.t === 'quizres') { status.textContent = (d.ok ? '✅ ' : '⚠️ ') + d.msg; setTimeout(() => sendPeer.destroy(), 500); } });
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
      el('div', { class: 'grid3' }, el('label', {}, 'Standaardtijd per vraag: ', field(quiz, 'defaultTime', { size: '3' }, num), ' s'),
        el('span', { class: 'mini' }, 'Tip: zet mp3/mp4-bestanden in de map media/ van de site, of gebruik YouTube-links.')),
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
    if (!quiz) quiz = await loadDefault();
    quiz.questions = quiz.questions || [];
    render();
  })();
})();
