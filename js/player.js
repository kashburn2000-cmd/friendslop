// SLOP QUEST player (the phone). Renders whatever view the host sends,
// captures card picks and choices, and fights hard to reconnect if the phone naps.

const Player = (() => {
  let peer = null;
  let conn = null;
  let roomCode = null;
  let me = { name: "", avatar: "" };
  let joined = false;
  let view = null; // last view from host
  let lastViewJson = null;
  let localScreen = null;
  let reconnectTries = 0;
  let reconnectTimer = null;
  let intentionalClose = false;
  let lastHostMsg = 0;
  let watchdog = null;

  function keyStore() { return "fs_key_" + roomCode; }

  // ================= connection =================

  function join(codeIn, name, avatar) {
    SFX.init();
    startTicker();
    roomCode = codeIn.toUpperCase();
    me = { name, avatar };
    localStorage.setItem("fs_name", name);
    localStorage.setItem("fs_avatar", avatar);
    joined = false;
    renderConnecting("Descending into room " + roomCode + "…");
    openPeer();
    // If the host goes silent (dead link the browser hasn't noticed), reconnect.
    clearInterval(watchdog);
    lastHostMsg = Date.now();
    watchdog = setInterval(() => {
      if (joined && document.visibilityState === "visible" && Date.now() - lastHostMsg > 13000) {
        lastHostMsg = Date.now(); // don't refire immediately while reconnecting
        scheduleReconnect();
      }
    }, 4000);
  }

  function openPeer() {
    cleanupPeer();
    intentionalClose = false;
    peer = makePeer();
    peer.on("open", () => {
      conn = peer.connect(APP_PREFIX + roomCode, { reliable: true, serialization: "json" });
      conn.on("open", () => {
        send({ t: "hello", name: me.name, avatar: me.avatar, key: localStorage.getItem(keyStore()) || undefined });
      });
      conn.on("data", onData);
      conn.on("close", onDropped);
      conn.on("error", onDropped);
    });
    peer.on("error", (err) => {
      if (err.type === "peer-unavailable") {
        if (!joined) {
          Main.showJoin("No room called “" + roomCode + "”. Check the code on the TV.");
        } else {
          scheduleReconnect(); // TV might be refreshing; keep trying
        }
      } else if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") {
        if (joined) scheduleReconnect();
        else Main.showJoin("Can't reach the game server. Check your internet and retry.");
      }
    });
    peer.on("disconnected", () => { try { peer.reconnect(); } catch (e) {} });
  }

  function cleanupPeer() {
    intentionalClose = true;
    try { if (conn) conn.close(); } catch (e) {}
    try { if (peer) peer.destroy(); } catch (e) {}
    conn = null; peer = null;
  }

  function send(obj) {
    try {
      if (conn && conn.open) { conn.send(obj); return true; }
    } catch (e) {}
    if (joined) scheduleReconnect();
    return false;
  }

  function onDropped() {
    if (intentionalClose) return;
    if (!joined) return; // join-phase errors handled via peer error
    scheduleReconnect();
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    renderReconnecting();
    const delay = Math.min(1000 * Math.pow(1.6, reconnectTries++), 10000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (document.visibilityState === "hidden") { scheduleReconnect(); return; }
      openPeer();
    }, delay);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && joined) {
      if (!conn || !conn.open) {
        clearTimeout(reconnectTimer); reconnectTimer = null;
        reconnectTries = 0;
        openPeer();
      }
    }
  });

  // ================= messages =================

  function onData(m) {
    if (!m || typeof m !== "object") return;
    lastHostMsg = Date.now();
    if (m.t === "hb") { send({ t: "hb" }); return; }
    if (m.t === "welcome") {
      joined = true;
      reconnectTries = 0;
      me.name = m.name; me.avatar = m.avatar;
      localStorage.setItem(keyStore(), m.key);
      return;
    }
    if (m.t === "reject") {
      joined = false;
      cleanupPeer();
      Main.showJoin(m.reason || "Couldn't join.");
      return;
    }
    if (m.t === "view") handleView(m.v);
  }

  function handleView(v) {
    // Don't clobber a pick in progress: while we're locally choosing a card or
    // a target, ignore host re-sends of the same pick screen (roster churn etc).
    if ((localScreen === "pick" || localScreen === "pick-target") && v.screen === "pick") { view = v; return; }
    const json = JSON.stringify(v);
    if (json === lastViewJson && v.screen === localScreen) return; // no flicker on identical views
    lastViewJson = json;
    view = v;
    render(v);
  }

  // ================= rendering =================

  function topbar() {
    const hearts = view?.hearts != null ? "❤️".repeat(Math.max(0, view.hearts)) : "";
    return `<div class="topbar">
      <div class="you-banner"><span class="em">${me.avatar}</span><span>${esc(me.name)}</span></div>
      <div class="you-banner"><span class="heartsp">${hearts}</span><span class="score-pill">🪙${view?.gold ?? 0}</span></div>
    </div>`;
  }

  function renderConnecting(msg) {
    localScreen = "connecting";
    setApp(`<div class="screen" style="justify-content:center;min-height:80dvh">
      <div class="bigwait">🕯️</div>
      <div class="status-note">${esc(msg)}</div>
    </div>`);
  }

  function renderReconnecting() {
    if (localScreen === "reconnecting") return;
    localScreen = "reconnecting";
    lastViewJson = null;
    setApp(`<div class="screen" style="justify-content:center;min-height:80dvh">
      <div class="bigwait">📡</div>
      <h2>Reconnecting…</h2>
      <div class="status-note">Lost the TV. Trying to get back in as ${esc(me.name)}.</div>
      <button class="btn ghost" id="retry">Retry now</button>
    </div>`);
    $("#retry").onclick = () => {
      clearTimeout(reconnectTimer); reconnectTimer = null; reconnectTries = 0;
      openPeer();
    };
  }

  function render(v) {
    switch (v.screen) {
      case "lobby": return renderLobby(v);
      case "wait": return renderWait(v);
      case "pick": return renderPick(v);
      case "choice": return renderChoice(v);
      case "winner": return renderWinner(v);
      default: return renderWait({ big: "🫠", msg: "…" });
    }
  }

  function renderLobby(v) {
    localScreen = "lobby";
    setApp(`<div class="screen">
      ${topbar()}
      <div class="logo-sm">SLOP<span style="color:var(--pink)">QUEST</span></div>
      <div class="bigwait">${me.avatar}</div>
      <h2>You're in!</h2>
      <div class="player-grid">
        ${v.players.map((p) => `<div class="chip"><span class="em">${p.avatar}</span><span>${esc(p.name)}</span></div>`).join("")}
      </div>
      ${v.isVip
        ? `<button class="btn pink" id="startBtn" ${v.canStart ? "" : "disabled"}>
             ${v.canStart ? "ENTER THE DUNGEON" : "NEED 3+ PLAYERS"}</button>
           <div class="status-note">You're the VIP. The power. The responsibility.</div>`
        : `<div class="status-note">Waiting for the VIP to start. Heckle them.</div>`}
    </div>`);
    const b = $("#startBtn");
    if (b) b.onclick = () => { SFX.pop(); send({ t: "start" }); };
  }

  function renderWait(v) {
    localScreen = "wait";
    setApp(`<div class="screen" style="justify-content:center;min-height:80dvh">
      ${topbar()}
      <div class="spacer"></div>
      <div class="bigwait">${v.big || "🕯️"}</div>
      <div class="status-note" style="font-size:1.15rem">${esc(v.msg || "Hang tight…")}</div>
      <div class="spacer"></div>
    </div>`);
  }

  function renderPick(v) {
    localScreen = "pick";
    setApp(`<div class="screen">
      ${topbar()}
      ${timerHtml(v.seconds)}
      <div class="status-note">Turn ${v.turn}/${v.turnCap} · you're on tile ${v.pos + 1}/${v.boardLen}</div>
      <h3>Pick a card</h3>
      ${v.hand.map((c, i) => `
        <button class="card-btn" data-i="${i}">
          <span class="cemoji">${c.emoji}</span>
          <span class="ctext"><span class="cname">${esc(c.name)}</span><span class="cdesc">${esc(c.desc)}</span></span>
        </button>`).join("")}
    </div>`);
    document.querySelectorAll(".card-btn").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.i);
        const card = v.hand[i];
        SFX.pop();
        if (card.target) renderTargetPick(v, i, card);
        else lockPick(i, null);
      };
    });
  }

  function renderTargetPick(v, cardIdx, card) {
    localScreen = "pick-target";
    setApp(`<div class="screen">
      ${topbar()}
      ${timerHtml(v.seconds)}
      <h3>${card.emoji} ${esc(card.name)} — on whom?</h3>
      ${v.others.map((o) => `
        <button class="card-btn" data-id="${o.id}">
          <span class="cemoji">${o.avatar}</span>
          <span class="ctext"><span class="cname">${esc(o.name)}</span>
          <span class="cdesc">tile ${o.pos + 1} · 🪙${o.gold}</span></span>
        </button>`).join("")}
      <button class="btn ghost" id="backBtn">← different card</button>
    </div>`);
    document.querySelectorAll(".card-btn").forEach((b) => {
      b.onclick = () => { SFX.pop(); lockPick(cardIdx, b.dataset.id); };
    });
    $("#backBtn").onclick = () => renderPick(view && view.screen === "pick" ? view : v);
  }

  function lockPick(idx, target) {
    send({ t: "pick", idx, target });
    localScreen = "wait";
    renderWait({ big: "🔒", msg: "Locked in. Watch the TV and act innocent." });
  }

  function renderChoice(v) {
    localScreen = "choice";
    SFX.reveal();
    setApp(`<div class="screen">
      ${topbar()}
      ${timerHtml(v.seconds)}
      <div class="prompt-card">${esc(v.title)} Everyone's watching. No pressure.</div>
      ${v.options.map((o) => `
        <button class="card-btn" data-id="${o.id}">
          <span class="ctext"><span class="cname">${esc(o.label)}</span><span class="cdesc">${esc(o.desc || "")}</span></span>
        </button>`).join("")}
    </div>`);
    document.querySelectorAll(".card-btn").forEach((b) => {
      b.onclick = () => {
        SFX.pop();
        send({ t: "choice", optionId: b.dataset.id });
        renderWait({ big: "🎲", msg: "Fate is deciding…" });
      };
    });
  }

  function renderWinner(v) {
    localScreen = "winner";
    const won = v.rank === 1;
    setApp(`<div class="screen" style="justify-content:center">
      ${topbar()}
      <div class="bigwait">${won ? "👑" : "🕯️"}</div>
      <h2>${won ? "RICHEST SLOB!" : `You came ${ordinalP(v.rank)}`}</h2>
      <div class="status-note">${v.champ ? esc(`${v.champ.avatar} ${v.champ.name} escaped with 🪙${v.champ.gold}.`) : ""}
        ${won ? "Gloat responsibly." : "The dungeon will remember you. Probably."}</div>
      ${v.isVip ? '<button class="btn pink" id="againBtn">DELVE AGAIN</button>' : '<div class="status-note">The VIP can start another delve.</div>'}
    </div>`);
    if (won) Confetti.burst(140);
    const b = $("#againBtn");
    if (b) b.onclick = () => { SFX.pop(); send({ t: "again" }); };
  }

  function ordinalP(n) {
    const s = ["th", "st", "nd", "rd"], v2 = n % 100;
    return n + (s[(v2 - 20) % 10] || s[v2] || s[0]);
  }

  return { join };
})();
