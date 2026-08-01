// FRIENDSLOP entry point: landing screen, join form, host bootstrapping.

const Main = (() => {
  function showLanding() {
    const params = new URLSearchParams(location.search);
    const room = (params.get("room") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
    if (room.length === 4) { showJoin(null, room); return; }

    setApp(`<div class="screen">
      <div class="logo">SLOP<span class="drip">QUEST</span></div>
      <div class="tagline">a chaotic dungeon board game for your worst friends · 3–8 players · phones as controllers</div>
      <div style="height:4vh"></div>
      <button class="btn" id="joinBtn">📱 JOIN ON THIS PHONE</button>
      <button class="btn pink" id="hostBtn">📺 HOST ON THIS TV</button>
      <div class="status-note">The TV is the dungeon board. Your phone is your hand of cards.<br/>Race, rob, and shove your friends. Richest slob wins.</div>
    </div>`);
    $("#hostBtn").onclick = () => Host.start();
    $("#joinBtn").onclick = () => showJoin();
  }

  function showJoin(error, prefillRoom) {
    const lastName = localStorage.getItem("fs_name") || "";
    const lastAvatar = localStorage.getItem("fs_avatar");
    let avatar = AVATARS.includes(lastAvatar) ? lastAvatar : pickOne(AVATARS);

    setApp(`<div class="screen">
      <div class="logo" style="font-size:2.4rem;margin-top:2vh">SLOP<span class="drip">QUEST</span></div>
      <div class="err">${esc(error || "")}</div>
      <div class="field-label">room code (on the TV)</div>
      <input class="input code" id="room" maxlength="4" autocomplete="off" autocapitalize="characters"
        spellcheck="false" value="${esc(prefillRoom || "")}" placeholder="ABCD" />
      <div class="field-label">your name</div>
      <input class="input" id="name" maxlength="14" autocomplete="off" value="${esc(lastName)}" placeholder="Slopmaster" />
      <div class="field-label">your slop persona</div>
      <div class="avatars" id="avatars">
        ${AVATARS.map((a) => `<button data-a="${a}" class="${a === avatar ? "sel" : ""}">${a}</button>`).join("")}
      </div>
      <button class="btn" id="goBtn">GET IN THERE</button>
      <button class="btn ghost" id="backBtn">← back</button>
    </div>`);

    document.querySelectorAll("#avatars button").forEach((b) => {
      b.onclick = () => {
        avatar = b.dataset.a;
        document.querySelectorAll("#avatars button").forEach((x) => x.classList.toggle("sel", x === b));
      };
    });
    const go = () => {
      const room = $("#room").value.toUpperCase().replace(/[^A-Z]/g, "");
      const name = $("#name").value.trim();
      if (room.length !== 4) { showJoinError("That room code needs 4 letters."); return; }
      if (!name) { showJoinError("You need a name. Any name. Even a bad one."); return; }
      Player.join(room, name, avatar);
    };
    $("#goBtn").onclick = go;
    $("#name").addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    $("#room").addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Za-z]/g, ""); });
    $("#backBtn").onclick = () => { history.replaceState(null, "", location.pathname); showLanding(); };
    ($("#room").value ? $("#name") : $("#room")).focus();
  }

  function showJoinError(msg) {
    const el = document.querySelector(".err");
    if (el) el.textContent = msg;
  }

  window.addEventListener("DOMContentLoaded", () => {
    if (typeof Peer === "undefined") {
      setApp(`<div class="screen"><div class="logo">SLOP<span class="drip">QUEST</span></div>
        <div class="err">Couldn't load the networking library. Check your connection and refresh.</div></div>`);
      return;
    }
    showLanding();
  });

  return { showLanding, showJoin };
})();
