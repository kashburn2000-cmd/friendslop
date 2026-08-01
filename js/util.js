// Shared helpers: codes, shuffles, escaping, sounds, confetti, timers.

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O (look like 1/0)
const AVATARS = ["🦝","🐷","🦆","🐸","💀","👽","🤡","🐙","🦄","🌭","🧀","🥸","👹","🤠","🐢","🦞"];
const APP_PREFIX = "slopquest-v1-";

function makeRoomCode() {
  let s = "";
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickOne(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Central Peer factory. By default uses the free PeerJS cloud broker;
// set window.FRIENDSLOP_PEER_CONFIG = {host, port, path, secure, key}
// (before joining/hosting) to point at a self-hosted peerjs-server.
function makePeer(id) {
  const opts = Object.assign({ debug: 1 }, window.FRIENDSLOP_PEER_CONFIG || {});
  return id ? new Peer(id, opts) : new Peer(opts);
}

function randomKey() {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

function $(sel) { return document.querySelector(sel); }

function setApp(html) {
  const app = $("#app");
  app.innerHTML = html;
  return app;
}

/* ---------- countdown display ----------
   Screens embed <span class="timer" data-ends="..."></span>.
   startTicker() keeps every visible timer fresh. */

let _tickerHandle = null;
function startTicker(onTick) {
  stopTicker();
  _tickerHandle = setInterval(() => {
    document.querySelectorAll(".timer[data-ends]").forEach((el) => {
      const left = Math.max(0, Math.ceil((Number(el.dataset.ends) - Date.now()) / 1000));
      if (el.textContent !== String(left)) {
        el.textContent = left;
        if (onTick) onTick(left);
      }
      el.classList.toggle("low", left <= 5 && left > 0);
    });
  }, 200);
}
function stopTicker() {
  if (_tickerHandle) { clearInterval(_tickerHandle); _tickerHandle = null; }
}
function timerHtml(seconds) {
  const ends = Date.now() + seconds * 1000;
  return `<div class="timerwrap"><span class="timer" data-ends="${ends}">${seconds}</span></div>`;
}

/* ---------- sounds (tiny WebAudio, no assets) ---------- */

const SFX = {
  ctx: null,
  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    } catch (e) { /* no sound, no problem */ }
  },
  _blip(freq, dur, type = "square", gain = 0.06, when = 0) {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime + when;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.ctx.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
    } catch (e) { /* ignore */ }
  },
  tick() { this._blip(880, 0.07, "square", 0.045); },
  pop() { this._blip(520, 0.09, "triangle", 0.08); this._blip(780, 0.09, "triangle", 0.06, 0.05); },
  reveal() { this._blip(330, 0.12, "sawtooth", 0.05); this._blip(494, 0.12, "sawtooth", 0.05, 0.1); this._blip(659, 0.2, "sawtooth", 0.06, 0.2); },
  coin() { this._blip(988, 0.08, "square", 0.06); this._blip(1319, 0.14, "square", 0.06, 0.07); },
  hurt() { this._blip(220, 0.16, "sawtooth", 0.07); this._blip(150, 0.22, "sawtooth", 0.06, 0.1); },
  dice() { [700, 900, 600, 1000].forEach((f, i) => this._blip(f, 0.05, "square", 0.04, i * 0.06)); },
  sloplock() { [523, 659, 784, 1047].forEach((f, i) => this._blip(f, 0.16, "square", 0.06, i * 0.09)); },
  fanfare() { [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => this._blip(f, 0.22, "triangle", 0.08, i * 0.14)); },
};

/* ---------- confetti (homemade, canvas) ---------- */

const Confetti = {
  bits: [],
  running: false,
  burst(count = 160) {
    const canvas = $("#confetti");
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ["#c6ff00", "#ff2e93", "#29e6ff", "#ffce3a", "#ffffff"];
    for (let i = 0; i < count; i++) {
      this.bits.push({
        x: Math.random() * canvas.width,
        y: -20 - Math.random() * canvas.height * 0.5,
        vx: (Math.random() - 0.5) * 2.4,
        vy: 2 + Math.random() * 3.5,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.25,
        w: 7 + Math.random() * 7,
        h: 5 + Math.random() * 5,
        c: pickOne(colors),
      });
    }
    if (!this.running) { this.running = true; this._loop(); }
  },
  _loop() {
    const canvas = $("#confetti");
    if (!canvas) { this.running = false; return; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.bits = this.bits.filter((b) => b.y < canvas.height + 30);
    for (const b of this.bits) {
      b.x += b.vx + Math.sin(b.y * 0.02) * 0.6;
      b.y += b.vy;
      b.rot += b.vr;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.fillStyle = b.c;
      ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.restore();
    }
    if (this.bits.length > 0) {
      requestAnimationFrame(() => this._loop());
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      this.running = false;
    }
  },
};
