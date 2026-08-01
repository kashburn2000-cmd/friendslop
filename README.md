# ⚔️ SLOP QUEST

**A chaotic dungeon board game for your worst friends.** The TV is the board; your phone is your hand of cards. No apps, no accounts, no backend — just a dungeon, some gold, and betrayal.

3–8 players · ~45–60 minutes · endlessly replayable

## How to play

1. Open the site on the TV (or any big shared screen) and hit **HOST ON THIS TV**.
2. Everyone else opens the same site on their phone (or scans the QR code) and joins with the 4-letter room code.
3. The first player in is the **VIP** and starts the game from their phone.

### The game

The dungeon has **3 floors**, each a winding 34-tile board on the TV. Every turn, all players **secretly and simultaneously** pick one card from a hand of 3 on their phone:

- **Movement** — 🐌 TRUDGE 1 … 💨 YEET 6 tiles forward.
- **🫳 YOINK** — steal gold from any player.
- **🥾 SHOVE** — knock any player back 3 tiles.
- **🔁 BODY SWAP** — trade board positions with any player.

Then the TV resolves everything step by step, in random order: pawns hop tile to tile and whatever you land on, happens —

💰 treasure · 👹 monsters (dice fight — win for loot, lose a ❤️ and flee) · 🎁 chests (take the sure gold, or gamble on the mystery latch while the whole room watches you decide) · 💀 traps · 🌀 portals · 🍀 lucky shrines · ⚔️ duel circles (dice-off against your nearest rival for their gold)

You have **3 hearts** per floor. Hit zero and you're **DOWNED** — dragged back to the door and fined.

Each floor ends when someone reaches the 🪜 stairs (big gold bonus, and it ends the floor for *everyone* — deny your friends their treasure runs) or when the turn cap hits and the floor collapses. Deeper floors are worth **×2 and ×3 gold**, and floor 3 ends at the **👑 SLOP THRONE** (+450).

**The richest slob wins** — not the fastest. Racing ahead ends floors early; lingering farms gold but risks getting shoved into monsters. That's the game.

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
- The TV is the authoritative game server: it holds all state, generates the boards, runs timers, and pushes each phone a personalized view. Phones are dumb controllers.
- Phones that fall asleep mid-game auto-reconnect and are dropped back exactly where they left off (same name = same seat — gold, hearts, and position intact). AFK players get a movement card auto-played so the game never stalls.

## Notes & troubleshooting

- **"Can't reach the matchmaking server"** — the free PeerJS cloud broker very occasionally has a moment. Refresh and re-host; games in progress don't depend on it.
- Everyone should ideally be on the same Wi-Fi (it'll usually work across networks too, via STUN).
- If the TV tab is refreshed, the game is over — the TV holds all state. Phones will keep trying to reconnect; just re-host and re-join.
- Tune the game in `js/game-data.js` (cards, tiles, floors, monster names, flavor text) and the constants at the top of `js/host.js` (board size, turn cap, timers).
- Want your own matchmaking broker instead of the free PeerJS cloud? Run [peerjs-server](https://github.com/peers/peerjs-server) anywhere and set `window.FRIENDSLOP_PEER_CONFIG = { host, port, path, secure }` in a script tag before `js/main.js` loads. The whole game was tested end-to-end against a local broker this way.
