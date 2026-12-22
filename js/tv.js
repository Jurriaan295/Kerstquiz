(function () {
  const { el } = KQ;
  const $screen = document.getElementById('screen');
  const $msg = document.getElementById('msg');

  // ---------- sneeuw ----------
  const snow = document.getElementById('snow');
  for (let i = 0; i < 36; i++) {
    const f = el('div', { class: 'flake', style: `left:${Math.random() * 100}vw;font-size:${1 + Math.random() * 2.5}vmin;animation-duration:${8 + Math.random() * 14}s;animation-delay:${-Math.random() * 20}s` }, '❄');
    snow.append(f);
  }

  const S = {
    code: null, quiz: null, peer: null,
    players: new Map(),  // pid -> {name, score, conn, online, last, prevRank}
    qi: -1, phase: 'lobby', open: false, openAt: 0,
    answers: new Map(),  // pid -> {a, ms}
    timer: null, auto: localStorage.getItem('kq_auto') !== '0', autoTimer: null, autoLeft: 0,
    media: null, hist: {}, masters: new Set(), paused: false
  };

  function toast(t, ms) {
    $msg.textContent = t; $msg.classList.remove('hidden');
    clearTimeout(toast.t); toast.t = setTimeout(() => $msg.classList.add('hidden'), ms || 4000);
  }

  // ---------- opslaan / herstellen ----------
  function save() {
    const players = [...S.players].map(([pid, p]) => [pid, { name: p.name, score: p.score, team: p.team }]);
    localStorage.setItem('kq_game', JSON.stringify({ code: S.code, ts: Date.now(), qi: S.qi, phase: S.phase, players, hist: S.hist }));
  }
  function restore() {
    try {
      const g = JSON.parse(localStorage.getItem('kq_game') || 'null');
      if (!g || Date.now() - g.ts > 12 * 3600e3) return false;
      S.code = g.code; S.hist = g.hist || {};
      for (const [pid, p] of g.players) S.players.set(pid, { name: p.name, score: p.score, team: p.team, online: false, last: 0 });
      if (g.phase === 'lobby' || g.phase === 'intro' || g.phase === 'end' || g.qi < 0) { S.phase = 'lobby'; return true; }
      S.qi = g.phase === 'question' ? g.qi - 1 : g.qi; // ook 'round': qi is dan nog de vorige vraag
      S.phase = 'scoreboard';
      return true;
    } catch (e) { return false; }
  }
  function newGame() {
    stopMedia(); clearTimers();
    localStorage.removeItem('kq_game');
    S.players.forEach(p => { if (p.conn) try { p.conn.close(); } catch (e) {} });
    S.players.clear(); S.qi = -1; S.phase = 'lobby'; S.hist = {}; if (S.paused) resume();
    render(); save(); preloadNext();
  }

  // ---------- netwerk ----------
  function startPeer() {
    // vaste code, zodat de quizmaster-bladwijzer altijd werkt
    const fixed = String(S.quiz && S.quiz.tvCode || 'JVSS').toUpperCase().replace(/[^A-Z]/g, '');
    if (fixed) S.code = fixed;
    if (!S.code) S.code = KQ.newCode(4);
    const peer = new Peer(KQ.PREFIX + S.code, KQ.peerOptions);
    S.peer = peer;
    window.addEventListener('pagehide', () => { try { peer.destroy(); } catch (e) {} }, { once: true });
    peer.on('open', () => { save(); render(); });
    peer.on('connection', conn => {
      conn.on('data', d => handle(conn, d));
      conn.on('close', () => dropConn(conn));
      conn.on('error', () => dropConn(conn));
    });
    peer.on('disconnected', () => setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 2000));
    peer.on('error', err => {
      if (err.type === 'unavailable-id') {
        peer.destroy();
        // vaste code nog bezet (bijv. net herladen)? een paar keer opnieuw proberen, daarna een willekeurige code
        if (fixed) { S.idTries = (S.idTries || 0) + 1; render(); setTimeout(startPeer, 3000); return; }
        S.code = KQ.newCode(4); S.players.clear(); startPeer(); return;
      }
      if (err.type === 'peer-unavailable') return;
      if (err.type === 'browser-incompatible') { toast('Deze browser ondersteunt geen WebRTC. Probeer Silk/Chrome of een laptop.', 20000); return; }
      toast('Verbinding: ' + err.type + ' — even geduld…');
      if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        setTimeout(() => { if (peer.destroyed || peer.disconnected) { try { peer.destroy(); } catch (e) {} startPeer(); } }, 4000);
      }
    });
  }
  function dropConn(conn) {
    S.masters.delete(conn);
    for (const p of S.players.values()) if (p.conn === conn) { p.online = false; p.conn = null; }
    if (S.phase === 'lobby') { render(); checkAutoStart(); }
  }
  function send(p, msg) { if (p && p.conn && p.conn.open) try { p.conn.send(msg); } catch (e) {} }

  function handle(conn, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'master') { conn.master = true; S.masters.add(conn); sendMaster(conn); return; }
    if (d.t === 'cmd') { if (conn.master) masterCmd(String(d.c || '')); return; }
    if (d.t === 'hello') {
      const T = teams();
      try { conn.send({ t: 'state', phase: 'pickplayer', teams: T.map(x => ({ name: x.name, color: x.color, icon: x.icon, player: x.player })) }); } catch (e) {}
      return;
    }
    if (d.t === 'join') {
      const pid = String(d.pid || '').slice(0, 40);
      let name = String(d.name || '').replace(/\s+/g, ' ').trim().slice(0, 18) || 'Speler';
      if (!pid) return;
      const who = d.who === 0 || d.who === 1 ? d.who : null;
      if (who !== null) { name = teams()[who].player; if (S.players.has(pid)) { const q = S.players.get(pid); q.name = name; q.team = who; } }
      let p = S.players.get(pid);
      if (!p) {
        // naam dubbel? voeg nummer toe
        const names = new Set([...S.players.values()].map(x => x.name.toLowerCase()));
        let n = name, k = 2; while (names.has(n.toLowerCase())) n = name + ' ' + k++;
        p = { name: who !== null ? name : n, score: 0, online: true, last: 0 };
        if (who !== null) p.team = who;
        S.players.set(pid, p);
      }
      if (p.conn && p.conn !== conn) try { p.conn.close(); } catch (e) {}
      p.conn = conn; p.online = true; conn.pid = pid;
      sendState(pid);
      save();
      if (S.phase === 'lobby') { render(); checkAutoStart(); }
      else if (S.phase === 'question') updateAnswered();
      return;
    }
    if (d.t === 'team') {
      const p = conn.pid && S.players.get(conn.pid); if (!p) return;
      const t = Number(d.team); if (t !== 0 && t !== 1) return;
      if (p.team === 0 || p.team === 1) { if (S.phase !== 'lobby' && S.phase !== 'intro') { sendState(conn.pid); return; } }
      p.team = t; sendState(conn.pid); save();
      if (S.phase === 'lobby') render();
      return;
    }
    if (d.t === 'answer') {
      const pid = conn.pid; if (!pid || !S.players.has(pid)) return;
      if (S.phase !== 'question' || !S.open || S.paused || d.qi !== S.qi || S.answers.has(pid)) return;
      const a = Number(d.a); const n = KQ.options(S.quiz.questions[S.qi]).length;
      if (!(a >= 0 && a < n)) return;
      S.answers.set(pid, { a, ms: Date.now() - S.openAt });
      sendState(pid);
      updateAnswered();
      const online = [...S.players.values()].filter(p => p.online && (p.team === 0 || p.team === 1)).length;
      if (S.answers.size >= online && online > 0) setTimeout(endQuestion, 600);
      return;
    }
    if (d.t === 'have') {
      const ids = Array.isArray(d.ids) ? d.ids.map(String) : [];
      KQ.files.keys().then(have => conn.send({ t: 'haveres', missing: ids.filter(i => !have.includes(i)) }))
        .catch(() => conn.send({ t: 'haveres', missing: ids }));
      return;
    }
    if (d.t === 'filestart') {
      conn.incoming = conn.incoming || {};
      conn.incoming[d.id] = { name: String(d.name || ''), type: String(d.type || ''), parts: [] };
      toast('Bestand ontvangen: ' + d.name, 3000);
      conn.send({ t: 'ack', id: d.id });
      return;
    }
    if (d.t === 'chunk') {
      const f = conn.incoming && conn.incoming[d.id]; if (!f) return;
      f.parts.push(d.data);
      conn.send({ t: 'ack', id: d.id });
      return;
    }
    if (d.t === 'fileend') {
      const f = conn.incoming && conn.incoming[d.id]; if (!f) return;
      const blob = new Blob(f.parts, { type: f.type });
      delete conn.incoming[d.id];
      KQ.files.put(String(d.id), { blob, name: f.name, type: f.type })
        .then(() => conn.send({ t: 'filedone', id: d.id, ok: true }))
        .catch(e => conn.send({ t: 'filedone', id: d.id, ok: false, msg: String(e) }));
      return;
    }
    if (d.t === 'quiz') {
      if (d.quiz && !Array.isArray(d.quiz.rounds)) { conn.send({ t: 'quizres', ok: false, msg: 'Je editor-pagina is verouderd. Ververs de editor (F5) en stuur opnieuw.' }); return; }
      if (S.phase !== 'lobby' && S.phase !== 'intro' && S.phase !== 'end') { conn.send({ t: 'quizres', ok: false, msg: 'De tv is midden in een spel. Ga eerst terug naar de lobby (Nieuw spel).' }); return; }
      const q = d.quiz;
      if (!q || !Array.isArray(q.questions) || !q.questions.length) { conn.send({ t: 'quizres', ok: false, msg: 'Lege quiz' }); return; }
      S.quiz = q; localStorage.setItem('kq_quiz', JSON.stringify(q));
      conn.send({ t: 'quizres', ok: true, msg: q.questions.length + ' vragen staan nu op de tv' });
      toast('Nieuwe quiz ontvangen: ' + q.questions.length + ' vragen');
      if (S.phase === 'end') S.phase = 'lobby'; S.qi = -1; render(); preloadNext();
      return;
    }
  }

  function ranking() {
    return [...S.players.entries()].sort((a, b) => b[1].score - a[1].score);
  }
  function teams() {
    const t = (S.quiz && Array.isArray(S.quiz.teams) && S.quiz.teams.length === 2) ? S.quiz.teams : [];
    return [
      Object.assign({ name: 'Team Jildou', color: '#d62839', icon: '🎅' }, t[0] || {}),
      Object.assign({ name: 'Team Siemen', color: '#1f6fd1', icon: '⛪' }, t[1] || {})
    ].map(x => Object.assign({ player: String(x.name).replace(/^Team\s+/i, '') }, x));
  }
  // teamscore: totaal bij gelijke teams, anders gemiddelde per speler (eerlijk bij 2 tegen 3)
  function teamScores() {
    const sum = [0, 0], cnt = [0, 0];
    for (const p of S.players.values()) if (p.team === 0 || p.team === 1) { sum[p.team] += p.score; cnt[p.team]++; }
    const avg = cnt[0] !== cnt[1] && cnt[0] && cnt[1];
    return { avg: !!avg, cnt, score: [0, 1].map(i => avg ? Math.round(sum[i] / cnt[i]) : sum[i]) };
  }
  function rankOf(pid) { return ranking().findIndex(([id]) => id === pid) + 1; }

  function sendState(pid) {
    const p = S.players.get(pid); if (!p) return;
    const T = teams();
    const base = { t: 'state', paused: S.paused || undefined, name: p.name, score: p.score, rank: rankOf(pid), players: S.players.size, title: S.quiz && S.quiz.title, teams: T.map(x => ({ name: x.name, color: x.color, icon: x.icon, player: x.player })), team: p.team };
    if (p.team !== 0 && p.team !== 1) { send(p, Object.assign(base, { phase: 'pickteam' })); return; }
    if (S.phase === 'end') { const ts = teamScores(); base.teamScores = ts.score; }
    if (S.phase === 'round') { const r = roundOf(S.roundQi); send(p, Object.assign(base, { phase: 'round', round: r, roundTitle: roundInfo(r).title })); return; }
    if (S.phase === 'question') {
      const q = S.quiz.questions[S.qi];
      send(p, Object.assign(base, { phase: 'question', qi: S.qi, total: S.quiz.questions.length, n: KQ.options(q).length, opts: KQ.options(q), type: q.type, answered: S.answers.has(pid), open: S.open, endsIn: S.open ? Math.max(0, S.openAt + S.limitMs - (S.paused ? S.pausedAt : Date.now())) : null, limit: S.open ? S.limitMs : null }));
    } else if (S.phase === 'replay') {
      const list = roundInfo(roundOf(S.qi)).reveal || [];
      send(p, Object.assign(base, { phase: 'replay', title: (list[S.replayIdx] || {}).title || '', idx: S.replayIdx + 1, count: list.length }));
    } else if (S.phase === 'reveal') {
      const a = S.answers.get(pid);
      send(p, Object.assign(base, { phase: 'reveal', answered: !!a, correct: !!(a && a.ok), points: a ? a.points : 0, qi: S.qi, total: S.quiz.questions.length }));
    } else {
      send(p, Object.assign(base, { phase: S.phase }, S.phase === 'intro' && S.introEndAt ? { endsIn: Math.max(0, S.introEndAt - Date.now()), starting: true } : {}));
    }
  }
  function broadcast() { for (const pid of S.players.keys()) sendState(pid); for (const c of S.masters) sendMaster(c); }

  // ---------- timers ----------
  function clearTimers() { S.autoTick = null; clearTimeout(S.roundTimer); clearInterval(S.timer); S.timer = null; clearInterval(S.autoTimer); S.autoTimer = null; clearTimeout(S.openDelay); }
  function autoAdvance(sec, $label) {
    clearInterval(S.autoTimer); S.autoTimer = null;
    if (!S.auto) { if ($label) $label.textContent = ''; return; }
    S.autoLeft = sec;
    const tick = () => {
      if ($label) $label.textContent = 'Automatisch verder over ' + S.autoLeft + ' s';
      if (S.autoLeft-- <= 0) { clearInterval(S.autoTimer); S.autoTimer = null; next(); }
    };
    S.autoTick = tick; tick(); S.autoTimer = setInterval(tick, 1000);
  }

  // ---------- media ----------
  let ytReady = false, ytQueue = [];
  window.onYouTubeIframeAPIReady = () => { ytReady = true; ytQueue.forEach(f => f()); ytQueue = []; };
  (function () { const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.append(s); })();

  // YouTube-spelers wonen in een vaste laag (#ytstage) zodat we het volgende fragment
  // al stil kunnen voorladen (reclame loopt dan tijdens het scorebord).
  const stage = el('div', { id: 'ytstage' });
  document.body.append(stage);
  let pre = null; // voorgeladen speler {qi, ...}

  function ytPlayer(q, qi) {
    const m = q.media, id = KQ.youtubeId(m.id || m.src);
    const st = Number(m.start) || 0, en = Number(m.end) || 0;
    const wrap = el('div', { class: 'ytslot' }), holder = el('div', {});
    const cover = el('div', { class: 'cover hidden' }, el('span', {}, '🎵'));
    wrap.append(holder, cover); stage.append(wrap);
    const P = { qi, wrap, cover, st, en, hide: !!m.hide, active: false, ready: false, started: false, done: false, onStart: null, onEnd: null };
    const create = () => {
      if (P.dead) return;
      const vars = { autoplay: 1, mute: 1, controls: 0, rel: 0, modestbranding: 1, playsinline: 1, start: Math.floor(st), iv_load_policy: 3, disablekb: 1, fs: 0 };
      P.yt = new YT.Player(holder, {
        host: 'https://www.youtube-nocookie.com', videoId: id, playerVars: vars,
        events: {
          onReady: e => { if (P.active) { e.target.unMute(); e.target.setVolume(100); } else e.target.mute(); e.target.playVideo(); },
          onStateChange: e => {
            if (e.data === YT.PlayerState.PLAYING) {
              if (!P.active) { // voorladen: reclame is voorbij, fragment staat klaar
                if (!P.ready) { P.ready = true; e.target.pauseVideo(); e.target.seekTo(st, true); }
                else e.target.pauseVideo();
              } else if (!P.started) { P.started = true; if (P.hide) P.cover.classList.remove('hidden'); P.onStart && P.onStart(); }
            }
            if (e.data === YT.PlayerState.ENDED && P.active) P.finish();
          },
          onError: () => { P.error = true; if (P.active) { toast('YouTube-fragment kan niet afspelen (' + id + ')'); P.finish(); } }
        }
      });
    };
    P.finish = () => { if (!P.done) { P.done = true; P.onEnd && P.onEnd(); } };
    P.activate = (onStart, onEnd) => {
      P.active = true; P.onStart = onStart; P.onEnd = onEnd;
      stage.querySelectorAll('.ytslot').forEach(w => w.classList.toggle('on', w === wrap));
      if (P.error) { setTimeout(P.finish, 0); return; }
      if (P.yt && P.yt.unMute) { try { P.yt.unMute(); P.yt.setVolume(100); if (P.ready) P.yt.seekTo(st, true); P.yt.playVideo(); } catch (e) {} }
      P.poll = setInterval(() => {
        try { if (en && P.started && P.yt.getCurrentTime() >= en) { P.yt.pauseVideo(); clearInterval(P.poll); P.finish(); } } catch (e) {}
      }, 250);
    };
    P.replay = () => { try { P.yt.seekTo(st, true); P.yt.playVideo(); } catch (e) {} };
    P.uncover = () => P.cover.classList.add('hidden');
    P.destroy = () => { P.dead = true; clearInterval(P.poll); try { P.yt && P.yt.destroy(); } catch (e) {} wrap.remove(); };
    if (ytReady) setTimeout(create, 0); else ytQueue.push(create);
    return P;
  }
  function placeStage() {
    const ph = document.querySelector('.ytwrap.yt');
    if (!ph || !S.media || !S.media.yt) { stage.classList.remove('show'); return; }
    const r = ph.getBoundingClientRect();
    Object.assign(stage.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    stage.classList.add('show');
  }
  window.addEventListener('resize', placeStage);

  function preloadNext() {
    const i = S.qi + 1, q = S.quiz && S.quiz.questions[i];
    if (pre && pre.qi !== i) { pre.destroy(); pre = null; }
    if (!q || !q.media || q.media.kind !== 'youtube' || pre) return;
    pre = ytPlayer(q, i);
  }

  async function fileUrl(m) {
    if (!m.file) return m.src;
    const rec = await KQ.files.get(m.file).catch(() => null);
    if (!rec) { toast('Bestand "' + (m.name || m.file) + '" staat niet op deze tv. Stuur de quiz opnieuw vanuit de editor.', 8000); return null; }
    return URL.createObjectURL(rec.blob);
  }

  function stopMedia() {
    const m = S.media; S.media = null;
    stage.classList.remove('show');
    if (!m) return;
    try { if (m.yt) m.yt.destroy(); } catch (e) {}
    try { if (m.elm) { m.elm.pause(); m.elm.removeAttribute('src'); m.elm.load(); } } catch (e) {}
    if (m.url) URL.revokeObjectURL(m.url);
    if (m.url2) URL.revokeObjectURL(m.url2);
    clearInterval(m.poll); clearInterval(m.cd);
  }
  // Firestick-app: video toont daar geen beeld, dus bewegend plaatje (webp) + los geluid (mp3)
  function useAnim(m) { return KQ.inApp && m && m.anim && m.audio && !m.file; }
  function animVideo(m, box, state) {
    const a = document.createElement('audio'); a.preload = 'auto'; a.src = m.audio;
    const img = el('img', { class: 'vidanim', alt: '' }); box.append(img);
    const blobP = fetch(m.anim).then(r => r.ok ? r.blob() : null).catch(() => null);
    let shown = false;
    a.addEventListener('playing', () => { if (shown) return; shown = true; blobP.then(b => { const u = b ? URL.createObjectURL(b) : m.anim + '?t=' + Date.now(); if (b) state.url2 = u; img.src = u; }); });
    return a;
  }
  function buildMedia(q, onEnd, onStart) {
    const m = q.media; if (!m || !m.kind) return null;
    const box = el('div', { class: 'media' });
    const state = { done: false, started: false }; S.media = state;
    const ended = () => { if (S.media === state && !state.done) { state.done = true; onEnd && onEnd(); } };
    const started = () => { if (S.media === state && !state.started) { state.started = true; onStart && onStart(); } };
    const st = Number(m.start) || 0, en = Number(m.end) || 0;
    if (m.kind === 'emoji') { box.append(el('div', { class: 'emojipic' }, m.text || '')); state.done = true; return box; }
    if (m.kind === 'image') {
      const img = el('img', { alt: '', class: m.blur ? 'blurimg' : '' }); box.append(img); state.done = true;
      fileUrl(m).then(u => { if (u) { img.src = u; if (m.file) state.url = u; } });
      return box;
    }
    if (m.kind === 'audio' || m.kind === 'video') {
      const anim = m.kind === 'video' && !m.hide && useAnim(m);
      const elm = anim ? animVideo(m, box, state) : document.createElement(m.kind === 'audio' ? 'audio' : 'video');
      elm.preload = 'auto'; elm.playsInline = true; state.elm = elm;
      // bij een geluidsfragment eerst aftellen: "Luister naar het volgende geluidsfragment in 5, 4, 3, 2, 1"
      const countdown = m.kind === 'audio' || m.hide;
      state.go = !countdown;
      const playNow = () => { try { elm.currentTime = st; } catch (e) {} elm.play().catch(() => toast('Druk op "Fragment opnieuw" om het geluid te starten')); };
      elm.addEventListener('loadedmetadata', () => { if (state.go) playNow(); });
      elm.addEventListener('timeupdate', () => { if (en && elm.currentTime >= en) { elm.pause(); ended(); } });
      elm.addEventListener('ended', ended);
      elm.addEventListener('playing', started);
      elm.addEventListener('error', () => { if (elm.getAttribute('src')) { toast('Kon media niet laden: ' + (m.name || m.src)); ended(); } });
      if (!anim) fileUrl(m).then(u => { if (S.media !== state) return; if (!u) { ended(); return; } if (m.file) state.url = u; elm.src = u; });
      if (anim) { /* plaatje staat al in box, audio onzichtbaar */ }
      else if (m.kind === 'video' && !m.hide) box.append(elm);
      else {
        const cover = el('div', { class: 'cover' }, el('span', {}, '🎵'));
        box.append(el('div', { class: 'ytwrap' }, cover), elm); elm.style.display = 'none';
        if (countdown) {
          let n = 5;
          const draw = () => cover.replaceChildren(el('div', { class: 'listen' }, el('div', {}, 'Luister naar het volgende geluidsfragment in'), el('b', { class: 'cd' }, String(n))));
          draw(); tone(880, 0, .15, .2);
          state.cd = setInterval(() => {
            if (S.media !== state) { clearInterval(state.cd); return; }
            if (S.paused) return;
            n--;
            if (n > 0) { draw(); tone(880, 0, .15, .2); return; }
            clearInterval(state.cd); tone(1760, 0, .3, .25);
            cover.replaceChildren(el('span', {}, '🎵'));
            state.go = true; if (elm.readyState >= 1) playNow();
          }, 1000);
        }
      }
      return box;
    }
    if (m.kind === 'youtube') {
      box.append(el('div', { class: 'ytwrap yt' }));
      let P = pre && pre.qi === S.qi ? pre : null; pre = null;
      if (!P) P = ytPlayer(q, S.qi);
      state.yt = P;
      P.activate(started, ended);
      setTimeout(placeStage, 30);
      return box;
    }
    return null;
  }
  function replayMedia() {
    const q = S.quiz.questions[S.qi]; const m = S.media; if (!q || !q.media || !m) return;
    const st = Number(q.media.start) || 0;
    if (m.yt) m.yt.replay();
    if (m.elm) { m.elm.currentTime = st; m.elm.play(); }
  }

  // ---------- schermen ----------
  function joinUrl() { return new URL('speel.html', location.href).href.split('#')[0] + '?c=' + S.code; }
  function qrImg(text) {
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    return el('img', { src: qr.createDataURL(8, 2), alt: 'QR-code' });
  }
  function primary(label, fn, cls) {
    const b = el('button', { class: 'btn ' + (cls || 'green'), onclick: fn }, label);
    setTimeout(() => b.focus(), 50);
    return b;
  }

  function render() {
    $screen.replaceChildren();
    if (!S.quiz) return;
    if (S.phase === 'intro') return renderIntro();
    if (S.phase === 'lobby') return renderLobby();
    if (S.phase === 'scoreboard') return renderBoard();
    if (S.phase === 'end') return renderEnd();
  }

  function renderIntro() {
    const T = teams();
    $screen.append(
      el('div', { class: 'intro' },
        el('img', { src: S.quiz.introImage || 'img/vs.webp', alt: '' }),
        el('div', { class: 'introbar' },
          el('span', { class: 'tname', style: 'background:' + T[0].color }, T[0].name),
            el('span', { class: 'tname', style: 'background:' + T[1].color }, T[1].name))),
      el('div', { class: 'bar' },
        KQ.inApp ? null : el('button', { class: 'btn small ghost', onclick: fullscreen }, '⛶ Volledig scherm'),
        el('span', { class: 'grow' }))
    );
    const cd = el('div', { class: 'introcd hidden' }, 'De quiz begint over ', el('b', { id: 'introcd' }, ''));
    document.querySelector('.intro').append(cd);
    clearTimeout(S.introTimer); clearInterval(S.introTick);
    // intromuziek met aftellen; als die afgelopen is begint de quiz vanzelf
    const startCount = ms => {
      S.introEndAt = Date.now() + ms; cd.classList.remove('hidden'); broadcast();
      const tick = () => { const e = document.getElementById('introcd'); if (e) e.textContent = Math.max(0, Math.ceil((S.introEndAt - Date.now()) / 1000)); };
      tick(); S.introTick = setInterval(tick, 200);
      S.introTimer = setTimeout(() => { if (S.phase === 'intro') next(); }, ms);
    };
    S.introStartCount = startCount;
    const src = S.quiz.introMusic === undefined ? 'media/intro.mp3' : S.quiz.introMusic;
    if (!src) { startCount(26000); return; }
    const a = S.introAudio || (S.introAudio = new Audio());
    a.src = src; a.currentTime = 0;
    const hint = el('div', { class: 'presshint hidden' }, '▶ Druk op OK om te beginnen');
    document.querySelector('.intro').append(hint);
    const begin = () => startCount(Math.round(((isFinite(a.duration) && a.duration > 3 ? a.duration : 26) - a.currentTime) * 1000) + 500);
    const start = () => a.play().then(() => { hint.classList.add('hidden'); if (a.readyState >= 1) begin(); else a.addEventListener('loadedmetadata', begin, { once: true }); }).catch(() => {
      // browser blokkeert geluid tot er een knop is ingedrukt: wacht op de eerste druk op OK
      hint.classList.remove('hidden');
      const go = () => { S.introSwallow = true; setTimeout(() => { S.introSwallow = false; }, 300); document.removeEventListener('keydown', go, true); document.removeEventListener('pointerdown', go, true); if (S.phase === 'intro') { a.currentTime = 0; start(); } };
      document.addEventListener('keydown', go, true); document.addEventListener('pointerdown', go, true);
    });
    a.onerror = () => { if (S.phase === 'intro' && !S.introEndAt) { hint.classList.add('hidden'); startCount(26000); } };
    S.introEndAt = 0;
    start();
  }

  // zodra beide spelers ingelogd zijn: naar het openingsscherm (VS + muziek + aftellen)
  function checkAutoStart() {
    if (S.phase !== 'lobby') { clearTimeout(S.goIntro); S.goIntro = 0; return; }
    const ready = [0, 1].every(t => [...S.players.values()].some(p => p.team === t && p.online));
    if (ready && !S.goIntro) {
      chime(); render();
      S.goIntro = setTimeout(() => { S.goIntro = 0; if (S.phase === 'lobby') next(); }, 2000);
    } else if (!ready && S.goIntro) { clearTimeout(S.goIntro); S.goIntro = 0; render(); }
  }

  function renderLobby() {
    const url = S.code && ((S.peer && S.peer.open) || (S.relayUp && S.relayUp.size)) ? joinUrl() : null;
    const T = teams();
    const list = el('div', { class: 'teamcols' }, [0, 1].map(t => el('div', { class: 'teamcol', style: 'border-color:' + T[t].color },
      el('div', { class: 'teamhead', style: 'background:' + T[t].color }, T[t].icon + ' ' + T[t].name),
      el('div', { class: 'players' }, [...S.players.values()].filter(p => p.team === t).map(p => el('div', { class: 'chip' + (p.online ? '' : ' off') }, p.name))))));
    const noTeam = [...S.players.values()].filter(p => p.team !== 0 && p.team !== 1);
    const autoBtn = el('button', { class: 'btn small ghost', onclick: () => { S.auto = !S.auto; localStorage.setItem('kq_auto', S.auto ? '1' : '0'); render(); } }, 'Automatisch doorgaan: ' + (S.auto ? 'aan' : 'uit'));
    $screen.append(
      el('div', { class: 'lobby' },
        el('div', { class: 'qrbox' },
          url ? qrImg(url) : el('div', { style: 'width:42vmin;height:42vmin;display:flex;align-items:center;justify-content:center;font-size:3vmin' }, S.idTries ? 'Even geduld, de tv maakt verbinding… (' + S.idTries + ')' : 'Verbinden…'),
          el('div', { class: 'code' }, S.code || '····')
        ),
        el('div', {},
          el('h1', {}, S.quiz.title || 'Kerst-quiz'),
          el('div', { class: 'sub' }, 'Scan de QR-code en kies wie je bent.'),
          el('div', { class: 'sub', style: 'margin-top:1vh' }, S.quiz.questions.length + ' vragen · ' + S.players.size + ' speler' + (S.players.size === 1 ? '' : 's')),
          list,
          noTeam.length ? el('div', { class: 'hint', style: 'margin-top:1vh' }, 'Nog team kiezen: ' + noTeam.map(p => p.name).join(', ')) : null,
          S.goIntro ? el('div', { class: 'startcd' }, 'Iedereen is er! Daar gaan we…') : null
        )
      ),
      el('div', { class: 'bar' },
        el('button', { class: 'btn small ghost', onclick: chime }, '🔊 Test geluid'),
        KQ.inApp ? null : el('button', { class: 'btn small ghost', onclick: fullscreen }, '⛶ Volledig scherm'),
        autoBtn,
        S.players.size ? el('button', { class: 'btn small ghost', onclick: newGame }, 'Spelers wissen') : null,
        el('span', { class: 'grow' }),
        el('button', { class: 'btn small ghost', onclick: () => { chime(); next(); } }, 'Nu starten ▶')
      )
    );
  }

  function renderQuestion() {
    const q = S.quiz.questions[S.qi];
    const opts = KQ.options(q);
    const timerEl = el('div', { class: 'timer' }, '…');
    const answeredEl = el('div', { class: 'answered' }, el('b', { id: 'acount' }, '0'), 'antwoorden');
    const mediaBox = buildMedia(q, () => { if (q.mediaFirst && !S.open && S.phase === 'question') openAnswers(); }, () => {
      // fragment speelt echt (na eventuele reclame): pas dan de tijd laten lopen
      if (!q.mediaFirst && S.phase === 'question' && !S.open) { clearTimeout(S.openDelay); S.openDelay = setTimeout(openAnswers, Math.max(0, 3000 - (Date.now() - S.shownAt))); }
    });
    const ans = el('div', { class: 'answers' }, opts.map((o, i) =>
      el('div', { class: 'ans', style: 'background:' + KQ.COLORS[i] + (q.mediaFirst ? ';opacity:.25' : ''), id: 'ans' + i }, el('span', { class: 'sym' }, KQ.SYMBOLS[i]), el('span', {}, o))));
    const autoLbl = el('span', { class: 'hint', id: 'autolbl' });
    $screen.replaceChildren(
      el('div', { class: 'qhead' }, el('span', {}, 'Vraag ' + (S.qi + 1) + ' / ' + S.quiz.questions.length), el('span', { id: 'qhint', class: 'hint' }, q.mediaFirst ? 'Kijk en luister goed…' : 'Lees de vraag…')),
      el('div', { class: 'qtext' }, q.text),
      el('div', { class: 'qmid' }, timerEl, mediaBox || el('div', { class: 'media' }, el('div', { style: 'font-size:22vmin' }, q.emoji || '🎁')), answeredEl),
      ans,
      el('div', { class: 'bar' }, autoLbl,
        q.media && ['youtube', 'audio', 'video'].includes(q.media.kind) ? el('button', { class: 'btn small ghost', onclick: replayMedia }, '↺ Fragment opnieuw') : null,
        el('span', { class: 'grow' }),
        primary(q.mediaFirst ? 'Antwoorden openen' : 'Stop de tijd', () => { if (!S.open) openAnswers(); else endQuestion(); }, 'ghost'))
    );
  }
  function updateAnswered() { const e = document.getElementById('acount'); if (e) e.textContent = S.answers.size; }

  function roundOf(i) { const q = S.quiz.questions[i]; return q && q.round ? Number(q.round) : 0; }
  function roundInfo(r) { const a = Array.isArray(S.quiz.rounds) ? S.quiz.rounds : []; return Object.assign({ title: '', video: '' }, a[r - 1] || {}); }
  function needsRound(i) { const r = roundOf(i); return r > 0 && (i === 0 || roundOf(i - 1) !== r); }

  function preloadAnims() {
    S.animBlobs = S.animBlobs || {};
    (S.quiz.rounds || []).forEach(r => { if (r.anim && !S.animBlobs[r.anim]) fetch(r.anim + '?v=' + KQ.VERSION).then(x => x.ok ? x.blob() : null).then(b => { if (b) S.animBlobs[r.anim] = b; }).catch(() => {}); });
  }
  function showRound(i) {
    stopMedia(); clearTimers();
    S.phase = 'round'; S.roundQi = i;
    const r = roundOf(i), info = roundInfo(r);
    const title = el('div', { class: 'roundtitle' }, el('small', {}, 'Ronde ' + r), info.title || '');
    const box = el('div', { class: 'roundbox' });
    let finished = false;
    S.roundFinished = false;
    const finish = S.roundFinish = () => { if (finished || S.phase !== 'round' || S.roundQi !== i) return; finished = S.roundFinished = true; title.classList.add('show'); if (!info.audio) bell(); S.roundTimer = setTimeout(() => { if (S.phase === 'round' && S.roundQi === i) startQuestion(i, true); }, 3500); };
    if (info.anim) {
      // bewegend plaatje i.p.v. video: werkt ook in de Firestick-app
      // vooraf geladen (zie preloadAnims); een nieuwe blob-URL laat de animatie opnieuw beginnen
      const blob = S.animBlobs && S.animBlobs[info.anim];
      const img = el('img', { class: 'roundanim', alt: '' });
      img.addEventListener('load', () => { if (info.audio) { try { const a = new Audio(info.audio); S.roundAudio = a; a.play().catch(() => {}); } catch (e) {} } clearTimeout(S.roundTimer); S.roundTimer = setTimeout(finish, (Number(info.animMs) || 5500) + 200); });
      img.addEventListener('error', finish);
      img.src = blob ? URL.createObjectURL(blob) : info.anim + '?t=' + Date.now();
      box.append(img);
      S.roundTimer = setTimeout(finish, 20000); // vangnet als laden heel lang duurt
    } else if (info.video) {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
      v.addEventListener('ended', finish);
      v.addEventListener('error', finish);
      box.append(v);
      fileOrSrc(info).then(u => { if (u) { v.src = u; v.play().catch(() => {}); } else finish(); });
      S.roundTimer = setTimeout(finish, 12000); // vangnet
    } else setTimeout(finish, 300);
    box.append(title);
    $screen.replaceChildren(box, el('div', { class: 'bar' }, el('span', { class: 'grow' }), primary('Start ronde ' + r + ' ▶', () => startQuestion(i, true))));
    if (!info.audio) bell();
    broadcast(); save();
    preloadNext();
  }
  async function fileOrSrc(info) {
    if (!info.file) return info.video;
    const rec = await KQ.files.get(info.file).catch(() => null);
    return rec ? URL.createObjectURL(rec.blob) : info.video;
  }

  function startQuestion(i, skipRound) {
    if (!skipRound && needsRound(i)) { showRound(i); return; }
    if (S.roundAudio) { try { S.roundAudio.pause(); } catch (e) {} S.roundAudio = null; }
    clearTimeout(S.roundTimer);
    stopMedia(); clearTimers();
    S.qi = i; S.phase = 'question'; S.open = false; S.answers = new Map();
    const q = S.quiz.questions[i];
    S.shownAt = Date.now();
    renderQuestion(); broadcast(); save();
    setTimeout(preloadNext, 4000); // volgend YouTube-fragment alvast (stil) laden, zodat eventuele reclame nu al loopt
    const playable = q.media && ['youtube', 'audio', 'video'].includes(q.media.kind);
    if (!q.mediaFirst && !playable) S.openDelay = setTimeout(openAnswers, 3000);
    else if (!q.mediaFirst) { const h = document.getElementById('qhint'); if (h) h.textContent = 'Luister goed…'; S.openDelay = setTimeout(openAnswers, 30000); }
    else if (!q.media || q.media.kind === 'image') S.openDelay = setTimeout(openAnswers, 5000);
    else {
      // vangnet: als het fragment niet start of niet eindigt, toch de antwoorden openen
      const len = (Number(q.media.end) || 0) - (Number(q.media.start) || 0);
      S.openDelay = setTimeout(openAnswers, ((len > 0 ? len : 30) + 35) * 1000);
    }
  }
  function openAnswers() {
    if (S.phase !== 'question' || S.open) return;
    clearTimeout(S.openDelay);
    const q = S.quiz.questions[S.qi];
    S.open = true; S.openAt = Date.now();
    const limit = Number(q.time) || Number(S.quiz.defaultTime) || 20;
    S.limitMs = limit * 1000;
    document.querySelectorAll('.ans').forEach(a => a.style.opacity = '');
    // wazige foto wordt tijdens de bedenktijd langzaam scherp
    document.querySelectorAll('.blurimg').forEach(i => { i.style.transition = 'filter 6s ease-out'; i.classList.add('clear'); });
    const h = document.getElementById('qhint'); if (h) h.textContent = 'Kies je antwoord op je telefoon!';
    const t = document.querySelector('.timer');
    const tick = () => {
      const left = Math.max(0, Math.ceil((S.openAt + S.limitMs - Date.now()) / 1000));
      if (t) {
        t.textContent = left;
        const frac = Math.max(0, Math.min(1, (S.openAt + S.limitMs - Date.now()) / S.limitMs));
        t.style.setProperty('--p', (frac * 360).toFixed(1) + 'deg');
        t.classList.toggle('urgent', left <= 5);
        // tikkend klokje in de laatste 5 seconden
        if (left <= 5 && left > 0 && left !== S.lastTick && !S.paused) { S.lastTick = left; try { tone(left % 2 ? 1700 : 1300, 0, .06, .45); tone(left % 2 ? 1700 : 1300, .5, .05, .25); } catch (e) {} }
        if (left > 5) S.lastTick = 0;
      }
      if (left <= 0) endQuestion();
    };
    S.qTick = tick; tick(); S.timer = setInterval(tick, 250);
    broadcast();
  }
  function endQuestion() {
    if (S.phase !== 'question') return;
    if (!S.open) { S.open = true; S.openAt = Date.now(); }
    clearTimers(); S.open = false;
    const q = S.quiz.questions[S.qi];
    const correct = q.type === 'truefalse' ? (q.correct === 1 ? 1 : 0) : Number(q.correct) || 0;
    const prevRank = new Map(ranking().map(([pid], i) => [pid, i + 1]));
    for (const [pid, p] of S.players) { p.prevRank = prevRank.get(pid); p.last = 0; }
    const counts = KQ.options(q).map(() => 0);
    for (const [pid, a] of S.answers) {
      counts[a.a]++;
      a.ok = a.a === correct;
      a.points = a.ok ? Math.round(500 + 500 * Math.max(0, 1 - a.ms / S.limitMs)) : 0;
      const p = S.players.get(pid); if (p) { p.score += a.points; p.last = a.points; }
    }
    S.hist[S.qi] = [...S.answers].map(([pid, a]) => [pid, a.points]);
    S.phase = 'reveal';
    document.querySelectorAll('.blurimg').forEach(i => { i.style.transition = 'filter .6s'; i.classList.add('clear'); });
    document.querySelectorAll('.ans').forEach((e, i) => {
      e.classList.add(i === correct ? 'right' : 'wrong');
      e.append(el('span', { class: 'cnt' }, counts[i] + '×'));
    });
    const t = document.querySelector('.timer'); if (t) t.textContent = '✓';
    const h = document.getElementById('qhint'); if (h) h.textContent = 'Het goede antwoord is…';
    const bar = document.querySelector('.bar');
    const autoLbl = el('span', { class: 'hint' });
    const extra = q.fact ? el('div', { class: 'fact' }, '💡 ' + q.fact) : null;
    const replay = q.media && ['youtube', 'audio', 'video'].includes(q.media.kind) ? el('button', { class: 'btn small ghost', onclick: replayMedia }, '↺ Fragment opnieuw') : null;
    if (q.media && q.media.hide) { document.querySelectorAll('#screen .cover').forEach(c => c.remove()); if (S.media && S.media.yt) S.media.yt.uncover(); }
    preloadNext();
    bar.replaceChildren(...[autoLbl, replay, el('span', { class: 'grow' }), primary('Volgende ▶', next)].filter(Boolean));
    if (extra) bar.before(extra);
    broadcast(); save();
    autoAdvance(q.fact ? 12 : 8, autoLbl);
  }

  function teamBar() {
    const T = teams(), ts = teamScores();
    const tot = ts.score[0] + ts.score[1];
    const pct = tot ? Math.max(4, Math.min(96, Math.round(ts.score[0] / tot * 100))) : 50;
    return el('div', { class: 'teambar' },
      el('div', { class: 'tblabels' },
        el('span', { class: 'tbl', style: 'background:' + T[0].color }, T[0].icon + ' ' + T[0].name, el('b', {}, ts.score[0])),
        el('span', { class: 'tbl', style: 'background:' + T[1].color }, el('b', {}, ts.score[1]), T[1].name + ' ' + T[1].icon)),
      el('div', { class: 'tbtrack' },
        el('div', { class: 'tbfill', style: 'width:' + pct + '%;background:' + T[0].color }),
        el('div', { class: 'tbfill', style: 'flex:1;background:' + T[1].color })),
      ts.avg ? el('div', { class: 'tbnote' }, 'gemiddeld per speler, de teams zijn niet even groot') : null);
  }

  function renderBoard() {
    const top = ranking().slice(0, 5);
    const autoLbl = el('span', { class: 'hint' });
    $screen.append(
      el('div', { class: 'board' },
        el('h2', {}, roundOf(S.qi) && roundOf(S.qi + 1) !== roundOf(S.qi) ? '🏆 Stand na ronde ' + roundOf(S.qi) : '🏆 Tussenstand'),
        teamBar(),
        top.map(([pid, p], i) => {
          const up = p.prevRank && p.prevRank > i + 1 ? el('span', { class: 'up' }, '▲' + (p.prevRank - (i + 1))) : null;
          return el('div', { class: 'row', style: 'animation-delay:' + (i * 0.12) + 's' },
            el('span', {}, (i + 1) + '. ' + p.name, up),
            el('span', {}, p.score + (p.last ? '  (+' + p.last + ')' : '')));
        }),
        !top.length ? el('div', { class: 'sub' }, 'Nog geen spelers verbonden.') : null
      ),
      el('div', { class: 'bar' }, autoLbl,
        el('button', { class: 'btn small ghost', onclick: newGame }, 'Nieuw spel'),
        el('span', { class: 'grow' }),
        primary(S.qi + 1 >= S.quiz.questions.length ? 'Uitslag ▶' : 'Volgende vraag ▶', next))
    );
    if (S.restored) { S.restored = false; autoLbl.textContent = 'Druk op OK om verder te gaan'; } else autoAdvance(8, autoLbl);
  }

  function renderEnd() {
    const r = ranking();
    const order = [1, 0, 2];
    const heights = ['24vh', '17vh', '12vh'];
    const cols = ['#e0a400', '#9aa7b0', '#b86b2e'];
    const T = teams(), ts = teamScores();
    const win = ts.score[0] === ts.score[1] ? -1 : ts.score[0] > ts.score[1] ? 0 : 1;
    const wimg = win >= 0 && T[win].winImage;
    if (wimg) {
      // winnaarsfoto groot in beeld; ontbreekt de foto, dan de VS-foto
      const img = el('img', { class: 'winphoto', alt: '' });
      img.addEventListener('error', () => { img.onerror = null; img.src = S.quiz.introImage || 'img/vs.webp'; }, { once: true });
      img.src = wimg;
      $screen.append(
        el('div', { class: 'winbox' }, img,
          el('div', { class: 'wover' },
            el('div', { class: 'wtitle' }, '🏆 ' + T[win].name + ' wint!'),
            el('div', { class: 'wscore' },
              el('span', { style: 'color:' + lighten(T[0].color) }, T[0].name + ' ' + ts.score[0]),
              ' – ',
              el('span', { style: 'color:' + lighten(T[1].color) }, ts.score[1] + ' ' + T[1].name)))),
        el('div', { class: 'bar' }, el('span', { class: 'grow' }), primary('Nieuw spel', newGame, ''))
      );
      fanfare(); return;
    }
    $screen.append(
      el('div', { class: 'winner', style: 'background-image:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url(' + (S.quiz.introImage || 'img/vs.webp') + ')' },
        el('div', { class: 'wtitle' }, win < 0 ? '🤝 Gelijkspel!' : '🏆 ' + T[win].name + ' wint!'),
        el('div', { class: 'wscore' },
          el('span', { style: 'color:' + lighten(T[0].color) }, T[0].name + ' ' + ts.score[0]),
          ' – ',
          el('span', { style: 'color:' + lighten(T[1].color) }, ts.score[1] + ' ' + T[1].name)),
        ts.avg ? el('div', { class: 'tbnote' }, 'gemiddeld per speler') : null),
      el('div', { class: 'podium small' }, order.filter(i => r[i]).map(i =>
        el('div', { class: 'pod' },
          el('div', { class: 'name' }, r[i][1].name),
          el('div', { class: 'blk', style: `height:${heights[i]};background:${cols[i]};animation-delay:${(2 - i) * 0.6}s` }, (i + 1), el('small', {}, r[i][1].score + ' pt'))))),
      el('div', { class: 'sub', style: 'text-align:center' }, r.slice(3).map(([, p], i) => (i + 4) + '. ' + p.name + ' (' + p.score + ')').join('   ·   ')),
      el('div', { class: 'bar' }, el('span', { class: 'grow' }), primary('Nieuw spel', newGame, ''))
    );
    fanfare();
  }

  function lighten(hex) { return hex === '#d62839' ? '#ff8a96' : hex === '#1f6fd1' ? '#8cc0ff' : '#fff'; }

  function afterReveal() {
    if (S.qi + 1 >= S.quiz.questions.length) { S.phase = 'end'; render(); broadcast(); save(); return; }
    S.phase = 'scoreboard'; render(); broadcast(); save();
  }

  function showReplay(k) {
    stopMedia(); clearTimers();
    const list = roundInfo(roundOf(S.qi)).reveal || [];
    if (k >= list.length) { afterReveal(); return; }
    S.phase = 'replay'; S.replayIdx = k;
    const item = list[k];
    const st = { done: false }, holder = el('div', { class: 'vidholder' });
    let v;
    if (useAnim(item)) v = animVideo(item, holder, st);
    else { v = document.createElement('video'); v.playsInline = true; v.preload = 'auto'; v.src = item.video; holder.append(v); }
    st.elm = v; S.media = st;
    v.addEventListener('ended', () => { if (S.phase === 'replay' && S.replayIdx === k) S.roundTimer = setTimeout(() => { if (S.phase === 'replay' && S.replayIdx === k) showReplay(k + 1); }, 1500); });
    v.addEventListener('error', () => { toast('Kon reclame niet laden: ' + item.video); });
    v.play().catch(() => toast('Druk op OK om de reclame te starten'));
    const cap = el('div', { class: 'replaycap' }, el('small', {}, 'Het antwoord (' + (k + 1) + ' van ' + list.length + ')'), item.title || '');
    $screen.replaceChildren(
      el('div', { class: 'roundbox' }, holder, cap),
      el('div', { class: 'bar' }, el('span', { class: 'hint' }, 'De hele reclames'), el('span', { class: 'grow' }),
        primary(k + 1 < list.length ? 'Volgende reclame ▶' : 'Verder ▶', next)));
    broadcast(); save();
  }

  function next() {
    if (S.paused) { resume(); return; }
    if (S.phase === 'intro') { if (S.introAudio) S.introAudio.pause(); clearTimeout(S.introTimer); clearInterval(S.introTick); S.introEndAt = 0; if (!S.quiz.questions.length) return; S.players.forEach(p => { p.score = 0; p.last = 0; }); startQuestion(0); return; }
    if (S.phase === 'round') { startQuestion(S.roundQi, true); return; }
    clearTimers();
    if (S.phase === 'lobby') { clearTimeout(S.goIntro); S.goIntro = 0; S.phase = 'intro'; render(); save(); broadcast(); return; }
    if (S.phase === 'question') { if (!S.open) openAnswers(); else endQuestion(); return; }
    if (S.phase === 'reveal') {
      stopMedia();
      // laatste vraag van een ronde met onthulling (bijv. de hele reclames)? Die eerst afspelen
      const r = roundOf(S.qi);
      if (r && roundOf(S.qi + 1) !== r && roundInfo(r).reveal && roundInfo(r).reveal.length) { showReplay(0); return; }
      afterReveal(); return;
    }
    if (S.phase === 'replay') { showReplay(S.replayIdx + 1); return; }
    if (S.phase === 'scoreboard') {
      if (S.qi + 1 >= S.quiz.questions.length) { S.phase = 'end'; render(); broadcast(); save(); return; }
      startQuestion(S.qi + 1); return;
    }
  }

  // ---------- quizmaster (pauze, terug, opnieuw) ----------
  function curIdx() { return S.phase === 'round' ? S.roundQi : ['question', 'reveal', 'replay', 'scoreboard', 'end'].includes(S.phase) ? S.qi : -1; }
  function sendMaster(c) {
    if (!c || !c.open || !S.quiz) return;
    const i = curIdx(), q = S.quiz.questions[i], T = teams(), ts = teamScores();
    const opts = q ? KQ.options(q) : [];
    const correct = q ? (q.type === 'truefalse' ? (q.correct === 1 ? 1 : 0) : Number(q.correct) || 0) : -1;
    const online = [...S.players.values()].filter(p => p.online && (p.team === 0 || p.team === 1));
    try { c.send({ t: 'mstate', phase: S.phase, paused: S.paused, cur: i, total: S.quiz.questions.length, round: q ? roundOf(i) : 0,
      text: q ? q.text : '', answer: q ? opts[correct] : '', open: S.open, answered: S.answers.size, online: online.map(p => p.name),
      teams: T.map((x, k) => ({ name: x.name, color: x.color, score: ts.score[k] })),
      hasMedia: !!(q && q.media && ['youtube', 'audio', 'video'].includes(q.media.kind)) }); } catch (e) {}
  }
  function pause() {
    if (S.paused || ['lobby', 'end'].includes(S.phase)) return;
    S.paused = true; S.pausedAt = Date.now();
    clearInterval(S.timer); clearInterval(S.autoTimer); clearTimeout(S.openDelay); clearTimeout(S.roundTimer);
    clearTimeout(S.introTimer); clearInterval(S.introTick);
    S.wasPlaying = [...document.querySelectorAll('video, audio'), S.introAudio].filter(m => m && !m.paused);
    S.wasPlaying.forEach(m => m.pause());
    try { if (S.media && S.media.yt && S.media.yt.yt) S.media.yt.yt.pauseVideo(); } catch (e) {}
    document.body.append(el('div', { class: 'pauseov', id: 'pauseov' }, el('div', {}, '⏸'), el('b', {}, 'Pauze')));
    broadcast();
  }
  function resume() {
    if (!S.paused) return;
    const dt = Date.now() - S.pausedAt;
    S.paused = false;
    const ov = document.getElementById('pauseov'); if (ov) ov.remove();
    (S.wasPlaying || []).forEach(m => m.play().catch(() => {})); S.wasPlaying = [];
    try { if (S.media && S.media.yt && S.media.yt.yt && S.media.yt.started) S.media.yt.yt.playVideo(); } catch (e) {}
    if (S.phase === 'question') {
      if (S.open) { S.openAt += dt; S.timer = setInterval(S.qTick, 250); }
      else {
        const q = S.quiz.questions[S.qi];
        const playable = q.media && ['youtube', 'audio', 'video'].includes(q.media.kind);
        S.openDelay = setTimeout(openAnswers, !playable || (S.media && S.media.done) ? 2000 : 60000);
      }
    } else if ((S.phase === 'reveal' || S.phase === 'scoreboard') && S.autoTick) S.autoTimer = setInterval(S.autoTick, 1000);
    else if (S.phase === 'intro' && S.introEndAt && S.introStartCount) S.introStartCount(Math.max(1000, S.introEndAt - S.pausedAt));
    else if (S.phase === 'round') {
      const i = S.roundQi;
      if (S.roundFinished) S.roundTimer = setTimeout(() => { if (S.phase === 'round' && S.roundQi === i) startQuestion(i, true); }, 2000);
      else S.roundTimer = setTimeout(() => S.roundFinish && S.roundFinish(), 12000);
    } else if (S.phase === 'replay') {
      const k = S.replayIdx, v = S.media && S.media.elm;
      if (v && v.ended) S.roundTimer = setTimeout(() => { if (S.phase === 'replay' && S.replayIdx === k) showReplay(k + 1); }, 1500);
    }
    broadcast();
  }
  // punten van vraag i en later weer intrekken, en vraag i opnieuw spelen
  function goTo(i) {
    if (!S.quiz.questions[i]) return;
    if (S.paused) { S.paused = false; const ov = document.getElementById('pauseov'); if (ov) ov.remove(); S.wasPlaying = []; }
    if (S.introAudio) S.introAudio.pause(); clearTimeout(S.introTimer); clearInterval(S.introTick); S.introEndAt = 0;
    for (const k of Object.keys(S.hist)) if (Number(k) >= i) {
      for (const [pid, pts] of S.hist[k]) { const p = S.players.get(pid); if (p) p.score = Math.max(0, p.score - pts); }
      delete S.hist[k];
    }
    S.players.forEach(p => { p.last = 0; });
    startQuestion(i, true);
  }
  function masterCmd(c) {
    const i = curIdx();
    if (c === 'pause') { S.paused ? resume() : pause(); }
    else if (c === 'next') { if (S.paused) resume(); next(); }
    else if (c === 'restart') { if (i >= 0) goTo(i); }
    else if (c === 'back') { if (i >= 0) goTo(Math.max(0, i - 1)); }
    else if (c === 'replay') { if (S.paused) resume(); replayMedia(); }
    else if (c === 'newgame') newGame();
    broadcast();
  }

  // ---------- geluid ----------
  let actx;
  function tone(freq, t0, dur, vol) {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'triangle'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, actx.currentTime + t0);
    g.gain.linearRampToValueAtTime(vol || .25, actx.currentTime + t0 + .02);
    g.gain.exponentialRampToValueAtTime(.001, actx.currentTime + t0 + dur);
    o.connect(g).connect(actx.destination); o.start(actx.currentTime + t0); o.stop(actx.currentTime + t0 + dur + .05);
  }
  function bell() { try { [0, .35].forEach(t => { tone(1568, t, 1.2, .35); tone(2349, t, 1, .15); }); } catch (e) {} }
  function chime() { try { [1319, 1568, 2093].forEach((f, i) => tone(f, i * .12, .6)); } catch (e) {} }
  function fanfare() { try { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * .16, .5, .3)); } catch (e) {} }
  function fullscreen() { if (KQ.inApp) return; const d = document.documentElement; (d.requestFullscreen || d.webkitRequestFullscreen || (() => {})).call(d); }

  document.addEventListener('keydown', e => {
    if (S.introSwallow) return; // deze druk op OK startte alleen de intromuziek
    if (['Enter', ' ', 'MediaPlayPause', 'MediaFastForward'].includes(e.key) || e.keyCode === 179 || e.keyCode === 228) {
      const f = document.activeElement;
      if (f && f.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return; // knop handelt het zelf af
      e.preventDefault(); if (S.phase === 'lobby') return; next();
    }
    if (e.key === 'ArrowDown' && S.autoTimer) { clearInterval(S.autoTimer); S.autoTimer = null; toast('Automatisch doorgaan gepauzeerd'); }
  });

  // ---------- start ----------
  (async function init() {
    try { S.quiz = await KQ.loadQuiz(); } catch (e) { $screen.replaceChildren(el('div', { class: 'board' }, el('h2', {}, 'Kon quiz.json niet laden'))); return; }
    const restored = restore();
    if (restored && S.phase === 'scoreboard') S.restored = true;
    if (S.restored) toast('Vorig spel hersteld. Spelers worden automatisch opnieuw verbonden.', 7000);
    render();
    startPeer();
    // telefoons en quizmaster verbinden via een openbare MQTT-server (werkt ook op 4G/5G en andere wifi)
    S.relayUp = new Set();
    try {
      S.relay = KQ.relayHost(S.code, conn => {
        conn.on('data', d => handle(conn, d));
        conn.on('close', () => dropConn(conn));
      }, (bi, ok) => { const was = S.relayUp.size; ok ? S.relayUp.add(bi) : S.relayUp.delete(bi); if (!!was !== !!S.relayUp.size && S.phase === 'lobby') render(); });
    } catch (e) { console.error(e); }
    preloadNext(); preloadAnims();
    KQ.keepAwake();
    // volledig scherm: browsers staan dit alleen toe na een druk op een knop, dus bij de eerste toets/klik
    KQ.fullscreen();
    ['keydown', 'pointerdown'].forEach(ev => document.addEventListener(ev, () => KQ.fullscreen(), true));
    setInterval(broadcast, 2000); // telefoons die een bericht misten lopen zo weer gelijk
    KQ.watchVersion(() => ['lobby', 'end'].includes(S.phase));
  })();
})();
