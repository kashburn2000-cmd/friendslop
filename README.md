# 🥣 FRIENDSLOP

**A party game for your worst friends.** One screen everyone can see (the TV) hosts the game; everyone else joins from their phone browser. No apps, no accounts, no backend — just slop.

3–8 players · ~30–60 minutes · endlessly replayable

## How to play

1. Open the site on the TV (or any big shared screen) and hit **HOST ON THIS TV**.
2. Everyone else opens the same site on their phone (or scans the QR code) and joins with the 4-letter room code.
3. The first player in is the **VIP** and starts the game from their phone.

### The rounds

- **Round 1 — SLOP CLASH.** Every player secretly answers 2 weird prompts on their phone. Each prompt was secretly given to 2 players, so the answers face off head-to-head on the TV while everyone else votes from their phones. 100 points per vote, +250 for winning the clash, +250 more for a unanimous **SLOPLOCK**.
- **Round 2 — SLOP CLASH II.** Same, but double points.
- **Round 3 — THE FINAL SLOP.** One deranged prompt, everyone answers, everyone gets two votes. Triple points. Winner is crowned Grand Slopchampion.

## Hosting it

This is a fully static site — any static host works.

### GitHub Pages
Repo → **Settings → Pages** → Source: *Deploy from a branch* → Branch: `main`, folder `/ (root)`. Your game will be at `https://<you>.github.io/friendslop/`.

### Vercel
Import the repo at [vercel.com/new](https://vercel.com/new), framework preset **Other**, no build step, output directory `.` — deploy.

That's it. Must be served over **HTTPS** (both hosts do this by default) — WebRTC requires it.

## How it works

- Pure static HTML/CSS/JS. No build step, no dependencies to install — PeerJS and the QR generator are vendored in `vendor/`.
- Networking is WebRTC data channels via [PeerJS](https://peerjs.com), using PeerJS's free public broker for matchmaking only — after the handshake, traffic flows peer-to-peer (usually entirely over your Wi-Fi).
- The TV is the authoritative game server: it holds all state, runs timers, and pushes each phone a personalized view. Phones are dumb controllers.
- Phones that fall asleep mid-game auto-reconnect and are dropped back exactly where they left off (same name = same seat, scores intact).

## Notes & troubleshooting

- **"Can't reach the matchmaking server"** — the free PeerJS cloud broker very occasionally has a moment. Refresh and re-host; games in progress don't depend on it.
- Everyone should ideally be on the same Wi-Fi (it'll usually work across networks too, via STUN).
- If the TV tab is refreshed, the game is over — the TV holds all state. Phones will keep trying to reconnect; just re-host and re-join.
- Prompts live in `js/prompts.js`. Add your own — inside jokes make the game 10× better.
- Want your own matchmaking broker instead of the free PeerJS cloud? Run [peerjs-server](https://github.com/peers/peerjs-server) anywhere and set `window.FRIENDSLOP_PEER_CONFIG = { host, port, path, secure }` in a script tag before `js/main.js` loads. The whole game was tested end-to-end against a local broker this way.
