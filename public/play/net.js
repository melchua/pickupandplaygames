// Room networking. The player who creates the room is the host: their browser runs the rules engine
// and every other player connects to it directly (WebRTC through PeerJS, no game server needed).
// For local testing, ?net=local uses a BroadcastChannel between tabs of one browser instead.

import { createGame, act, tick, viewFor, setConnected, addNote } from "./engine.js";
import { BotDriver, BOT_NAMES } from "./bot.js";

const PREFIX = "bananarchy-v1-";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
export const MAX_PLAYERS = 6;

const isLocalNet = () => new URLSearchParams(location.search).get("net") === "local";

// ---------- transports ----------
// A transport gives the host: onConnect(conn) with conn.send(msg), conn.onMessage(fn), conn.onClose(fn).
// And gives a client: connect() -> conn.

function peerOptions() {
  return {
    debug: 1,
    config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }, { urls: "stun:global.stun.twilio.com:3478" }] },
  };
}
function wrapPeerConn(dc) {
  const msgFns = [], closeFns = [];
  dc.on("data", (d) => msgFns.forEach((f) => f(d)));
  dc.on("close", () => closeFns.forEach((f) => f()));
  dc.on("error", () => closeFns.forEach((f) => f()));
  return { send: (m) => { try { if (dc.open) dc.send(m); } catch { /* dropped */ } }, onMessage: (f) => msgFns.push(f), onClose: (f) => closeFns.push(f), close: () => dc.close() };
}

function hostTransport(code, onConnect, onStatus) {
  if (isLocalNet()) {
    const bc = new BroadcastChannel(PREFIX + code);
    const conns = new Map();
    bc.onmessage = (e) => {
      const { from, to, kind, msg } = e.data; if (to !== "host") return;
      if (kind === "open") {
        const msgFns = [], closeFns = [];
        const conn = { send: (m) => bc.postMessage({ to: from, msg: m }), onMessage: (f) => msgFns.push(f), onClose: (f) => closeFns.push(f), _msg: msgFns, _close: closeFns };
        conns.set(from, conn); onConnect(conn); bc.postMessage({ to: from, kind: "open" });
      } else if (kind === "close") { conns.get(from)?._close.forEach((f) => f()); conns.delete(from); }
      else conns.get(from)?._msg.forEach((f) => f(msg));
    };
    setTimeout(() => onStatus("open"), 0);
    return { destroy: () => bc.close() };
  }
  const peer = new window.Peer(PREFIX + code, peerOptions());
  peer.on("open", () => onStatus("open"));
  peer.on("connection", (dc) => dc.on("open", () => onConnect(wrapPeerConn(dc))));
  peer.on("error", (e) => onStatus("error", e.type === "unavailable-id" ? "That room code is taken. Try again." : `Connection problem (${e.type}).`));
  peer.on("disconnected", () => { try { peer.reconnect(); } catch { /* ignore */ } });
  return { destroy: () => peer.destroy() };
}

function clientConnect(code, onStatus) {
  return new Promise((resolve, reject) => {
    if (isLocalNet()) {
      const bc = new BroadcastChannel(PREFIX + code);
      const me = "c" + Math.random().toString(36).slice(2);
      const msgFns = [], closeFns = [];
      const t = setTimeout(() => reject(new Error("No room with that code is open right now.")), 4000);
      bc.onmessage = (e) => {
        const { to, kind, msg } = e.data; if (to !== me) return;
        if (kind === "open") { clearTimeout(t); resolve({ send: (m) => bc.postMessage({ from: me, to: "host", msg: m }), onMessage: (f) => msgFns.push(f), onClose: (f) => closeFns.push(f), close: () => { bc.postMessage({ from: me, to: "host", kind: "close" }); bc.close(); } }); }
        else msgFns.forEach((f) => f(msg));
      };
      addEventListener("beforeunload", () => bc.postMessage({ from: me, to: "host", kind: "close" }));
      bc.postMessage({ from: me, to: "host", kind: "open" });
      return;
    }
    const peer = new window.Peer(peerOptions());
    const fail = (why) => { try { peer.destroy(); } catch { /* ignore */ } reject(new Error(why)); };
    const t = setTimeout(() => fail("Couldn't reach that room. Check the code, and make sure the host still has the game open."), 15000);
    peer.on("error", (e) => { clearTimeout(t); fail(e.type === "peer-unavailable" ? "No room with that code is open right now." : `Connection problem (${e.type}).`); });
    peer.on("open", () => {
      onStatus?.("connecting");
      const dc = peer.connect(PREFIX + code, { reliable: true, serialization: "json" });
      dc.on("open", () => {
        clearTimeout(t); const c = wrapPeerConn(dc);
        c.close = () => { dc.close(); peer.destroy(); };
        c.onClose(() => { try { peer.destroy(); } catch { /* ignore */ } }); // each reconnect makes a new peer; don't leave old ones open
        resolve(c);
      });
    });
  });
}

// Browsers slow timers in background tabs to once a second or less, which would stall reaction windows while
// the host checks another app. Timers in a worker keep running, so the host ticks from one when it can.
function startTicker(fn, ms) {
  try {
    const src = `setInterval(() => postMessage(0), ${ms});`;
    const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    const w = new Worker(url); URL.revokeObjectURL(url);
    w.onmessage = fn;
    return { stop: () => w.terminate() };
  } catch {
    const id = setInterval(fn, ms);
    return { stop: () => clearInterval(id) };
  }
}

// ---------- host ----------
// Seats: [{name, token, conn|null, local:boolean, bot?:true, autopilot?:true}]. Seat 0 is the host.
// Computer players (bot seats) run here in the host's browser. A person who drops out mid-game gets a bot
// playing for them (autopilot) until they come back, if the host left that on.
export class Host {
  constructor(code, hostName, hostToken, onUpdate, onStatus, opts = {}) {
    this.code = code; this.onUpdate = onUpdate; this.rules = opts.rules || null;
    this.seats = [{ name: hostName, token: hostToken, conn: null, local: true }];
    this.settings = { reactSeconds: 6, botsFill: true };
    this.bots = null;
    this.game = null; this.lastSent = new Map();
    this.transport = hostTransport(code, (conn) => this.accept(conn), onStatus);
    this.timer = startTicker(() => this.tickNow(), 250);
    // When the host comes back to the tab, catch up at once.
    this.onVisible = () => { if (!document.hidden) this.tickNow(); };
    document.addEventListener("visibilitychange", this.onVisible);
  }
  accept(conn) {
    const seatOf = () => this.seats.findIndex((x) => x.conn === conn);
    conn.onMessage((m) => {
      if (!m || typeof m !== "object") return;
      let seat = seatOf();
      if (m.t === "hello") {
        const name = String(m.name || "Monkey").slice(0, 16).trim() || "Monkey";
        const token = String(m.token || "");
        seat = this.seats.findIndex((s) => s.token && s.token === token);
        if (seat < 0) {
          if (this.game) return conn.send({ t: "err", msg: "This game already started. Ask the host to start a new one." , fatal: true });
          if (this.seats.length >= MAX_PLAYERS) return conn.send({ t: "err", msg: "This room is full (6 players).", fatal: true });
          seat = this.seats.push({ name, token, conn }) - 1;
        } else {
          const old = this.seats[seat].conn; if (old && old !== conn) old.send({ t: "err", msg: "You joined from another tab.", fatal: true });
          const st = this.seats[seat];
          st.conn = conn; st.goneAt = null; if (!this.game) st.name = name;
          if (this.game) {
            if (st.autopilot) { st.autopilot = false; addNote(this.game, `${st.name} is back and takes over from the computer.`); }
            setConnected(this.game, seat, true);
          }
        }
        this.lastSent.delete(seat);
        this.broadcast(true);
      } else if (m.t === "act" && seat >= 0) this.handleAct(seat, m.a);
    });
    conn.onClose(() => {
      const seat = seatOf(); if (seat < 0) return;
      this.seats[seat].conn = null; this.seats[seat].goneAt = Date.now();
      if (!this.game) this.seats.splice(seat, 1);
      else setConnected(this.game, seat, false);
      this.broadcast(true);
    });
  }
  handleAct(seat, a) {
    if (!a || typeof a !== "object") return;
    if (a.type === "rename" && !this.game) { this.seats[seat].name = String(a.name || "").slice(0, 16).trim() || this.seats[seat].name; return this.broadcast(true); }
    if (seat === 0 && a.type === "settings" && !this.game) {
      const r = +a.reactSeconds; if ([3, 6, 10, 15].includes(r)) this.settings.reactSeconds = r;
      if (typeof a.botsFill === "boolean") this.settings.botsFill = a.botsFill;
      return this.broadcast(true);
    }
    if (seat === 0 && a.type === "addBot" && !this.game) { this.addBot(); return this.broadcast(true); }
    if (seat === 0 && a.type === "start") return this.start();
    if (seat === 0 && a.type === "kick" && !this.game && Number.isInteger(a.seat) && a.seat > 0 && this.seats[a.seat]) {
      const s = this.seats[a.seat]; s.conn?.send({ t: "err", msg: "The host removed you from the room.", fatal: true });
      const c = s.conn; setTimeout(() => c?.close?.(), 500);
      this.seats.splice(a.seat, 1); return this.broadcast(true);
    }
    if (!this.game) return;
    let err;
    try { err = act(this.game, seat, a); } catch (e) { console.error("Game error", e); err = "Something went wrong with that move."; }
    if (err) this.sendTo(seat, { t: "err", msg: err });
    this.broadcast();
  }
  addBot() {
    if (this.seats.length >= MAX_PLAYERS) return false;
    const taken = new Set(this.seats.map((s) => s.name.toLowerCase()));
    const free = BOT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
    const name = free.length ? free[Math.floor(Math.random() * free.length)] : `Bot ${this.seats.length}`;
    this.seats.push({ name, token: null, conn: null, bot: true });
    return true;
  }
  start() {
    const seats = this.seats.filter((s) => s.local || s.conn || s.bot);
    if (seats.length < 2) return this.sendTo(0, { t: "err", msg: "You need at least 2 players. Add a computer player to play solo." });
    this.seats = seats;
    seats.forEach((s) => { s.autopilot = false; s.goneAt = null; });
    this.bots = new BotDriver();
    const deck = +new URLSearchParams(location.search).get("deck") || 0;
    this.game = createGame(seats.map((s) => s.name), { settings: { reactSeconds: this.settings.reactSeconds }, bananaDeckSize: deck, rules: this.rules || undefined });
    this.lastSent.clear();
    this.broadcast(true);
  }
  newGame() { this.game = null; this.bots = null; this.seats = this.seats.filter((s) => s.local || s.conn || s.bot); this.seats.forEach((s) => { s.autopilot = false; }); this.lastSent.clear(); this.broadcast(true); }
  tickNow() {
    if (!this.game || this.game.over) return;
    try { tick(this.game); } catch (e) { console.error("Game error", e); }
    this.autopilot();
    if (this.bots) {
      const botSeats = this.seats.map((s, i) => (s.bot || s.autopilot ? i : -1)).filter((i) => i >= 0);
      try { this.bots.step(this.game, botSeats, Date.now(), (seat, a) => act(this.game, seat, a)); } catch (e) { console.error("Bot error", e); }
    }
    this.broadcast();
  }
  // A person who has been gone a while gets a computer player in their seat (before the engine starts skipping their turns).
  autopilot() {
    if (!this.settings.botsFill) return;
    const g = this.game, now = Date.now(), wait = Math.max(5, (g.settings.awaySeconds || 20) - 5) * 1000;
    this.seats.forEach((s, i) => {
      if (s.local || s.bot || s.conn || s.autopilot || !s.goneAt || now - s.goneAt < wait) return;
      s.autopilot = true;
      setConnected(g, i, true);
      addNote(g, `${s.name} dropped out, so the computer plays for them until they're back.`);
    });
  }
  // House rules are only sent with the lobby and with forced updates (game start, someone (re)joining), not with every move.
  lobby(withRules = true) { return { code: this.code, settings: this.settings, rules: withRules ? this.rules || undefined : undefined, hasRules: !!this.rules, rulesName: this.rules?.name, players: this.seats.map((s) => ({ name: s.name, connected: !!(s.local || s.conn || s.bot || s.autopilot), bot: s.bot ? true : undefined, autopilot: s.autopilot ? true : undefined })) }; }
  payload(seat, force) { return this.game ? { t: "view", view: viewFor(this.game, seat), lobby: this.lobby(!!force) } : { t: "lobby", lobby: this.lobby(), you: seat }; }
  sendTo(seat, msg) { const s = this.seats[seat]; if (!s || s.bot) return; if (s.local) this.onUpdate(msg); else s.conn?.send(msg); }
  broadcast(force) {
    const v = this.game ? this.game.version : -1;
    this.seats.forEach((s, i) => {
      if (s.bot || (!s.local && !s.conn)) return;
      const key = this.game ? `${v}` : JSON.stringify(this.lobby()) + i;
      // Views carry countdowns, so resend every 2s while a timer runs to keep clocks in step.
      const last = this.lastSent.get(i);
      const timing = this.game && (this.game.window || this.game.prompts.length);
      if (!force && last && last.key === key && (!timing || Date.now() - last.at < 2000)) return;
      this.lastSent.set(i, { key, at: Date.now() });
      this.sendTo(i, this.payload(i, force || !last));
    });
  }
  // The host's own actions go through the same path as everyone else's.
  send(msg) { if (msg.t === "act") this.handleAct(0, msg.a); }
  destroy() { this.timer.stop(); document.removeEventListener("visibilitychange", this.onVisible); this.transport.destroy(); }
}

// ---------- client ----------
export class Client {
  constructor(code, name, token, onUpdate, onStatus) {
    this.code = code; this.name = name; this.token = token; this.onUpdate = onUpdate; this.onStatus = onStatus;
    this.closed = false; this.connect(0);
  }
  async connect(attempt) {
    this.onStatus(attempt ? "reconnecting" : "connecting");
    try {
      this.conn = await clientConnect(this.code, this.onStatus);
      if (this.closed) return this.conn.close?.();
      attempt = 0; // a later drop gets the full set of retries again
      this.onStatus("open");
      this.conn.onMessage((m) => { if (m?.t === "err" && m.fatal) { this.closed = true; } this.onUpdate(m); });
      this.conn.onClose(() => { if (!this.closed) { this.onStatus("lost"); setTimeout(() => this.connect(attempt + 1), 1500); } });
      this.conn.send({ t: "hello", name: this.name, token: this.token });
    } catch (e) {
      if (this.closed) return;
      if (attempt < 4) setTimeout(() => this.connect(attempt + 1), 2000);
      else this.onStatus("failed", e.message);
    }
  }
  send(msg) { this.conn?.send(msg); }
  destroy() { this.closed = true; this.conn?.close?.(); }
}
