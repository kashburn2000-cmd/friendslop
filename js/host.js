// SLOP QUEST host (the TV). Owns all game state; phones are controllers.

const Host = (() => {
  // ----- tuning -----
  const MIN_PLAYERS = 3;
  const MAX_PLAYERS = 8;
  const BOARD_LEN = 36; // tiles 0..35, a full serpentine grid
  const BOARD_COLS = 9;
  const BOARD_ROWS = Math.ceil(BOARD_LEN / BOARD_COLS);
  const TURN_CAP = 12; // turns per floor before the dungeon collapses
  const MAX_HEARTS = 3;
  const T = Object.assign({
    pickSeconds: 30,
    choiceSeconds: 15,
    stepMs: 1100,   // pause between resolution beats
    hopMs: 300,     // pawn hop animation
    introMs: 5500,
    floorEndMs: 9000,
  }, window.FRIENDSLOP_TIMING || {});

  // ----- state -----
  let peer = null;
  let code = null;
  let phase = "BOOT"; // BOOT LOBBY INTRO PICK RESOLVE FLOOR_END WINNER
  let players = []; // {id,key,name,avatar,conn,connected,lastSeen,gold,hearts,pos,hand,pick}
  let nextPlayerNum = 1;
  let floorNum = 0;
  let board = []; // [{type}]
  let turnInFloor = 0;
  let floorEnded = false;
  let finisher = null;
  let collapsed = false;
  let pendingChoice = null; // {pid, spec, endsAt, resolve}
  let resolveToken = 0;
  let lastBanner = "";
  let phaseTimer = null;
  let phaseEndsAt = 0;
  let idRetries = 0;
  const HB_INTERVAL_MS = 4000;
  const HB_TIMEOUT_MS = 13000;

  const mult = () => FLOORS[floorNum].mult;
  const d = (n) => 1 + Math.floor(Math.random() * n);
  const byId = (id) => players.find((x) => x.id === id);
  const connectedPlayers = () => players.filter((p) => p.connected);

  // ================= boot / networking =================

  function start() {
    SFX.init();
    startTicker((left) => { if (left <= 5 && left > 0 && phase === "PICK") SFX.tick(); });
    document.body.classList.add("tv");
    setApp(`<div class="screen"><div class="logo">SLOP<span class="drip">QUEST</span></div>
      <div class="status-note">Unlocking the dungeon…</div></div>`);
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
        setApp(`<div class="screen"><div class="logo">SLOP<span class="drip">QUEST</span></div>
          <div class="err">Can't reach the matchmaking server. Check the TV's internet, then refresh.</div></div>`);
      }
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
    if (pendingChoice && pendingChoice.pid === p.id) {
      // don't stall the show waiting on a dead phone
      pendingChoice.resolve(null);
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
      p.connected = true;
      renderTV(); sendView(p);
    }
    switch (m.t) {
      case "start": return onStart(p);
      case "pick": return onPick(p, m);
      case "choice": return onChoice(p, m);
      case "again": return onAgain(p);
    }
  }

  function onHello(conn, m) {
    const name = String(m.name || "").trim().slice(0, 14);
    const avatar = AVATARS.includes(m.avatar) ? m.avatar : pickOne(AVATARS);
    if (!name) return sendRaw(conn, { t: "reject", reason: "Pick a name first." });

    let p = players.find((x) => m.key && x.key === m.key);
    if (!p) p = players.find((x) => !x.connected && x.name.toLowerCase() === name.toLowerCase());

    if (p) {
      try { if (p.conn && p.conn !== conn) p.conn.close(); } catch (e) {}
      p.conn = conn; p.connected = true; p.lastSeen = Date.now();
      if (phase === "PICK" && !p.hand) dealHand(p);
      sendRaw(conn, { t: "welcome", id: p.id, name: p.name, avatar: p.avatar, key: p.key, code });
      SFX.pop();
      renderTV(); syncAll();
      return;
    }
    if (phase !== "LOBBY") return sendRaw(conn, { t: "reject", reason: "Game already in progress. Catch the next one!" });
    if (players.length >= MAX_PLAYERS) return sendRaw(conn, { t: "reject", reason: "Dungeon's full (8 max). Someone has to watch." });
    if (players.some((x) => x.name.toLowerCase() === name.toLowerCase()))
      return sendRaw(conn, { t: "reject", reason: "Name's taken. Be more original." });

    const taken = new Set(players.map((x) => x.avatar));
    const finalAvatar = !taken.has(avatar) ? avatar
      : (shuffle(AVATARS).find((a) => !taken.has(a)) || avatar);

    p = {
      id: "p" + nextPlayerNum++,
      key: randomKey(),
      name, avatar: finalAvatar,
      gold: 0, hearts: MAX_HEARTS, pos: 0,
      hand: null, pick: null,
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
    if (connectedPlayers().length < MIN_PLAYERS) return;
    startGame();
  }

  function onAgain(p) {
    if (phase !== "WINNER" || p !== vip()) return;
    players = players.filter((x) => x.connected);
    players.forEach((x) => { x.gold = 0; x.hearts = MAX_HEARTS; x.pos = 0; x.hand = null; x.pick = null; });
    phase = "LOBBY";
    renderTV(); syncAll();
  }

  function onPick(p, m) {
    if (phase !== "PICK" || !p.hand || p.pick) return;
    const idx = Number(m.idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= p.hand.length) return;
    const card = p.hand[idx];
    let target = null;
    if (card.target) {
      target = byId(String(m.target || ""));
      if (!target || target === p) return;
    }
    p.pick = { idx, targetId: target ? target.id : null };
    SFX.tick();
    updatePanel();
    sendView(p);
    checkEarlyAdvance();
  }

  function onChoice(p, m) {
    if (!pendingChoice || pendingChoice.pid !== p.id) return;
    const opt = pendingChoice.spec.options.find((o) => o.id === m.optionId);
    if (!opt) return;
    pendingChoice.resolve(opt.id);
  }

  function checkEarlyAdvance() {
    if (phase === "PICK") {
      const elig = connectedPlayers().filter((p) => p.hand);
      if (elig.length > 0 && elig.every((p) => p.pick)) lockPicks();
    }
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
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function startGame() {
    players.forEach((p) => { p.gold = 0; });
    floorNum = 0;
    startFloor();
  }

  function generateBoard() {
    board = [];
    for (let i = 0; i < BOARD_LEN; i++) {
      if (i === 0) { board.push({ type: "start" }); continue; }
      if (i === BOARD_LEN - 1) { board.push({ type: floorNum === FLOORS.length - 1 ? "throne" : "stairs" }); continue; }
      if (i <= 2) { board.push({ type: "empty" }); continue; } // gentle on-ramp
      const total = TILE_WEIGHTS.reduce((s, [, w]) => s + w, 0);
      let roll = Math.random() * total;
      let type = "empty";
      for (const [t, w] of TILE_WEIGHTS) { roll -= w; if (roll <= 0) { type = t; break; } }
      board.push({ type });
    }
  }

  function startFloor() {
    generateBoard();
    players.forEach((p) => { p.pos = 0; p.hearts = MAX_HEARTS; p.hand = null; p.pick = null; });
    turnInFloor = 0;
    floorEnded = false;
    finisher = null;
    collapsed = false;
    phase = "INTRO";
    renderTV(); syncAll();
    SFX.reveal();
    setPhaseTimer(T.introMs, startTurn);
  }

  function weightedCard(pool) {
    const total = pool.reduce((s, c) => s + c.w, 0);
    let roll = Math.random() * total;
    for (const c of pool) { roll -= c.w; if (roll <= 0) return c; }
    return pool[pool.length - 1];
  }

  function dealHand(p) {
    p.hand = [weightedCard(MOVE_CARDS), weightedCard(CARDS), weightedCard(CARDS)];
    p.pick = null;
  }

  function startTurn() {
    turnInFloor++;
    players.forEach((p) => { p.hand = null; p.pick = null; });
    connectedPlayers().forEach(dealHand);
    phase = "PICK";
    setPhaseTimer(T.pickSeconds * 1000, lockPicks); // arm before rendering so views see the fresh deadline
    renderTV(); syncAll();
  }

  function lockPicks() {
    if (phase !== "PICK") return;
    clearTimeout(phaseTimer);
    players.forEach((p) => {
      if (p.hand && !p.pick) p.pick = { idx: 0, targetId: null }; // slot 0 is always a move
    });
    phase = "RESOLVE";
    renderTV(); syncAll();
    runResolve();
  }

  async function runResolve() {
    const token = ++resolveToken;
    const order = shuffle(players.filter((p) => p.pick));
    for (const p of order) {
      if (token !== resolveToken || floorEnded) break;
      await doPlayerStep(p, token);
      if (token !== resolveToken) return;
    }
    if (token !== resolveToken) return;
    await sleep(T.stepMs / 2);
    if (token !== resolveToken) return;
    if (floorEnded || turnInFloor >= TURN_CAP) {
      if (!floorEnded) { collapsed = true; }
      endFloor();
    } else {
      startTurn();
    }
  }

  async function doPlayerStep(p, token) {
    const card = p.hand[p.pick.idx];
    banner(`${p.avatar} <b>${esc(p.name)}</b> plays ${card.emoji} <b>${card.name}</b>`);
    SFX.pop();
    await sleep(T.stepMs);
    if (token !== resolveToken) return;

    if (card.kind === "move") {
      await movePlayer(p, card.value, token, 0);
    } else if (card.kind === "swap") {
      const t = byId(p.pick.targetId);
      if (t && t !== p) {
        [p.pos, t.pos] = [t.pos, p.pos];
        banner(`🔁 ${p.avatar} <b>${esc(p.name)}</b> swaps bodies with ${t.avatar} <b>${esc(t.name)}</b>! Gross!`);
        SFX.reveal();
        placePawns();
      }
      await sleep(T.stepMs);
    } else if (card.kind === "yoink") {
      const t = byId(p.pick.targetId);
      if (t && t !== p) {
        const amt = Math.min(t.gold, 12 * mult());
        t.gold -= amt; p.gold += amt;
        banner(amt > 0
          ? `🫳 ${p.avatar} <b>${esc(p.name)}</b> yoinks <b>${amt} gold</b> from ${t.avatar} <b>${esc(t.name)}</b>!`
          : `🫳 ${p.avatar} <b>${esc(p.name)}</b> shakes ${t.avatar} <b>${esc(t.name)}</b> down… for nothing. Broke.`);
        SFX.coin();
        updatePanel();
      }
      await sleep(T.stepMs);
    } else if (card.kind === "shove") {
      const t = byId(p.pick.targetId);
      if (t && t !== p) {
        t.pos = Math.max(0, t.pos - 3);
        banner(`🥾 ${p.avatar} <b>${esc(p.name)}</b> shoves ${t.avatar} <b>${esc(t.name)}</b> back 3 tiles!`);
        SFX.hurt();
        placePawns();
      }
      await sleep(T.stepMs);
    }
  }

  async function movePlayer(p, n, token, depth) {
    for (let i = 0; i < n; i++) {
      p.pos = Math.min(p.pos + 1, BOARD_LEN - 1);
      placePawns();
      SFX.tick();
      await sleep(T.hopMs);
      if (token !== resolveToken) return;
      if (p.pos === BOARD_LEN - 1) break;
    }
    await tileEffect(p, token, depth);
  }

  async function tileEffect(p, token, depth) {
    if (token !== resolveToken) return;
    const tile = board[p.pos];
    const m = mult();
    switch (tile.type) {
      case "empty": {
        banner(`▫️ ${pickOne(FLAVOR_EMPTY)}`);
        await sleep(T.stepMs);
        break;
      }
      case "treasure": {
        const g = (10 + d(15)) * m;
        p.gold += g;
        banner(`💰 ${p.avatar} <b>${esc(p.name)}</b> scoops up <b>${g} gold</b>!`);
        SFX.coin();
        updatePanel();
        await sleep(T.stepMs);
        break;
      }
      case "lucky": {
        const g = d(6) * 8 * m;
        p.gold += g;
        banner(`🍀 The shrine likes ${p.avatar} <b>${esc(p.name)}</b>: <b>+${g} gold</b>!`);
        SFX.coin();
        updatePanel();
        await sleep(T.stepMs);
        break;
      }
      case "trap": {
        banner(`💀 ${p.avatar} <b>${esc(p.name)}</b> steps on a trap!`);
        SFX.hurt();
        await sleep(T.stepMs);
        await loseHeart(p, token);
        break;
      }
      case "portal": {
        const shift = d(7) - 3; // -2..+4
        if (shift === 0) {
          banner(`🌀 The portal sniffs ${p.avatar} <b>${esc(p.name)}</b>… and fizzles.`);
          await sleep(T.stepMs);
        } else {
          banner(`🌀 A portal grabs ${p.avatar} <b>${esc(p.name)}</b> and spits them ${Math.abs(shift)} tile${Math.abs(shift) === 1 ? "" : "s"} ${shift > 0 ? "forward" : "back"}!`);
          SFX.reveal();
          await sleep(T.stepMs);
          if (token !== resolveToken) return;
          if (shift > 0 && depth < 2) {
            await movePlayer(p, shift, token, depth + 1);
          } else {
            p.pos = Math.max(0, Math.min(BOARD_LEN - 1, p.pos + shift));
            placePawns();
            await sleep(T.stepMs / 2);
          }
        }
        break;
      }
      case "monster": {
        const tier = floorNum + (p.pos > BOARD_LEN * 0.6 ? 1 : 0);
        const mon = pickOne(MONSTERS[floorNum]);
        const pr = d(6) + 2, mr = d(6) + tier;
        banner(`👹 ${p.avatar} <b>${esc(p.name)}</b> runs into <b>${esc(mon)}</b>!`);
        SFX.dice();
        await sleep(T.stepMs);
        if (token !== resolveToken) return;
        if (pr >= mr) {
          const g = (20 + d(15)) * m;
          p.gold += g;
          banner(`⚔️ Rolls ${pr} vs ${mr} — <b>${esc(p.name)}</b> wins and loots <b>${g} gold</b>!`);
          SFX.coin();
          updatePanel();
          await sleep(T.stepMs);
        } else {
          banner(`⚔️ Rolls ${pr} vs ${mr} — ${esc(mon)} wins! ${p.avatar} <b>${esc(p.name)}</b> flees 2 tiles back…`);
          SFX.hurt();
          p.pos = Math.max(0, p.pos - 2);
          placePawns();
          await sleep(T.stepMs);
          await loseHeart(p, token);
        }
        break;
      }
      case "duel": {
        const others = players.filter((x) => x !== p);
        if (others.length === 0) break;
        others.sort((a, b) => Math.abs(a.pos - p.pos) - Math.abs(b.pos - p.pos));
        const foe = others[0];
        banner(`⚔️ DUEL! ${p.avatar} <b>${esc(p.name)}</b> vs ${foe.avatar} <b>${esc(foe.name)}</b>!`);
        SFX.dice();
        await sleep(T.stepMs);
        if (token !== resolveToken) return;
        let r1 = d(6), r2 = d(6);
        while (r1 === r2) { r1 = d(6); r2 = d(6); }
        const [winner, loser] = r1 > r2 ? [p, foe] : [foe, p];
        const pot = Math.min(loser.gold, 15 * m);
        loser.gold -= pot; winner.gold += pot;
        banner(`🎲 ${r1} vs ${r2} — ${winner.avatar} <b>${esc(winner.name)}</b> wins${pot > 0 ? ` and takes <b>${pot} gold</b>` : ", but the loser is broke"}!`);
        SFX.coin();
        updatePanel();
        await sleep(T.stepMs);
        break;
      }
      case "chest": {
        banner(`🎁 ${p.avatar} <b>${esc(p.name)}</b> finds a dusty chest… everyone watch them decide.`);
        await sleep(T.stepMs / 2);
        if (token !== resolveToken) return;
        const sure = 12 * m;
        const picked = await askChoice(p, {
          title: "A dusty chest!",
          options: [
            { id: "sure", label: `🪙 Take the sure ${sure} gold`, desc: "Boring. Safe. Fine." },
            { id: "myst", label: "❓ Open the mystery latch", desc: "Could be riches. Could be teeth." },
          ],
        }, T.choiceSeconds, "sure", token);
        if (token !== resolveToken) return;
        if (picked === "myst") {
          const roll = Math.random();
          if (roll < 0.4) {
            const g = (25 + d(25)) * m;
            p.gold += g;
            banner(`🎁 JACKPOT! The latch clicks — <b>${g} gold</b> for ${p.avatar} <b>${esc(p.name)}</b>!`);
            SFX.sloplock();
            updatePanel();
          } else if (roll < 0.7) {
            banner(`🎁 The chest contains… dust. Centuries of premium dust.`);
          } else {
            banner(`🎁 The chest contains TEETH. It bites ${p.avatar} <b>${esc(p.name)}</b>!`);
            SFX.hurt();
            await sleep(T.stepMs);
            await loseHeart(p, token);
            break;
          }
        } else {
          p.gold += sure;
          banner(`🪙 ${p.avatar} <b>${esc(p.name)}</b> takes the sure <b>${sure} gold</b>. Coward. Smart, though.`);
          SFX.coin();
          updatePanel();
        }
        await sleep(T.stepMs);
        break;
      }
      case "stairs":
      case "throne": {
        floorEnded = true;
        finisher = p;
        const bonus = FLOORS[floorNum].finishBonus;
        p.gold += bonus;
        banner(tile.type === "throne"
          ? `👑 ${p.avatar} <b>${esc(p.name)}</b> PLOPS ONTO THE SLOP THRONE! <b>+${bonus} gold</b>!`
          : `🪜 ${p.avatar} <b>${esc(p.name)}</b> reaches the stairs first! <b>+${bonus} gold</b> — floor over!`);
        SFX.fanfare();
        updatePanel();
        await sleep(T.stepMs * 1.5);
        break;
      }
    }
  }

  async function loseHeart(p, token) {
    p.hearts--;
    updatePanel();
    if (p.hearts > 0) {
      banner(`💔 ${p.avatar} <b>${esc(p.name)}</b> loses a heart! ${"❤️".repeat(p.hearts)} left.`);
      await sleep(T.stepMs);
      return;
    }
    const fine = Math.min(p.gold, 25 * mult());
    p.gold -= fine;
    p.hearts = MAX_HEARTS;
    p.pos = 0;
    banner(`☠️ ${p.avatar} <b>${esc(p.name)}</b> is DOWNED — ${pickOne(FLAVOR_DOWNED)}${fine > 0 ? ` (<b>−${fine} gold</b>)` : ""}!`);
    SFX.hurt();
    placePawns();
    updatePanel();
    await sleep(T.stepMs * 1.2);
  }

  function askChoice(p, spec, seconds, defaultId, token) {
    if (!p.connected) return Promise.resolve(defaultId);
    return new Promise((res) => {
      const done = (v) => {
        if (pendingChoice && pendingChoice.pid === p.id) pendingChoice = null;
        sendView(p);
        res(v === null ? defaultId : v);
      };
      pendingChoice = { pid: p.id, spec, endsAt: Date.now() + seconds * 1000, resolve: done };
      sendView(p);
      setTimeout(() => {
        if (token !== resolveToken) return;
        if (pendingChoice && pendingChoice.pid === p.id) done(defaultId);
      }, seconds * 1000);
    });
  }

  function endFloor() {
    phase = "FLOOR_END";
    renderTV(); syncAll();
    setPhaseTimer(T.floorEndMs, () => {
      floorNum++;
      if (floorNum < FLOORS.length) startFloor();
      else showWinner();
    });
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

  function standings() {
    return [...players].sort((a, b) => b.gold - a.gold || b.pos - a.pos);
  }

  // ================= per-player phone views =================

  function viewFor(p) {
    const rank = standings().indexOf(p) + 1;
    const base = { code, name: p.name, avatar: p.avatar, gold: p.gold, hearts: p.hearts, rank };
    switch (phase) {
      case "LOBBY": {
        return { ...base, screen: "lobby", isVip: p === vip(),
          canStart: connectedPlayers().length >= MIN_PLAYERS,
          players: players.map((x) => ({ name: x.name, avatar: x.avatar })) };
      }
      case "INTRO": {
        const f = FLOORS[floorNum];
        return { ...base, screen: "wait", big: f.emoji, msg: `Floor ${floorNum + 1}: ${f.name} — gold ×${f.mult}` };
      }
      case "PICK": {
        if (!p.hand) return { ...base, screen: "wait", big: "🪑", msg: "You'll be dealt in next turn." };
        if (p.pick) return { ...base, screen: "wait", big: "🔒", msg: "Locked in. Watch the TV and act innocent." };
        return { ...base, screen: "pick", seconds: secondsLeft(),
          turn: turnInFloor, turnCap: TURN_CAP, pos: p.pos, boardLen: BOARD_LEN,
          hand: p.hand.map((c) => ({ name: c.name, emoji: c.emoji, desc: c.desc, target: !!c.target })),
          others: players.filter((x) => x !== p).map((x) => ({ id: x.id, name: x.name, avatar: x.avatar, pos: x.pos, gold: x.gold })) };
      }
      case "RESOLVE": {
        if (pendingChoice && pendingChoice.pid === p.id)
          return { ...base, screen: "choice", title: pendingChoice.spec.title,
            options: pendingChoice.spec.options,
            seconds: Math.max(0, Math.ceil((pendingChoice.endsAt - Date.now()) / 1000)) };
        return { ...base, screen: "wait", big: "👀", msg: "Watch the TV!" };
      }
      case "FLOOR_END": {
        return { ...base, screen: "wait", big: "🪜",
          msg: `Floor ${floorNum + 1} done. You're ${ordinal(rank)} with ${p.gold} gold.` };
      }
      case "WINNER": {
        const s = standings();
        return { ...base, screen: "winner", isVip: p === vip(), rank,
          champ: s[0] ? { name: s[0].name, avatar: s[0].avatar, gold: s[0].gold } : null };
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
      case "INTRO": return renderFloorIntro();
      case "PICK": return renderBoardScreen();
      case "RESOLVE": return renderBoardScreen();
      case "FLOOR_END": return renderStandings(collapsed
        ? `🪨 THE FLOOR COLLAPSES! STANDINGS AFTER FLOOR ${floorNum + 1}`
        : `STANDINGS AFTER FLOOR ${floorNum + 1}`);
      case "WINNER": return renderWinner();
    }
  }

  function joinUrl() {
    return location.origin + location.pathname;
  }

  function renderLobby() {
    setApp(`<div class="screen">
      <div class="logo">SLOP<span class="drip">QUEST</span></div>
      <div class="tagline">a chaotic dungeon board game for your worst friends</div>
      <div class="join-row">
        <div class="join-info">
          <div class="field-label">go to</div>
          <div class="join-url">${esc(joinUrl())}</div>
          <div class="field-label" style="margin-top:10px">room code</div>
          <div class="roomcode">${code}</div>
        </div>
        <div id="qr"></div>
      </div>
      <div class="player-grid">${players.map((p) => `
        <div class="chip ${p.connected ? "" : "gone"}">
          <span class="em">${p.avatar}</span><span>${esc(p.name)}</span>
          ${p === vip() ? '<span class="tag">VIP</span>' : ""}
        </div>`).join("") ||
        '<div class="status-note">Nobody yet. Phones out, cowards.</div>'}</div>
      <div class="status-note">${connectedPlayers().length >= MIN_PLAYERS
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

  function renderFloorIntro() {
    const f = FLOORS[floorNum];
    setApp(`<div class="screen" style="justify-content:center; min-height:80dvh">
      <div class="round-sub headline" style="font-size:1.6rem">FLOOR ${floorNum + 1} OF ${FLOORS.length}</div>
      <div class="round-banner">${f.emoji} ${f.name}</div>
      <div class="round-sub">${f.desc}</div>
      <div class="mult">GOLD ×${f.mult}</div>
    </div>`);
  }

  function tileCoords(i) {
    const row = Math.floor(i / BOARD_COLS);
    let col = i % BOARD_COLS;
    if (row % 2 === 1) col = BOARD_COLS - 1 - col;
    return { row, col };
  }

  function boardHtml() {
    // Size the grid to fit the screen: cap width so rows*tile fits the height.
    const style = `grid-template-columns:repeat(${BOARD_COLS},1fr);` +
      `max-width:min(100%, calc((100dvh - 250px) * ${BOARD_COLS} / ${BOARD_ROWS}))`;
    return `<div class="board" id="board" style="${style}">
      ${board.map((t, i) => {
        const { row, col } = tileCoords(i);
        return `<div class="tile t-${t.type}" data-i="${i}" style="grid-row:${row + 1};grid-column:${col + 1}">
          <span class="tem">${TILE_INFO[t.type].emoji}</span>
        </div>`;
      }).join("")}
      <div class="pawnlayer" id="pawns">
        ${players.map((p) => `<div class="pawn ${p.connected ? "" : "pgone"}" data-p="${p.id}">${p.avatar}</div>`).join("")}
      </div>
    </div>`;
  }

  function panelHtml() {
    const s = standings();
    return s.map((p) => `
      <div class="side-row ${p.connected ? "" : "gone"}">
        <span class="em">${p.avatar}</span>
        <span class="nm">${esc(p.name)}</span>
        <span class="spacer"></span>
        ${phase === "PICK" ? `<span class="pickstate">${p.pick ? "✅" : (p.hand ? "🤔" : "")}</span>` : ""}
        <span class="hearts">${"❤️".repeat(Math.max(0, p.hearts))}</span>
        <span class="goldv">🪙${p.gold}</span>
      </div>`).join("");
  }

  function renderBoardScreen() {
    const f = FLOORS[floorNum];
    setApp(`<div class="screen" style="max-width:1400px">
      <div class="boardhead">
        <span class="logo-sm">SLOP<span style="color:var(--pink)">QUEST</span></span>
        <span class="headline floorname">${f.emoji} ${f.name} · TURN ${turnInFloor}/${TURN_CAP} · GOLD ×${f.mult}</span>
        ${phase === "PICK" ? timerHtml(secondsLeft()) : '<span class="timer" style="visibility:hidden">0</span>'}
      </div>
      <div class="gamewrap">
        <div class="board-col">
          ${boardHtml()}
          <div class="banner" id="banner">${phase === "PICK" ? "📱 PICK YOUR CARDS — sneaky choices welcome" : lastBanner}</div>
        </div>
        <div class="side" id="side">${panelHtml()}</div>
      </div>
    </div>`);
    requestAnimationFrame(placePawns);
  }

  function banner(html) {
    lastBanner = html;
    const el = $("#banner");
    if (el) {
      el.innerHTML = html;
      el.classList.remove("bpop");
      void el.offsetWidth; // restart animation
      el.classList.add("bpop");
    }
  }

  function updatePanel() {
    const el = $("#side");
    if (el) el.innerHTML = panelHtml();
  }

  function placePawns() {
    const boardEl = $("#board");
    if (!boardEl) return;
    const bRect = boardEl.getBoundingClientRect();
    const groups = {};
    players.forEach((p) => { (groups[p.pos] = groups[p.pos] || []).push(p); });
    players.forEach((p) => {
      const tile = boardEl.querySelector(`[data-i="${p.pos}"]`);
      const pawn = boardEl.querySelector(`[data-p="${p.id}"]`);
      if (!tile || !pawn) return;
      const tRect = tile.getBoundingClientRect();
      const sibs = groups[p.pos];
      const k = sibs.indexOf(p), n = sibs.length;
      const spread = Math.min(tRect.width * 0.22, 18);
      const ox = n > 1 ? (k - (n - 1) / 2) * spread : 0;
      const oy = n > 1 ? (k % 2 === 0 ? -4 : 4) : 0;
      pawn.style.left = (tRect.left - bRect.left + tRect.width / 2 + ox - pawn.offsetWidth / 2) + "px";
      pawn.style.top = (tRect.top - bRect.top + tRect.height / 2 + oy - pawn.offsetHeight / 2) + "px";
    });
  }
  window.addEventListener("resize", () => { if (phase === "PICK" || phase === "RESOLVE") placePawns(); });

  function renderStandings(title) {
    const s = standings();
    const max = Math.max(1, s[0]?.gold || 1);
    setApp(`<div class="screen">
      <div class="round-banner" style="font-size:clamp(1.8rem,4vw,3.2rem)">${title}</div>
      ${finisher ? `<div class="round-sub">${finisher.avatar} ${esc(finisher.name)} hit the ${floorNum === FLOORS.length - 1 ? "throne" : "stairs"} first (+${FLOORS[floorNum].finishBonus})</div>` : ""}
      <div class="board-list">
        ${s.map((p, i) => `
          <div class="board-row ${i === 0 ? "first" : ""}" style="animation-delay:${(s.length - 1 - i) * 0.22}s">
            <span class="em">${p.avatar}</span><span class="nm">${esc(p.name)}</span>
            <div class="barwrap"><div class="bar" style="width:${Math.round((p.gold / max) * 100)}%"></div></div>
            <span class="sc">🪙${p.gold}</span>
          </div>`).join("")}
      </div>
      ${floorNum < FLOORS.length - 1 ? `<div class="status-note">Descending to floor ${floorNum + 2}…</div>` : ""}
    </div>`);
  }

  function renderWinner() {
    const s = standings();
    const champ = s[0];
    setApp(`<div class="screen" style="justify-content:center">
      <div class="crown">👑</div>
      <div class="winner-name">${champ ? esc(champ.avatar + " " + champ.name) : "NOBODY"}</div>
      <div class="round-sub">is the Richest Slob in the dungeon with 🪙${champ?.gold ?? 0}</div>
      <div class="board-list" style="max-width:640px">
        ${s.map((p, i) => `
          <div class="board-row ${i === 0 ? "first" : ""}">
            <span class="em">${p.avatar}</span><span class="nm">${esc(p.name)}</span>
            <div class="barwrap"><div class="bar" style="width:${Math.round((p.gold / Math.max(1, champ?.gold || 1)) * 100)}%"></div></div>
            <span class="sc">🪙${p.gold}</span>
          </div>`).join("")}
      </div>
      <div class="status-note">👑 ${esc(vip()?.name || "the VIP")} can hit PLAY AGAIN on their phone</div>
    </div>`);
  }

  return { start };
})();
