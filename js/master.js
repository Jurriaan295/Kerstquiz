// Quizmaster-afstandsbediening: pauzeren, volgende, vraag opnieuw, vorige vraag
(function () {
  const { el } = KQ;
  const $app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  let code = (params.get('c') || localStorage.getItem('kq_mcode') || '').toUpperCase().replace(/[^A-Z]/g, '');
  let peer = null, conn = null, last = null, lastSeen = 0, retry = null, joined = false;

  function screen(...kids) { $app.replaceChildren(el('h1', {}, '🎛️ Quizmaster'), ...kids.filter(Boolean)); }
  function codeForm(err) {
    const ci = el('input', { placeholder: 'Code van de tv', maxlength: '6', autocapitalize: 'characters', value: code });
    const go = () => { code = ci.value.toUpperCase().replace(/[^A-Z]/g, ''); if (!code) return codeForm('Vul de code van de tv in.'); localStorage.setItem('kq_mcode', code); connect(); };
    ci.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    screen(el('div', { class: 'card' }, err ? el('p', { style: 'color:#ffb3b3' }, err) : null,
      el('p', {}, 'Vul de 4 letters in die onder de QR-code op de tv staan.'), ci, el('button', { class: 'btn green', onclick: go }, 'Verbinden')));
  }
  function waiting(t) { screen(el('div', { class: 'result wait' }, el('div', { class: 'big' }, '⏳'), el('h2', {}, t))); }

  function connect() {
    clearTimeout(retry); waiting('Verbinden met de tv…');
    if (!peer || peer.destroyed) {
      peer = new Peer(KQ.peerOptions);
      peer.on('open', openConn);
      peer.on('error', err => {
        if (err.type === 'peer-unavailable') {
          if (joined) { waiting('Verbinding met de tv kwijt, opnieuw proberen…'); retry = setTimeout(openConn, 3000); }
          else { screen(el('div', { class: 'result wait' }, el('div', { class: 'big' }, '📺'), el('h2', {}, 'Tv met code ' + code + ' nog niet gevonden'), el('p', {}, 'Staat de quiz al open op de tv? Ik probeer het steeds opnieuw.')), el('button', { class: 'btn ghost', onclick: () => { clearTimeout(retry); codeForm(); } }, 'Andere code invullen')); retry = setTimeout(openConn, 3000); }
          return;
        }
        waiting('Verbindingsprobleem, opnieuw proberen…');
        retry = setTimeout(() => { try { peer.destroy(); } catch (e) {} peer = null; connect(); }, 3000);
      });
      peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1500); });
    } else if (peer.open) openConn();
  }
  function openConn() {
    if (conn) try { conn.close(); } catch (e) {}
    const c = peer.connect(KQ.PREFIX + code, { reliable: true });
    // geen antwoord binnen 8 s (tv net herladen)? opnieuw proberen
    setTimeout(() => { if (c === conn && !c.open) { conn = null; try { c.close(); } catch (e) {} peer && peer.open ? openConn() : connect(); } }, 8000); conn = c;
    c.on('open', () => c.send({ t: 'master' }));
    c.on('data', d => { if (c === conn) onData(d); });
    c.on('close', () => { if (c === conn && joined) { waiting('Verbinding met de tv kwijt, opnieuw proberen…'); retry = setTimeout(() => (peer && peer.open ? openConn() : connect()), 2000); } });
  }
  setInterval(() => { if (joined && Date.now() - lastSeen > 7000 && document.visibilityState === 'visible') { lastSeen = Date.now(); peer && peer.open ? openConn() : connect(); } }, 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && joined && (!conn || !conn.open)) connect(); });

  let lastKey = '';
  function onData(d) {
    lastSeen = Date.now();
    if (!d || d.t !== 'mstate') return;
    joined = true;
    const key = JSON.stringify(d); if (key === lastKey) return; lastKey = key; last = d;
    render(d);
  }
  function cmd(c) { if (conn && conn.open) conn.send({ t: 'cmd', c }); }
  // knop die twee keer getikt moet worden (voor terug / opnieuw)
  function sureBtn(label, c, disabled) {
    const b = el('button', { class: 'btn ghost' }, label); if (disabled) b.disabled = true;
    let armed = false, t;
    b.addEventListener('click', () => {
      if (!armed) { armed = true; b.classList.add('sure'); b.textContent = 'Zeker? Tik nog eens'; t = setTimeout(() => { armed = false; b.classList.remove('sure'); b.textContent = label; }, 3000); return; }
      clearTimeout(t); cmd(c);
    });
    return b;
  }
  const PH = { lobby: 'Inloggen', intro: 'Openingsscherm', round: 'Rondefilmpje', question: 'Vraag', reveal: 'Antwoord', replay: 'Reclames (antwoorden)', scoreboard: 'Tussenstand', end: 'Einde' };
  function render(d) {
    const n = d.cur >= 0 ? d.cur + 1 : 0;
    const stat = el('div', { class: 'mstat' },
      el('div', { class: 'ph' }, (d.paused ? '⏸ Gepauzeerd · ' : '') + (PH[d.phase] || d.phase) + (n ? ' · vraag ' + n + ' van ' + d.total + (d.round ? ' (ronde ' + d.round + ')' : '') : '')),
      d.text ? el('div', { class: 'qt' }, d.text) : null,
      d.answer ? el('div', { class: 'ok' }, '✅ ' + d.answer) : null,
      d.phase === 'question' ? el('div', {}, d.open ? 'Geantwoord: ' + d.answered + ' van ' + d.online.length : 'Antwoorden nog dicht') : null,
      d.phase === 'lobby' ? el('div', {}, 'Ingelogd: ' + (d.online.join(', ') || 'nog niemand')) : null);
    const score = el('div', { class: 'mscore' }, d.teams.map(t => el('span', { style: 'background:' + t.color }, t.name + ': ' + t.score)));
    const canPause = !['lobby', 'end'].includes(d.phase);
    const pauseBtn = el('button', { class: 'btn wide ' + (d.paused ? 'green' : ''), onclick: () => cmd('pause') }, d.paused ? '▶ Verder spelen' : '⏸ Pauze');
    if (!canPause) pauseBtn.disabled = true;
    const btns = el('div', { class: 'mbtns' },
      pauseBtn,
      el('button', { class: 'btn green wide', onclick: () => cmd('next') }, d.phase === 'lobby' ? 'Start nu ▶' : 'Volgende ▶'),
      sureBtn(n ? '◀ Vorige vraag' + (n > 1 ? ' (' + (n - 1) + ')' : '') : '◀ Vorige vraag', 'back', !n || n < 2),
      sureBtn('↺ Vraag ' + (n || '') + ' opnieuw', 'restart', !n),
      d.hasMedia ? el('button', { class: 'btn ghost', style: 'grid-column:1/-1', onclick: () => cmd('replay') }, '🎵 Fragment opnieuw') : null);
    screen(stat, score, btns,
      el('p', { class: 'hint', style: 'margin-top:14px;font-size:13px;opacity:.7' }, 'Bij "opnieuw" of "terug" vervallen de punten van die vragen en worden ze opnieuw gespeeld.'));
  }

  KQ.keepAwake && KQ.keepAwake();
  if (code) { localStorage.setItem('kq_mcode', code); connect(); } else codeForm();
})();
