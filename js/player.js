// FRIENDSLOP player (the phone). Renders whatever view the host sends,
// captures answers/votes, and fights hard to reconnect if the phone naps.

const Player = (() => {
  let peer = null;
  let conn = null;
  let roomCode = null;
  let me = { name: "", avatar: "" };
  let joined = false;
  let view = null; // last view from host
  let localScreen = null;
  let answerQueue = [];
  let answerTotal = 0;
  let isFinalAnswer = false;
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
    renderConnecting("Sliding into room " + roomCode + "…");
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
    view = v;
    // Don't clobber in-progress typing: while locally on the answer screen,
    // ignore host answer-view refreshes (our local queue is ahead of the host).
    if (localScreen === "answer" && v.screen === "answer") return;
    render(v);
  }

  // ================= rendering =================

  function topbar() {
    return `<div class="topbar">
      <div class="you-banner"><span class="em">${me.avatar}</span><span>${esc(me.name)}</span></div>
      <div class="score-pill">${view?.score ?? 0}</div>
    </div>`;
  }

  function renderConnecting(msg) {
    localScreen = "connecting";
    setApp(`<div class="screen" style="justify-content:center;min-height:80dvh">
      <div class="bigwait">🥣</div>
      <div class="status-note">${esc(msg)}</div>
    </div>`);
  }

  function renderReconnecting() {
    if (localScreen === "reconnecting") return;
    localScreen = "reconnecting";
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
      case "answer": return renderAnswer(v);
      case "vote": return renderVote(v);
      case "fvote": return renderFinalVote(v);
      case "winner": return renderWinner(v);
      default: return renderWait({ big: "🫠", msg: "…" });
    }
  }

  function renderLobby(v) {
    localScreen = "lobby";
    setApp(`<div class="screen">
      ${topbar()}
      <div class="logo-sm">FRIEND<span style="color:var(--pink)">SLOP</span></div>
      <div class="bigwait">${me.avatar}</div>
      <h2>You're in!</h2>
      <div class="player-grid">
        ${v.players.map((p) => `<div class="chip"><span class="em">${p.avatar}</span><span>${esc(p.name)}</span></div>`).join("")}
      </div>
      ${v.isVip
        ? `<button class="btn pink" id="startBtn" ${v.canStart ? "" : "disabled"}>
             ${v.canStart ? "START THE SLOP" : "NEED 3+ PLAYERS"}</button>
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
      <div class="bigwait">${v.big || "🥣"}</div>
      <div class="status-note" style="font-size:1.15rem">${esc(v.msg || "Hang tight…")}</div>
      <div class="spacer"></div>
    </div>`);
  }

  function renderAnswer(v) {
    localScreen = "answer";
    answerQueue = v.prompts.slice();
    answerTotal = v.prompts.length;
    isFinalAnswer = !!v.final;
    showNextPrompt(v.seconds);
  }

  function showNextPrompt(seconds) {
    if (answerQueue.length === 0) {
      localScreen = "wait";
      renderWait({ big: "🍳", msg: "Slop submitted. Waiting on the slowpokes…" });
      return;
    }
    const item = answerQueue[0];
    const idx = answerTotal - answerQueue.length;
    setApp(`<div class="screen">
      ${topbar()}
      ${seconds != null ? timerHtml(seconds) : ""}
      ${answerTotal > 1 ? `<div class="progress-dots">
        ${Array.from({ length: answerTotal }, (_, i) => `<div class="dot ${i < idx ? "on" : ""}"></div>`).join("")}
      </div>` : ""}
      <div class="prompt-card">${esc(item.prompt)}</div>
      <textarea class="input" id="ans" maxlength="150" rows="3"
        placeholder="${isFinalAnswer ? "Make it count…" : "Type something incredible (or terrible)…"}"></textarea>
      <div class="status-note"><span id="chars">150</span> characters of slop left</div>
      <button class="btn" id="sendBtn">SERVE IT 🥣</button>
    </div>`);
    const ta = $("#ans");
    ta.focus();
    ta.oninput = () => { $("#chars").textContent = 150 - ta.value.length; };
    $("#sendBtn").onclick = () => {
      const text = ta.value.trim();
      if (!text) { ta.placeholder = "You have to type SOMETHING."; return; }
      SFX.pop();
      send({ t: "answer", cid: item.cid, text });
      answerQueue.shift();
      // keep the same deadline for the next prompt
      const t = document.querySelector(".timer[data-ends]");
      const remaining = t ? Math.max(0, Math.ceil((Number(t.dataset.ends) - Date.now()) / 1000)) : null;
      showNextPrompt(remaining);
    };
  }

  function renderVote(v) {
    localScreen = "vote";
    setApp(`<div class="screen">
      ${topbar()}
      ${timerHtml(v.seconds)}
      <h3>Which slop slops harder?</h3>
      <div class="prompt-card">${esc(v.prompt)}</div>
      ${v.options.map((o, i) => `<button class="vote-opt" data-i="${i}">${esc(o)}</button>`).join("")}
    </div>`);
    document.querySelectorAll(".vote-opt").forEach((b) => {
      b.onclick = () => {
        SFX.pop();
        document.querySelectorAll(".vote-opt").forEach((x) => (x.disabled = true));
        b.classList.add("picked");
        send({ t: "vote", cid: v.cid, pick: Number(b.dataset.i) });
        setTimeout(() => renderWait({ big: "🗳️", msg: "Vote's in. Democracy is beautiful." }), 350);
      };
    });
  }

  function renderFinalVote(v) {
    localScreen = "fvote";
    setApp(`<div class="screen">
      ${topbar()}
      ${timerHtml(v.seconds)}
      <h3>${v.votesLeft} vote${v.votesLeft === 1 ? "" : "s"} left</h3>
      <div class="prompt-card">${esc(v.prompt)}</div>
      ${v.options.map((o) => `<button class="vote-opt ${v.picked.includes(o.aid) ? "picked" : ""}"
          data-aid="${o.aid}" ${v.picked.includes(o.aid) ? "disabled" : ""}>${esc(o.text)}</button>`).join("")}
    </div>`);
    let left = v.votesLeft;
    document.querySelectorAll(".vote-opt:not(.picked)").forEach((b) => {
      b.onclick = () => {
        if (left <= 0 || b.disabled) return;
        SFX.pop();
        left--;
        b.disabled = true;
        b.classList.add("picked");
        send({ t: "fvote", aid: b.dataset.aid });
        const h = document.querySelector("h3");
        if (h) h.textContent = `${left} vote${left === 1 ? "" : "s"} left`;
        if (left <= 0) setTimeout(() => renderWait({ big: "🗳️", msg: "Votes cast. May the best slop win." }), 350);
      };
    });
  }

  function renderWinner(v) {
    localScreen = "winner";
    const won = v.rank === 1;
    setApp(`<div class="screen" style="justify-content:center">
      ${topbar()}
      <div class="bigwait">${won ? "👑" : "🥣"}</div>
      <h2>${won ? "YOU WON!" : `You came ${ordinalP(v.rank)}`}</h2>
      <div class="status-note">${v.champ ? esc(`${v.champ.avatar} ${v.champ.name} is the Grand Slopchampion.`) : ""}
        ${won ? "Gloat responsibly." : "There's always next slop."}</div>
      ${v.isVip ? '<button class="btn pink" id="againBtn">PLAY AGAIN</button>' : '<div class="status-note">The VIP can start another round.</div>'}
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
