// FRIENDSLOP host (the TV). Owns all game state; phones are controllers.

const Host = (() => {
  // ----- tuning -----
  const MIN_PLAYERS = 3;
  const MAX_PLAYERS = 8;
  const ANSWER_SECONDS = 90;
  const FINAL_ANSWER_SECONDS = 75;
  const VOTE_SECONDS = 25;
  const FVOTE_SECONDS = 45;
  const INTRO_MS = 5200;
  const REVEAL_MS = 8000;
  const SCORES_MS = 9000;
  const FREVEAL_MS = 12000;
  const ROUNDS = [
    { n: 1, title: "SLOP CLASH", mult: 1, sub: "Two players answered the same prompt. Everyone else votes for the better slop." },
    { n: 2, title: "SLOP CLASH II", mult: 2, sub: "Same deal, DOUBLE points. Betray your friends accordingly." },
    { n: 3, title: "THE FINAL SLOP", mult: 3, sub: "ONE prompt. EVERYONE answers. You get TWO votes. Triple points." },
  ];

  // ----- state -----
  let peer = null;
  let code = null;
  let phase = "BOOT"; // BOOT LOBBY INTRO ANSWER VOTE REVEAL SCORES FANSWER FVOTE FREVEAL WINNER
  let players = []; // {id, key, name, avatar, score, lastRoundGain, connected, conn}
  let nextPlayerNum = 1;
  let round = 0; // index into ROUNDS
  let deck = [];
  let finalDeck = [];
  let clashes = []; // {cid, prompt, entries:[{pid,text}], votes:{voterId:0|1}}
  let clashIdx = 0;
  let lastReveal = null; // computed reveal data for re-renders
  let fPrompt = null;
  let fAnswers = []; // {aid, pid, text}
  let fVotes = {}; // voterId -> [aid, aid]
  let fResults = null;
  let phaseTimer = null;
  let phaseEndsAt = 0;
  let idRetries = 0;
  const HB_INTERVAL_MS = 4000;
  const HB_TIMEOUT_MS = 13000;

  // ================= boot / networking =================

  function start() {
    SFX.init();
    startTicker((left) => { if (left <= 5 && left > 0) SFX.tick(); });
    document.body.classList.add("tv");
    setApp(`<div class="screen"><div class="logo">FRIEND<span class="drip">SLOP</span></div>
      <div class="status-note">Opening the slop kitchen…</div></div>`);
    createPeer();
    // WebRTC can take 30s+ to notice a phone that died abruptly; heartbeat
    // instead so the game doesn't stall waiting on ghosts.
    setInterval(() => {
      const now = Date.now();
      players.forEach((p) => {
        if (!p.connected) return;
        sendRaw(p.conn, { t: "hb" });
        if (now - p.lastSeen > HB_TIMEOUT_MS) markGone(p);
      });
    }, HB_INTERVAL_MS);
  }

  function createPeer() {
    code = makeRoomCode();
    peer = makePeer(APP_PREFIX + code);
    peer.on("open", () => { phase = "LOBBY"; renderTV(); });
    peer.on("connection", (conn) => wireConn(conn));
    peer.on("disconnected", () => { try { peer.reconnect(); } catch (e) {} });
    peer.on("error", (err) => {
      if (err.type === "unavailable-id" && idRetries < 6) {
        idRetries++;
        try { peer.destroy(); } catch (e) {}
        createPeer();
      } else if ((err.type === "network" || err.type === "server-error") && phase === "BOOT") {
        setApp(`<div class="screen"><div class="logo">FRIEND<span class="drip">SLOP</span></div>
          <div class="err">Can't reach the matchmaking server. Check the TV's internet, then refresh.</div></div>`);
      }
      // 'peer-unavailable' etc. from dead player conns: ignore
    });
  }

  function wireConn(conn) {
    conn.on("data", (raw) => {
      let m = raw;
      if (typeof raw === "string") { try { m = JSON.parse(raw); } catch (e) { return; } }
      if (!m || typeof m.t !== "string") return;
      try { onMsg(conn, m); } catch (e) { console.error("onMsg", e); }
    });
    conn.on("close", () => onConnGone(conn));
    conn.on("error", () => onConnGone(conn));
  }

  function sendRaw(conn, obj) {
    try { if (conn && conn.open) conn.send(obj); } catch (e) {}
  }
  function sendView(p) {
    if (p.connected) sendRaw(p.conn, { t: "view", v: viewFor(p) });
  }
  function syncAll() {
    players.forEach(sendView);
  }

  function onConnGone(conn) {
    const p = players.find((x) => x.conn === conn);
    if (p) markGone(p);
  }

  function markGone(p) {
    if (!p.connected) return;
    p.connected = false;
    try { p.conn.close(); } catch (e) {}
    if (phase === "LOBBY") {
      players = players.filter((x) => x !== p);
    }
    renderTV();
    syncAll();
    checkEarlyAdvance();
  }

  // ================= message handling =================

  function onMsg(conn, m) {
    if (m.t === "hello") return onHello(conn, m);
    const p = players.find((x) => x.conn === conn);
    if (!p) return;
    p.lastSeen = Date.now();
    if (!p.connected) {
      // presumed dead but still talking: welcome back
      p.connected = true;
      renderTV(); sendView(p);
    }
    switch (m.t) {
      case "start": return onStart(p);
      case "answer": return onAnswer(p, m);
      case "vote": return onVote(p, m);
      case "fvote": return onFinalVote(p, m);
      case "again": return onAgain(p);
    }
  }

  function onHello(conn, m) {
    const name = String(m.name || "").trim().slice(0, 14);
    const avatar = AVATARS.includes(m.avatar) ? m.avatar : pickOne(AVATARS);
    if (!name) return sendRaw(conn, { t: "reject", reason: "Pick a name first." });

    // Reconnect: match by secret key, else by name if that seat is empty.
    let p = players.find((x) => m.key && x.key === m.key);
    if (!p) p = players.find((x) => !x.connected && x.name.toLowerCase() === name.toLowerCase());

    if (p) {
      try { if (p.conn && p.conn !== conn) p.conn.close(); } catch (e) {}
      p.conn = conn; p.connected = true; p.lastSeen = Date.now();
      sendRaw(conn, { t: "welcome", id: p.id, name: p.name, avatar: p.avatar, key: p.key, code });
      SFX.pop();
      renderTV(); syncAll();
      return;
    }
    if (phase !== "LOBBY") return sendRaw(conn, { t: "reject", reason: "Game already in progress. Catch the next one!" });
    if (players.length >= MAX_PLAYERS) return sendRaw(conn, { t: "reject", reason: "Room's full (8 max). Someone has to watch." });
    if (players.some((x) => x.name.toLowerCase() === name.toLowerCase()))
      return sendRaw(conn, { t: "reject", reason: "Name's taken. Be more original." });

    p = {
      id: "p" + nextPlayerNum++,
      key: randomKey(),
      name, avatar,
      score: 0, lastRoundGain: 0,
      connected: true, conn, lastSeen: Date.now(),
    };
    players.push(p);
    sendRaw(conn, { t: "welcome", id: p.id, name: p.name, avatar: p.avatar, key: p.key, code });
    SFX.pop();
    renderTV(); syncAll();
  }

  function vip() {
    return players.find((p) => p.connected) || players[0] || null;
  }

  function onStart(p) {
    if (phase !== "LOBBY" || p !== vip()) return;
    if (players.filter((x) => x.connected).length < MIN_PLAYERS) return;
    startGame();
  }

  function onAgain(p) {
    if (phase !== "WINNER" || p !== vip()) return;
    players = players.filter((x) => x.connected);
    players.forEach((x) => { x.score = 0; x.lastRoundGain = 0; });
    phase = "LOBBY";
    renderTV(); syncAll();
  }

  // ================= game flow =================

  function setPhaseTimer(ms, fn) {
    clearTimeout(phaseTimer);
    phaseEndsAt = Date.now() + ms;
    phaseTimer = setTimeout(fn, ms);
  }
  function secondsLeft() {
    return Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000));
  }

  function startGame() {
    if (deck.length < MAX_PLAYERS * 2) deck = shuffle(PROMPTS);
    if (finalDeck.length < 1) finalDeck = shuffle(FINAL_PROMPTS);
    players.forEach((p) => { p.score = 0; p.lastRoundGain = 0; });
    round = 0;
    startRound();
  }

  function startRound() {
    players.forEach((p) => { p.lastRoundGain = 0; });
    phase = "INTRO";
    renderTV(); syncAll();
    SFX.reveal();
    setPhaseTimer(INTRO_MS, () => (ROUNDS[round].mult === 3 ? beginFinalAnswer() : beginAnswering()));
  }

  function beginAnswering() {
    const active = shuffle(players.filter((p) => p.connected));
    const n = active.length;
    clashes = [];
    for (let i = 0; i < n; i++) {
      if (deck.length === 0) deck = shuffle(PROMPTS);
      clashes.push({
        cid: `r${round}c${i}`,
        prompt: deck.pop(),
        entries: [
          { pid: active[i].id, text: null },
          { pid: active[(i + 1) % n].id, text: null },
        ],
        votes: {},
      });
    }
    clashIdx = 0;
    phase = "ANSWER";
    renderTV(); syncAll();
    setPhaseTimer(ANSWER_SECONDS * 1000, endAnswering);
  }

  function promptsLeftFor(p) {
    return clashes
      .filter((c) => c.entries.some((e) => e.pid === p.id && e.text === null))
      .map((c) => ({ cid: c.cid, prompt: c.prompt }));
  }

  function onAnswer(p, m) {
    const text = String(m.text || "").trim().slice(0, 150);
    if (!text) return;
    if (phase === "ANSWER") {
      const c = clashes.find((x) => x.cid === m.cid);
      if (!c) return;
      const entry = c.entries.find((e) => e.pid === p.id && e.text === null);
      if (!entry) return;
      entry.text = text;
      renderTV();
      sendView(p);
      checkEarlyAdvance();
    } else if (phase === "FANSWER") {
      const a = fAnswers.find((x) => x.pid === p.id && x.text === null);
      if (!a) return;
      a.text = text;
      renderTV();
      sendView(p);
      checkEarlyAdvance();
    }
  }

  function endAnswering() {
    if (phase !== "ANSWER") return;
    clearTimeout(phaseTimer);
    clashes.forEach((c) => c.entries.forEach((e) => { if (e.text === null) e.text = pickOne(SLOP_EXCUSES); }));
    beginClash(0);
  }

  function beginClash(i) {
    clashIdx = i;
    phase = "VOTE";
    lastReveal = null;
    const c = clashes[clashIdx];
    c.votes = {};
    renderTV(); syncAll();
    SFX.pop();
    if (eligibleVoters(c).length === 0) {
      setPhaseTimer(3000, revealClash); // nobody left to vote; show and move on
    } else {
      setPhaseTimer(VOTE_SECONDS * 1000, revealClash);
    }
  }

  function eligibleVoters(c) {
    const authorIds = c.entries.map((e) => e.pid);
    return players.filter((p) => p.connected && !authorIds.includes(p.id));
  }

  function onVote(p, m) {
    if (phase !== "VOTE") return;
    const c = clashes[clashIdx];
    if (!c || m.cid !== c.cid) return;
    if (c.entries.some((e) => e.pid === p.id)) return; // no voting for yourself
    if (c.votes[p.id] !== undefined) return;
    const pick = m.pick === 1 ? 1 : 0;
    c.votes[p.id] = pick;
    SFX.tick();
    renderTV();
    sendView(p);
    checkEarlyAdvance();
  }

  function revealClash() {
    clearTimeout(phaseTimer);
    if (phase !== "VOTE") return;
    phase = "REVEAL";
    const c = clashes[clashIdx];
    const mult = ROUNDS[round].mult;
    const counts = [0, 0];
    Object.values(c.votes).forEach((v) => counts[v]++);
    const total = counts[0] + counts[1];
    const results = c.entries.map((e, i) => {
      const p = players.find((x) => x.id === e.pid);
      let pts = counts[i] * 100 * mult;
      let winner = false, sloplock = false;
      if (total > 0 && counts[i] > counts[1 - i]) {
        winner = true;
        pts += 250 * mult;
        if (counts[1 - i] === 0 && total >= 2) { sloplock = true; pts += 250 * mult; }
      }
      if (p) { p.score += pts; p.lastRoundGain += pts; }
      return { ...e, player: p, count: counts[i], pts, winner, sloplock };
    });
    lastReveal = { clash: c, results, total, tie: total > 0 && counts[0] === counts[1] };
    renderTV(); syncAll();
    if (results.some((r) => r.sloplock)) SFX.sloplock(); else SFX.reveal();
    setPhaseTimer(REVEAL_MS, () => {
      if (clashIdx + 1 < clashes.length) beginClash(clashIdx + 1);
      else showScores();
    });
  }

  function showScores() {
    phase = "SCORES";
    renderTV(); syncAll();
    setPhaseTimer(SCORES_MS, () => { round++; startRound(); });
  }

  // ----- final round -----

  function beginFinalAnswer() {
    if (finalDeck.length === 0) finalDeck = shuffle(FINAL_PROMPTS);
    fPrompt = finalDeck.pop();
    fAnswers = players.filter((p) => p.connected).map((p, i) => ({ aid: "a" + i, pid: p.id, text: null }));
    fVotes = {};
    fResults = null;
    phase = "FANSWER";
    renderTV(); syncAll();
    setPhaseTimer(FINAL_ANSWER_SECONDS * 1000, endFinalAnswer);
  }

  function endFinalAnswer() {
    if (phase !== "FANSWER") return;
    clearTimeout(phaseTimer);
    fAnswers.forEach((a) => { if (a.text === null) a.text = pickOne(SLOP_EXCUSES); });
    fAnswers = shuffle(fAnswers);
    phase = "FVOTE";
    renderTV(); syncAll();
    SFX.pop();
    setPhaseTimer(FVOTE_SECONDS * 1000, revealFinal);
  }

  function onFinalVote(p, m) {
    if (phase !== "FVOTE") return;
    const a = fAnswers.find((x) => x.aid === m.aid);
    if (!a || a.pid === p.id) return;
    const mine = fVotes[p.id] || (fVotes[p.id] = []);
    if (mine.length >= 2 || mine.includes(m.aid)) return;
    mine.push(m.aid);
    SFX.tick();
    renderTV();
    sendView(p);
    checkEarlyAdvance();
  }

  function revealFinal() {
    clearTimeout(phaseTimer);
    if (phase !== "FVOTE") return;
    phase = "FREVEAL";
    const mult = ROUNDS[round].mult;
    const counts = {};
    Object.values(fVotes).flat().forEach((aid) => { counts[aid] = (counts[aid] || 0) + 1; });
    fResults = fAnswers
      .map((a) => {
        const p = players.find((x) => x.id === a.pid);
        const c = counts[a.aid] || 0;
        const pts = c * 100 * mult;
        if (p) { p.score += pts; p.lastRoundGain += pts; }
        return { ...a, player: p, count: c, pts };
      })
      .sort((x, y) => y.count - x.count);
    renderTV(); syncAll();
    SFX.reveal();
    setPhaseTimer(FREVEAL_MS, showWinner);
  }

  function showWinner() {
    phase = "WINNER";
    renderTV(); syncAll();
    SFX.fanfare();
    Confetti.burst(240);
    const enc = setInterval(() => {
      if (phase === "WINNER") Confetti.burst(90); else clearInterval(enc);
    }, 2500);
  }

  // ----- early phase advancement -----

  function checkEarlyAdvance() {
    if (phase === "ANSWER") {
      const waiting = clashes.some((c) =>
        c.entries.some((e) => {
          const p = players.find((x) => x.id === e.pid);
          return e.text === null && p && p.connected;
        })
      );
      if (!waiting) endAnswering();
    } else if (phase === "VOTE") {
      const c = clashes[clashIdx];
      const elig = eligibleVoters(c);
      if (elig.length > 0 && elig.every((p) => c.votes[p.id] !== undefined)) revealClash();
    } else if (phase === "FANSWER") {
      const waiting = fAnswers.some((a) => {
        const p = players.find((x) => x.id === a.pid);
        return a.text === null && p && p.connected;
      });
      if (!waiting) endFinalAnswer();
    } else if (phase === "FVOTE") {
      const elig = players.filter((p) => p.connected);
      if (elig.length > 0 && elig.every((p) => (fVotes[p.id] || []).length >= 2)) revealFinal();
    }
  }

  // ================= per-player phone views =================

  function viewFor(p) {
    const base = { code, name: p.name, avatar: p.avatar, score: p.score };
    switch (phase) {
      case "LOBBY": {
        const isVip = p === vip();
        return { ...base, screen: "lobby", isVip,
          canStart: players.filter((x) => x.connected).length >= MIN_PLAYERS,
          players: players.map((x) => ({ name: x.name, avatar: x.avatar })) };
      }
      case "INTRO":
        return { ...base, screen: "wait", big: "🫧", msg: `Round ${ROUNDS[round].n}: ${ROUNDS[round].title}` };
      case "ANSWER": {
        const left = promptsLeftFor(p);
        if (left.length === 0) return { ...base, screen: "wait", big: "🍳", msg: "Slop submitted. Waiting on the slowpokes…" };
        return { ...base, screen: "answer", prompts: left, seconds: secondsLeft() };
      }
      case "VOTE": {
        const c = clashes[clashIdx];
        if (c.entries.some((e) => e.pid === p.id))
          return { ...base, screen: "wait", big: "😬", msg: "That's YOUR slop up there. Look natural." };
        if (c.votes[p.id] !== undefined)
          return { ...base, screen: "wait", big: "🗳️", msg: "Vote's in. Democracy is beautiful." };
        return { ...base, screen: "vote", cid: c.cid, prompt: c.prompt,
          options: c.entries.map((e) => e.text), seconds: secondsLeft() };
      }
      case "REVEAL":
        return { ...base, screen: "wait", big: "👀", msg: "Results on the TV!" };
      case "SCORES": {
        const rank = [...players].sort((a, b) => b.score - a.score).indexOf(p) + 1;
        return { ...base, screen: "wait", big: rank === 1 ? "👑" : "📊",
          msg: `You're in ${ordinal(rank)} place with ${p.score} points.` };
      }
      case "FANSWER": {
        const a = fAnswers.find((x) => x.pid === p.id);
        if (!a) return { ...base, screen: "wait", big: "🍿", msg: "You're a spectator for the final. Enjoy the show." };
        if (a.text !== null) return { ...base, screen: "wait", big: "🍳", msg: "Final slop submitted. No taksies backsies." };
        return { ...base, screen: "answer", prompts: [{ cid: "final", prompt: fPrompt }],
          seconds: secondsLeft(), final: true };
      }
      case "FVOTE": {
        const mine = fVotes[p.id] || [];
        const opts = fAnswers.filter((a) => a.pid !== p.id);
        if (mine.length >= 2 || opts.length === 0)
          return { ...base, screen: "wait", big: "🗳️", msg: "Votes cast. May the best slop win." };
        return { ...base, screen: "fvote", prompt: fPrompt, votesLeft: 2 - mine.length,
          picked: mine, options: opts.map((a) => ({ aid: a.aid, text: a.text })), seconds: secondsLeft() };
      }
      case "FREVEAL":
        return { ...base, screen: "wait", big: "🥁", msg: "Final results on the TV!" };
      case "WINNER": {
        const sorted = [...players].sort((a, b) => b.score - a.score);
        const rank = sorted.indexOf(p) + 1;
        return { ...base, screen: "winner", isVip: p === vip(), rank,
          champ: sorted[0] ? { name: sorted[0].name, avatar: sorted[0].avatar } : null };
      }
    }
    return { ...base, screen: "wait", big: "🫠", msg: "…" };
  }

  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  // ================= TV rendering =================

  function renderTV() {
    switch (phase) {
      case "LOBBY": return renderLobby();
      case "INTRO": return renderIntro();
      case "ANSWER": return renderAnswerWait(false);
      case "FANSWER": return renderAnswerWait(true);
      case "VOTE": return renderClash(false);
      case "REVEAL": return renderClash(true);
      case "SCORES": return renderScores(`SCORES AFTER ROUND ${ROUNDS[round].n}`);
      case "FVOTE": return renderFinalVote(false);
      case "FREVEAL": return renderFinalVote(true);
      case "WINNER": return renderWinner();
    }
  }

  function chipHtml(p, extra = "") {
    return `<div class="chip ${p.connected ? "" : "gone"} ${extra}">
      <span class="em">${p.avatar}</span><span>${esc(p.name)}</span>
      ${p === vip() && phase === "LOBBY" ? '<span class="tag">VIP</span>' : ""}
      ${extra.includes("done") ? '<span class="check">✔</span>' : ""}
    </div>`;
  }

  function joinUrl() {
    return location.origin + location.pathname;
  }

  function renderLobby() {
    setApp(`<div class="screen">
      <div class="logo">FRIEND<span class="drip">SLOP</span></div>
      <div class="tagline">a party game for your worst friends</div>
      <div class="join-row">
        <div class="join-info">
          <div class="field-label">go to</div>
          <div class="join-url">${esc(joinUrl())}</div>
          <div class="field-label" style="margin-top:10px">room code</div>
          <div class="roomcode">${code}</div>
        </div>
        <div id="qr"></div>
      </div>
      <div class="player-grid">${players.map((p) => chipHtml(p)).join("") ||
        '<div class="status-note">Nobody yet. Phones out, cowards.</div>'}</div>
      <div class="status-note">${players.filter((p) => p.connected).length >= MIN_PLAYERS
        ? `👑 ${esc(vip()?.name || "the VIP")} can hit START on their phone!`
        : `Need ${MIN_PLAYERS}–${MAX_PLAYERS} players to start.`}</div>
    </div>`);
    try {
      if (window.qrcode) {
        const qr = window.qrcode(0, "M");
        qr.addData(joinUrl() + "?room=" + code);
        qr.make();
        $("#qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
        $("#qr").firstElementChild.style.cssText = "width:150px;height:150px;display:block";
      } else {
        $("#qr").style.display = "none";
      }
    } catch (e) { $("#qr").style.display = "none"; }
  }

  function renderIntro() {
    const r = ROUNDS[round];
    setApp(`<div class="screen" style="justify-content:center; min-height:80dvh">
      <div class="round-sub headline" style="font-size:1.6rem">ROUND ${r.n}</div>
      <div class="round-banner">${r.title}</div>
      <div class="round-sub">${r.sub}</div>
      <div class="mult">POINTS ×${r.mult}</div>
    </div>`);
  }

  function renderAnswerWait(isFinal) {
    const done = (p) => {
      if (!isFinal) return promptsLeftFor(p).length === 0;
      const a = fAnswers.find((x) => x.pid === p.id);
      return !a || a.text !== null;
    };
    setApp(`<div class="screen">
      <div class="logo-sm">FRIEND<span style="color:var(--pink)">SLOP</span></div>
      ${isFinal ? `<div class="prompt-card">${esc(fPrompt)}</div>` : ""}
      <div class="round-banner" style="font-size:clamp(1.6rem,4vw,3rem)">
        ${isFinal ? "ANSWER THE FINAL PROMPT" : "ANSWER YOUR PROMPTS"}</div>
      <div class="round-sub">Eyes on your own phone. This is a test of character you will fail.</div>
      ${timerHtml(secondsLeft())}
      <div class="player-grid">
        ${players.map((p) => chipHtml(p, done(p) ? "done" : "")).join("")}
      </div>
    </div>`);
  }

  function renderClash(reveal) {
    const c = clashes[clashIdx];
    const r = ROUNDS[round];
    const elig = eligibleVoters(c);
    const votedAvatars = (idx) =>
      Object.entries(c.votes).filter(([, v]) => v === idx)
        .map(([pid]) => players.find((p) => p.id === pid))
        .filter(Boolean).map((p) => `<span class="em">${p.avatar}</span>`).join("");
    const card = (i) => {
      const res = lastReveal?.results[i];
      return `<div class="answer-card ${reveal && res?.winner ? "winner" : ""}">
        <div class="atext">${esc(c.entries[i].text ?? "…")}</div>
        ${reveal ? `
          <div class="votes">${votedAvatars(i)}</div>
          <div class="author">— ${res?.player ? esc(res.player.avatar + " " + res.player.name) : "???"}</div>
          <div class="pts">+${res?.pts ?? 0}</div>
          ${res?.sloplock ? '<div class="sloplock">SLOPLOCK!</div>' : ""}
        ` : ""}
      </div>`;
    };
    setApp(`<div class="screen">
      <div class="round-sub headline">ROUND ${r.n} · SLOP ${clashIdx + 1} OF ${clashes.length} · ×${r.mult}</div>
      <div class="prompt-card">${esc(c.prompt)}</div>
      <div class="clash-answers">${card(0)}<div class="vs">VS</div>${card(1)}</div>
      ${reveal
        ? (lastReveal?.total === 0
            ? '<div class="fade-note">Zero votes. Devastating for everyone involved.</div>'
            : lastReveal?.tie ? '<div class="fade-note">A tie. The mush is evenly split.</div>' : "")
        : `<div class="vote-progress">VOTE ON YOUR PHONES — ${Object.keys(c.votes).length}/${elig.length} in</div>
           ${timerHtml(secondsLeft())}`}
    </div>`);
  }

  function renderScores(title) {
    const sorted = [...players].sort((a, b) => b.score - a.score);
    const max = Math.max(1, sorted[0]?.score || 1);
    setApp(`<div class="screen">
      <div class="round-banner" style="font-size:clamp(1.8rem,4vw,3.2rem)">${title}</div>
      <div class="board">
        ${sorted.map((p, i) => `
          <div class="board-row ${i === 0 ? "first" : ""}" style="animation-delay:${(sorted.length - 1 - i) * 0.25}s">
            <span class="em">${p.avatar}</span><span class="nm">${esc(p.name)}</span>
            <div class="barwrap"><div class="bar" style="width:${Math.round((p.score / max) * 100)}%"></div></div>
            <span class="delta">${p.lastRoundGain > 0 ? "+" + p.lastRoundGain : ""}</span>
            <span class="sc">${p.score}</span>
          </div>`).join("")}
      </div>
    </div>`);
  }

  function renderFinalVote(reveal) {
    const totalNeeded = players.filter((p) => p.connected).length * 2;
    const votesIn = Object.values(fVotes).flat().length;
    setApp(`<div class="screen">
      <div class="round-sub headline">THE FINAL SLOP · ×${ROUNDS[round].mult}</div>
      <div class="prompt-card">${esc(fPrompt)}</div>
      <div class="clash-answers" style="flex-direction:column; align-items:center">
        ${(reveal ? fResults : fAnswers).map((a, i) => `
          <div class="answer-card ${reveal && i === 0 && a.count > 0 ? "winner" : ""}"
               style="min-height:0; ${reveal ? `animation-delay:${i * 0.2}s` : ""}">
            <div class="atext">${esc(a.text)}</div>
            ${reveal ? `<div class="author">— ${a.player ? esc(a.player.avatar + " " + a.player.name) : "???"}
              </div><div class="pts">${a.count} vote${a.count === 1 ? "" : "s"} · +${a.pts}</div>` : ""}
          </div>`).join("")}
      </div>
      ${reveal ? "" : `<div class="vote-progress">TWO VOTES EACH — ${votesIn}/${totalNeeded} in</div>${timerHtml(secondsLeft())}`}
    </div>`);
  }

  function renderWinner() {
    const sorted = [...players].sort((a, b) => b.score - a.score);
    const champ = sorted[0];
    setApp(`<div class="screen" style="justify-content:center">
      <div class="crown">👑</div>
      <div class="winner-name">${champ ? esc(champ.avatar + " " + champ.name) : "NOBODY"}</div>
      <div class="round-sub">is the Grand Slopchampion with ${champ?.score ?? 0} points</div>
      ${renderMiniBoard(sorted)}
      <div class="status-note">👑 ${esc(vip()?.name || "the VIP")} can hit PLAY AGAIN on their phone</div>
    </div>`);
  }

  function renderMiniBoard(sorted) {
    const max = Math.max(1, sorted[0]?.score || 1);
    return `<div class="board" style="max-width:640px">
      ${sorted.map((p, i) => `
        <div class="board-row ${i === 0 ? "first" : ""}">
          <span class="em">${p.avatar}</span><span class="nm">${esc(p.name)}</span>
          <div class="barwrap"><div class="bar" style="width:${Math.round((p.score / max) * 100)}%"></div></div>
          <span class="sc">${p.score}</span>
        </div>`).join("")}
    </div>`;
  }

  return { start };
})();
