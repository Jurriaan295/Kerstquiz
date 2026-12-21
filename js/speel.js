(function () {
  const { el } = KQ;
  const $app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  let code = (params.get('c') || localStorage.getItem('kq_code') || '').toUpperCase().replace(/[^A-Z]/g, '');
  // wie ben jij? 0 = eerste speler (Jildou), 1 = tweede (Siemen); onthouden per tv-code
  let who = localStorage.getItem('kq_code') === code && localStorage.getItem('kq_who') !== null ? Number(localStorage.getItem('kq_who')) : null;
  function joinMsg() { return { t: 'join', pid: 'p' + who, who, name: '' }; }

  let peer = null, conn = null, last = null, joined = false, retry = null, sentFor = -1;

  function screen(...kids) { $app.replaceChildren(el('h1', {}, '🎄 Kerst-quiz'), ...kids.filter(Boolean)); }

  function joinForm(err) {
    const ci = el('input', { placeholder: 'Code van de tv', maxlength: '6', autocapitalize: 'characters', value: code });
    const go = () => {
      code = ci.value.toUpperCase().replace(/[^A-Z]/g, '');
      if (!code) { joinForm('Vul de code van de tv in.'); return; }
      if (localStorage.getItem('kq_code') !== code) { who = null; localStorage.removeItem('kq_who'); }
      localStorage.setItem('kq_code', code);
      connect();
    };
    ci.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    screen(el('div', { class: 'card' },
      err ? el('p', { style: 'color:#ffb3b3' }, err) : null,
      ci, el('button', { class: 'btn green', onclick: go }, 'Meedoen!')));
    setTimeout(() => ci.focus(), 100);
  }

  function waiting(t) { screen(el('div', { class: 'result wait' }, el('div', { class: 'big' }, '⏳'), el('h2', {}, t))); }

  function connect() {
    clearTimeout(retry);
    waiting('Verbinden met de tv…');
    if (!peer || peer.destroyed) {
      peer = new Peer(KQ.peerOptions);
      peer.on('open', openConn);
      peer.on('error', err => {
        if (err.type === 'peer-unavailable') {
          if (joined) { waiting('Verbinding met de tv kwijt, opnieuw proberen…'); retry = setTimeout(openConn, 3000); }
          else { params.delete('c'); joinForm('Geen tv gevonden met code ' + code + '. Klopt de code?'); }
          return;
        }
        if (err.type === 'browser-incompatible') { joinForm('Deze browser werkt niet. Probeer Chrome of Safari.'); return; }
        waiting('Verbindingsprobleem (' + err.type + '), opnieuw proberen…');
        retry = setTimeout(() => { try { peer.destroy(); } catch (e) {} peer = null; connect(); }, 3000);
      });
      peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1500); });
    } else if (peer.open) openConn();
  }
  function openConn() {
    if (conn) try { conn.close(); } catch (e) {}
    const c = peer.connect(KQ.PREFIX + code, { reliable: true });
    // geen antwoord binnen 8 s (tv net herladen)? opnieuw proberen
    setTimeout(() => { if (c === conn && !c.open) { conn = null; try { c.close(); } catch (e) {} peer && peer.open ? openConn() : connect(); } }, 8000);
    conn = c;
    c.on('open', () => c.send(who === 0 || who === 1 ? joinMsg() : { t: 'hello' }));
    c.on('data', d => { if (c === conn) onData(d); });
    c.on('close', () => { if (c === conn) lost(); });
    c.on('error', () => { if (c === conn) lost(); });
  }
  function lost() {
    if (!joined) return;
    waiting('Verbinding met de tv kwijt, opnieuw proberen…');
    clearTimeout(retry); retry = setTimeout(() => (peer && peer.open ? openConn() : connect()), 2000);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && joined && (!conn || !conn.open)) connect();
  });

  let lastKey = '', lastSeen = 0, deadline = 0;
  function onData(d) {
    lastSeen = Date.now();
    if (!d || d.t !== 'state') return;
    joined = true;
    if (typeof d.endsIn === 'number') deadline = Date.now() + d.endsIn;
    const key = JSON.stringify(Object.assign({}, d, { endsIn: 0 }));
    if (key === lastKey) return; // niets veranderd (tv stuurt regelmatig de stand opnieuw)
    lastKey = key; last = d;
    if (d.phase !== 'question') sentFor = -1;
    render(d);
    let ov = document.getElementById('pauseov');
    if (d.paused && !ov) document.body.append(el('div', { class: 'pauseov', id: 'pauseov' }, el('div', {}, '⏸'), el('b', {}, 'Pauze'), el('small', {}, 'Even wachten, de quizmaster heeft gepauzeerd')));
    if (!d.paused && ov) ov.remove();
  }
  // tv stuurt elke 2 s de stand; horen we >7 s niets, dan meteen opnieuw verbinden
  setInterval(() => { if (joined && lastSeen && Date.now() - lastSeen > 7000 && document.visibilityState === 'visible') { lastSeen = Date.now(); lastKey = ''; peer && peer.open ? openConn() : connect(); } }, 1000);
  setInterval(() => { const e = document.getElementById('startcd'); if (e && deadline) e.textContent = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)); }, 200);
  // aftelbalk gelijk met de tv
  setInterval(() => { const b = document.getElementById('tbar'); if (!b || !last || !last.limit) return; const left = Math.max(0, deadline - Date.now()); b.style.width = (left / last.limit * 100) + '%'; const t = document.getElementById('tleft'); if (t) t.textContent = Math.ceil(left / 1000); }, 100);

  function teamOf(d) { return d.teams && (d.team === 0 || d.team === 1) ? d.teams[d.team] : null; }
  function status(d) {
    const t = teamOf(d);
    return el('div', { class: 'status' }, el('span', {}, '👤 ' + d.name), t ? el('span', { style: 'background:' + t.color + ';padding:2px 8px;border-radius:8px' }, t.icon + ' ' + t.name) : null, el('span', {}, d.score + ' punten'));
  }
  function pickPlayer(d) {
    joined = true;
    screen(el('div', { class: 'card' }, el('h2', { style: 'margin:4px 0' }, 'Wie ben jij?'),
      el('div', { class: 'teampick' }, d.teams.map((t, i) => el('button', { class: 'pbtn', style: 'background:' + t.color, onclick: () => {
        who = i; localStorage.setItem('kq_who', String(i)); localStorage.setItem('kq_code', code);
        lastKey = ''; conn && conn.open && conn.send(joinMsg());
      } }, el('span', { class: 'sym' }, t.icon), el('span', {}, 'Ik ben ' + t.player))))));
  }
  function pickTeam(d) {
    screen(status(d), el('div', { class: 'card' }, el('h2', { style: 'margin:4px 0' }, 'Kies je team'),
      el('div', { class: 'teampick' }, d.teams.map((t, i) => el('button', { class: 'pbtn', style: 'background:' + t.color, onclick: () => { conn && conn.open && conn.send({ t: 'team', team: i }); } },
        el('span', { class: 'sym' }, t.icon), el('span', {}, t.name))))));
  }

  function render(d) {
    if (d.phase === 'pickplayer') { pickPlayer(d); return; }
    if (d.phase === 'pickteam') { pickTeam(d); return; }
    if (d.phase === 'lobby' || d.phase === 'intro') {
      const t = teamOf(d);
      screen(status(d), el('div', { class: 'result wait', style: t ? 'background:' + t.color : '' }, el('div', { class: 'big' }, t ? t.icon : '🎅'), el('h2', {}, 'Hoi ' + d.name + '!'), d.starting ? el('p', { style: 'font-size:22px;font-weight:bold' }, 'De quiz begint over ', el('span', { id: 'startcd' }, '')) : el('p', {}, d.phase === 'intro' ? 'Kijk naar de tv!' : 'Wachten op de andere speler…')),
        el('button', { class: 'btn ghost', style: 'margin-top:12px', onclick: () => { who = null; localStorage.removeItem('kq_who'); lastKey = ''; conn && conn.open && conn.send({ t: 'hello' }); } }, 'Ik ben iemand anders'));
      return;
    }
    if (d.phase === 'replay') {
      screen(status(d), el('div', { class: 'result wait' }, el('div', { class: 'big' }, '📺'), el('h2', {}, 'De antwoorden!'), el('p', {}, 'Kijk naar de tv: de hele reclame (' + d.idx + ' van ' + d.count + ')')));
      return;
    }
    if (d.phase === 'round') {
      screen(status(d), el('div', { class: 'result wait' }, el('div', { class: 'big' }, '🥊'), el('h2', {}, 'Ronde ' + d.round), el('p', { style: 'font-size:24px;font-weight:bold' }, d.roundTitle || ''), el('p', {}, 'Kijk naar de tv!')));
      return;
    }
    if (d.phase === 'question') {
      const head = el('div', { class: 'card', style: 'margin:8px 0' }, 'Vraag ' + (d.qi + 1) + ' van ' + d.total);
      const timebar = d.open ? el('div', { class: 'ptimer' }, el('div', { id: 'tbar' }), el('span', { id: 'tleft' }, '')) : el('div', { class: 'ptimer wait' }, el('span', {}, 'Lees de vraag op de tv…'));
      if (d.answered || sentFor === d.qi) { screen(status(d), head, timebar, el('div', { class: 'result wait' }, el('div', { class: 'big' }, '🎁'), el('h2', {}, 'Antwoord verstuurd!'), el('p', {}, 'Even wachten op de rest…'))); return; }
      const btns = el('div', { class: 'pbtns' + (d.n <= 2 ? ' two' : '') });
      for (let i = 0; i < d.n; i++) {
        btns.append(el('button', { class: 'pbtn' + (d.open ? '' : ' dim'), style: 'background:' + KQ.COLORS[i], onclick: () => { if (d.open) answer(d.qi, i); } },
          el('span', { class: 'sym' }, KQ.SYMBOLS[i]), el('span', {}, (d.opts && d.opts[i]) || '')));
      }
      screen(status(d), head, timebar, btns);
      return;
    }
    if (d.phase === 'reveal') {
      if (navigator.vibrate) navigator.vibrate(d.correct ? [80, 60, 80] : 300);
      const cls = !d.answered ? 'no' : d.correct ? 'ok' : 'no';
      screen(status(d), el('div', { class: 'result ' + cls },
        el('div', { class: 'big' }, !d.answered ? '⌛' : d.correct ? '🎉' : '🙈'),
        el('h2', {}, !d.answered ? 'Te laat!' : d.correct ? 'Goed!' : 'Helaas, fout'),
        d.correct ? el('p', { style: 'font-size:26px;font-weight:bold' }, '+' + d.points) : null,
        el('p', {}, 'Je staat op plek ' + d.rank + ' van ' + d.players)));
      return;
    }
    if (d.phase === 'scoreboard') {
      screen(status(d), el('div', { class: 'result wait' }, el('div', { class: 'big' }, d.rank === 1 ? '👑' : '🏆'), el('h2', {}, 'Plek ' + d.rank + ' van ' + d.players), el('p', {}, d.score + ' punten')));
      return;
    }
    if (d.phase === 'end') {
      const medal = ['🥇', '🥈', '🥉'][d.rank - 1] || '🎄';
      const ts = d.teamScores, t = teamOf(d);
      let teamLine = null;
      if (ts && t) { const mine = ts[d.team], other = ts[1 - d.team]; teamLine = el('h2', {}, mine > other ? '🏆 ' + t.name + ' wint!' : mine < other ? 'Jouw team heeft verloren 😅' : '🤝 Gelijkspel!'); }
      screen(status(d), el('div', { class: 'result ' + (d.rank <= 3 ? 'ok' : 'wait') }, teamLine, el('div', { class: 'big' }, medal), el('h2', {}, 'Jij: plek ' + d.rank), el('p', {}, d.score + ' punten'), el('p', {}, 'Fijne kerstdagen!')));
    }
  }

  function answer(qi, a) {
    if (!conn || !conn.open) return;
    sentFor = qi;
    conn.send({ t: 'answer', qi, a });
    if (navigator.vibrate) navigator.vibrate(40);
    render(Object.assign({}, last, { answered: true }));
  }

  // volledig scherm + scherm aan: bij elke tik (browsers staan dit alleen toe na een tik)
  KQ.keepAwake();
  document.addEventListener('pointerdown', () => KQ.fullscreen(), true);

  if (code && params.get('c')) { if (localStorage.getItem('kq_code') !== code) { who = null; localStorage.removeItem('kq_who'); } localStorage.setItem('kq_code', code); connect(); }
  else joinForm();
})();
