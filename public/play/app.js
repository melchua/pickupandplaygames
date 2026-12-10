// Bananarchy online: screens and input. Talks to the host through net.js; never changes game state itself.
import { compileRules, OFFICIAL_RULES } from "./engine.js";
import { cardSvg } from "./cardart.js";
import { Host, Client, newCode, MAX_PLAYERS } from "./net.js";
import { play, soundOn, setSound } from "./sfx.js";

const $app = document.getElementById("app");
const $toast = document.getElementById("toast");
// Card rules in use: the official ones, or the host's draft from the card editor (sent in the lobby).
const OFFICIAL = compileRules(OFFICIAL_RULES);
let R = OFFICIAL, rulesJSON = "";
function applyRules(raw) {
  const j = raw ? JSON.stringify(raw) : "";
  if (j === rulesJSON) return;
  try { R = raw ? compileRules(raw) : OFFICIAL; rulesJSON = j; } catch (e) { toast("These house rules have a problem: " + e.message); }
}
const HOUSE_KEY = "bn-house-rules";
function houseRules() { try { const h = JSON.parse(localStorage.getItem(HOUSE_KEY) || "null"); return h?.on && h.rules ? h : null; } catch { return null; } }
const IMG = (k) => { const d = R.defs[k]; return esc(d && !d.art ? cardSvg(d) : `/play/cards/${d?.art || k}.webp`); };
const bananaImg = (b) => IMG(b.rotten ? "banana-rotten" : "banana-" + b.v);
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const params = new URLSearchParams(location.search);
const netQuery = (params.get("net") === "local" ? "&net=local" : "") + (params.get("deck") ? "&deck=" + (+params.get("deck") || 0) : "");

const S = {
  screen: "home", name: store.get("bn-name") || "", code: (params.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, ""),
  net: null, isHost: false, status: "", statusMsg: "", lobby: null, you: 0, view: null, receivedAt: 0,
  sel: null,          // targeting: {cid, k, steps, i, t}
  detail: null,       // card id shown in the detail sheet
  sheet: null,        // "log" | "help" | "special-stash" | "special-refill"
  refillPick: [], promptPick: null, lastLog: 0,
};

function toast(msg) {
  $toast.textContent = msg; $toast.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => $toast.classList.remove("show"), 2600);
}
// Per-tab token, so a reload rejoins the same seat but two tabs are two players.
function tokenFor(code) {
  const key = "bn-token-" + code; let t = null;
  try { t = sessionStorage.getItem(key); } catch { /* ignore */ }
  if (!t) { t = Math.random().toString(36).slice(2) + Date.now().toString(36); try { sessionStorage.setItem(key, t); } catch { /* ignore */ } }
  return t;
}
function send(a) { S.net?.send({ t: "act", a }); }

// ---------- networking glue ----------
function onMessage(m) {
  if (!m) return;
  if (m.t === "err") { toast(m.msg); if (m.fatal) { S.statusMsg = m.msg; S.status = "failed"; render(); } return; }
  // Rules travel with the lobby and with forced updates only; a view without them keeps the rules we have.
  if (m.lobby && (m.lobby.rules || !m.lobby.hasRules)) applyRules(m.lobby.rules);
  if (m.t === "lobby") { S.lobby = m.lobby; S.you = m.you; S.view = null; S.sel = null; S.screen = "lobby"; render(); return; }
  if (m.t === "view") {
    const prev = S.view; S.lobby = m.lobby; S.view = m.view; S.you = m.view.you; S.receivedAt = performance.now(); S.screen = m.view.over ? "over" : "game";
    // drop targeting if the card can't be played any more
    if (S.sel && !m.view.hand.some((h) => h.id === S.sel.cid && h.playable)) { S.sel = null; toast("Too slow! That card can't be played right now."); }
    if (S.detail && !m.view.hand.some((h) => h.id === S.detail)) S.detail = null;
    if (prev?.prompts?.[0]?.id !== m.view.prompts?.[0]?.id) S.promptPick = null;
    render();
    const fresh = m.view.log.filter((l) => l.i > S.lastLog); S.lastLog = m.view.log.at(-1)?.i ?? S.lastLog;
    if (prev && fresh.length && navigator.vibrate && fresh.some((l) => l.fx === "play")) try { navigator.vibrate(30); } catch { /* ignore */ }
    if (prev && !m.view.over) for (const l of fresh) {
      if (l.fx === "turn" && m.view.active === S.you && /starts their turn/.test(l.text)) splash("Your turn!");
      else if (l.fx === "cancel") splash((l.text.match(/cancelled by (.+?)!?$/)?.[1] || "Denied") + "!", true);
      else if (l.fx === "slip") splash("Slipped!", true);
    }
    // a choice or a chance to react needs your attention
    const v = m.view;
    if (prev && v.prompts[0] && v.prompts[0].id !== prev.prompts?.[0]?.id) play("ding");
    else if (prev && v.window?.canReact && !(prev.window?.canReact && prev.window.kind === v.window.kind)) play("ding");
  }
}
function onStatus(st, msg) {
  S.status = st; S.statusMsg = msg || "";
  if (st === "failed") toast(msg || "Couldn't connect.");
  if (st === "error") toast(msg);
  render();
}
function createRoom(bots = 0) {
  if (!saveName()) return;
  const code = newCode(); S.code = code; S.isHost = true;
  history.replaceState(null, "", `?room=${code}${netQuery}`);
  S.net = new Host(code, S.name, tokenFor(code), onMessage, onStatus, { rules: houseRules()?.rules || null });
  for (let i = 0; i < bots; i++) S.net.addBot();
  S.net.broadcast(true);
}
function joinRoom() {
  if (!saveName()) return;
  const code = (document.getElementById("code")?.value || S.code).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 4) return toast("Type the room code your friend sent you.");
  S.code = code; S.isHost = false;
  history.replaceState(null, "", `?room=${code}${netQuery}`);
  S.screen = "joining"; render();
  S.net?.destroy();
  S.net = new Client(code, S.name, tokenFor(code), onMessage, onStatus);
}
function saveName() {
  const v = (document.getElementById("name")?.value || "").trim().slice(0, 16);
  if (!v) { toast("Pick a monkey name first."); return false; }
  S.name = v; store.set("bn-name", v); return true;
}
function leave() {
  if (S.isHost && S.view && !S.view.over && !confirmLeave()) return;
  S.net?.destroy(); S.net = null; S.view = null; S.lobby = null; S.screen = "home"; S.isHost = false;
  history.replaceState(null, "", location.pathname + (netQuery ? "?" + netQuery.slice(1) : ""));
  render();
}
function confirmLeave() { return window.confirm("You're the host. Leaving ends the game for everyone. Leave anyway?"); }
addEventListener("beforeunload", (e) => { if (S.isHost && S.lobby) { e.preventDefault(); e.returnValue = ""; } });

// ---------- view helpers ----------
const V = () => S.view;
const pn = (i) => (i === S.you ? "You" : V().players[i]?.name ?? "?");
const pnPoss = (i) => (i === S.you ? "your" : `${V().players[i]?.name}'s`);
function pseudoState(v) {
  return {
    players: v.players.map((p, i) => ({ bananas: p.bananas, hand: i === v.you ? v.hand.map((h) => h.id) : new Array(p.handCount).fill(0) })),
    window: v.window ? { kind: v.window.kind, moved: v.window.moved || [] } : null,
  };
}
function bananaById(id) { for (const [i, p] of V().players.entries()) { const b = p.bananas.find((x) => x.id === id); if (b) return { b, owner: i }; } return null; }
function bLabel(b) { return b.rotten ? "rotten (-1)" : b.v === 0 ? "unripe (0)" : `${b.v} point${b.v > 1 ? "s" : ""}`; }

// What the current targeting step allows.
function selOptions() {
  if (!S.sel) return null;
  const st = S.sel.steps[S.sel.i]; if (!st) return null;
  if (st.kind === "dir") return { kind: "dir", opts: ["left", "right"], label: st.label };
  return { kind: st.kind, label: st.label, opts: st.opts(pseudoState(V()), S.you, S.sel.t, S.sel.cid) };
}
function startPlay(cid) {
  const h = V().hand.find((x) => x.id === cid); if (!h?.playable) return;
  S.detail = null;
  const steps = R.targets[h.k] || [];
  if (!steps.length) { send({ type: "play", card: cid, targets: {} }); render(); return; }
  S.sel = { cid, k: h.k, steps, i: 0, t: {} };
  advanceSel(); render();
}
function advanceSel() {
  while (S.sel) {
    const o = selOptions();
    if (!o) { send({ type: "play", card: S.sel.cid, targets: S.sel.t }); S.sel = null; return; }
    if (o.kind !== "dir" && !o.opts.length) {
      if (S.sel.steps[S.sel.i].optional) { S.sel.i++; continue; }
      toast("There's nothing you can target with that card right now."); S.sel = null; return;
    }
    return;
  }
}
function choose(val) { if (!S.sel) return; const st = S.sel.steps[S.sel.i]; S.sel.t[st.key] = val; S.sel.i++; advanceSel(); render(); }

// ---------- motion ----------
// The UI re-renders with innerHTML, so animation is keyed: an element animates the first time its key
// (data-anim="effect|key", space separated) appears, and keeps its place in the animation across re-renders.
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const STAGGER = { deal: 70, fan: 80, rise: 55, pop: 35, slide: 60 };
const seen = new Map(); let seenScreen = "";
const flying = new Set();
const ak = (x) => String(x).replace(/[^\w-]/g, "_"); // safe animation key
function turnKey() { const l = V()?.log.findLast((x) => x.fx === "turn"); return l ? ak(l.i) : 0; }
function snapshot() {
  const r = (el) => el.getBoundingClientRect();
  const snap = { had: !!document.querySelector(".game"), b: new Map(), hand: new Map(), who: new Map(), top: document.querySelector(".stack .sc.top")?.dataset.uid };
  document.querySelectorAll("[data-bid]").forEach((el) => snap.b.set(el.dataset.bid, { r: r(el.querySelector("img")), o: el.dataset.owner, src: el.querySelector("img").src, stashed: el.classList.contains("stashed") }));
  document.querySelectorAll(".hand .hc").forEach((el) => snap.hand.set(el.dataset.c, r(el.querySelector("img"))));
  document.querySelectorAll("[data-who]").forEach((el) => snap.who.set(el.dataset.who, r(el)));
  return snap;
}
function motion(before) {
  if (seenScreen !== S.screen) { seen.clear(); seenScreen = S.screen; if (S.screen === "over") rain(); }
  const now = performance.now(), live = new Set(), counts = {}, still = reduced();
  document.querySelectorAll("[data-anim]").forEach((el) => {
    let hit = null;
    for (const tok of el.dataset.anim.split(" ")) {
      live.add(tok);
      let rec = seen.get(tok);
      if (!rec) {
        const fx = tok.split("|")[0]; const n = (counts[fx] = (counts[fx] ?? -1) + 1); rec = { t: now, d: (STAGGER[fx] || 0) * n }; seen.set(tok, rec);
        if (fx === "deal" && n < 6) play("deal", rec.d / 1000);
        else if (tok.startsWith("pop|pl") || (fx === "fan" && n < 5)) play("pop", rec.d / 1000);
      }
      if (!hit && now - rec.t < rec.d + 800) hit = [tok.split("|")[0], rec];
    }
    if (hit && !still) { el.classList.add("in", hit[0]); el.style.animationDelay = `${Math.round(hit[1].d - (now - hit[1].t))}ms`; }
  });
  for (const k of seen.keys()) if (!live.has(k)) seen.delete(k);
  if (!before?.had || !document.querySelector(".game") || still) return hideFlying();
  const v = V(), pile = document.querySelector('[data-pile="banana"] img')?.getBoundingClientRect();
  // bananas: fly between players, fly in from the pile, poof when they leave the game
  document.querySelectorAll("[data-bid]").forEach((el) => {
    const o = before.b.get(el.dataset.bid), img = el.querySelector("img");
    if (o && o.o !== el.dataset.owner) fly(el, img, o.r, { arc: 70, spin: 360, sound: "whoosh" });
    else if (!o && pile) fly(el, img, pile, { arc: 50, spin: 180, sound: "pop", soundAtEnd: true });
  });
  for (const [id, o] of before.b) if (!document.querySelector(`[data-bid="${CSS.escape(id)}"]`)) { poof(o); play("splat"); }
  // a newly played card flies from the hand (or the player's box) onto the table
  const top = v.stack.at(-1), topEl = document.querySelector(".stack .sc.top");
  if (top && topEl && String(top.uid) !== before.top) {
    const from = top.by === S.you ? before.hand.get(String(top.card)) : before.who.get(String(top.by));
    if (!from) play("slap");
    if (from) { topEl.classList.remove("in", "slam"); fly(topEl, topEl.querySelector("img"), from, { arc: 40, spin: -20, land: true, sound: "slap", soundAtEnd: true }); }
  }
  hideFlying();
}
function hideFlying() { for (const k of flying) document.querySelectorAll(`[data-fkey="${CSS.escape(k)}"]`).forEach((e) => { e.style.visibility = "hidden"; }); }
function fly(el, img, from, { arc = 60, spin = 0, land = false, sound = "", soundAtEnd = false } = {}) {
  const to = img.getBoundingClientRect(); if (!to.width || !from.width) return;
  const key = el.dataset.fkey; if (!key || flying.has(key)) return;
  const f = img.cloneNode(); f.className = "flyer"; f.removeAttribute("style");
  Object.assign(f.style, { left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px" });
  document.body.appendChild(f);
  flying.add(key); el.style.visibility = "hidden";
  const dx = from.left - to.left, dy = from.top - to.top, sc = from.width / to.width;
  const dist = Math.hypot(dx, dy), ms = Math.min(850, 380 + dist * 0.9);
  if (sound) play(sound, soundAtEnd ? (ms * (land ? 0.85 : 0.9)) / 1000 : 0);
  const frames = [
    { transform: `translate(${dx}px,${dy}px) scale(${sc})`, offset: 0 },
    { transform: `translate(${dx / 2}px,${dy / 2 - arc}px) scale(${Math.max(sc, 1) * 1.35}) rotate(${spin / 2}deg)`, offset: 0.5 },
    land ? { transform: "scale(1.12) rotate(-3deg)", offset: 0.85 } : { transform: "scale(1.15)", offset: 0.9 },
    { transform: "none", offset: 1 },
  ];
  const done = () => { f.remove(); flying.delete(key); document.querySelectorAll(`[data-fkey="${CSS.escape(key)}"]`).forEach((e) => { e.style.visibility = ""; }); };
  const a = f.animate(frames, { duration: ms, easing: "cubic-bezier(.45,.05,.35,1)" });
  a.onfinish = done; a.oncancel = done; setTimeout(done, ms + 400);
}
function poof(o) {
  const f = document.createElement("img"); f.src = o.src; f.className = "poof"; f.alt = "";
  Object.assign(f.style, { left: o.r.left + "px", top: o.r.top + "px", width: o.r.width + "px" });
  document.body.appendChild(f);
  const a = f.animate([{ transform: "none", opacity: 1 }, { transform: "scale(1.8) rotate(25deg)", opacity: 0.9, offset: 0.4 }, { transform: "translateY(30px) scale(.2) rotate(90deg)", opacity: 0 }], { duration: 650, easing: "ease-in" });
  a.onfinish = () => f.remove(); setTimeout(() => f.remove(), 1200);
}
function splash(text, pink = false) {
  if (reduced()) return;
  document.querySelector(".splash")?.remove();
  const d = document.createElement("div"); d.className = "splash" + (pink ? " pink" : ""); d.setAttribute("aria-hidden", "true");
  const b = document.createElement("b"); b.textContent = text; d.appendChild(b); document.body.appendChild(d);
  setTimeout(() => d.remove(), 1400);
  play(pink ? "denied" : "turn");
}
function rain() {
  if (reduced()) return;
  const r = document.createElement("div"); r.className = "rain"; r.setAttribute("aria-hidden", "true");
  const kinds = ["banana-1", "banana-1", "banana-2", "banana-3", "banana-1", "banana-2"];
  r.innerHTML = Array.from({ length: 28 }, (_, i) => `<img src="${IMG(kinds[i % kinds.length])}" alt="" style="left:${Math.random() * 96}%;animation-duration:${2.4 + Math.random() * 2.6}s;animation-delay:${Math.random() * 1.8}s;--spin:${(Math.random() < 0.5 ? -1 : 1) * (180 + Math.random() * 540)}deg">`).join("");
  document.body.appendChild(r); setTimeout(() => r.remove(), 7500);
  play("win");
}

// Phones dim and sleep during a 30-minute game, which drops the connection (and stops the game if it's the host).
// Ask the browser to keep the screen on while a game or the host's lobby is showing.
let wake = null, wakeBusy = false;
function keepAwake() {
  const want = S.screen === "game" || (S.isHost && S.screen === "lobby");
  if (wakeBusy || !navigator.wakeLock) return;
  if (want && !wake && !document.hidden) {
    wakeBusy = true;
    navigator.wakeLock.request("screen").then((w) => { wake = w; w.addEventListener("release", () => { wake = null; }); }, () => {}).finally(() => { wakeBusy = false; });
  } else if (!want && wake) { wake.release().catch(() => {}); wake = null; }
}
document.addEventListener("visibilitychange", keepAwake);

// ---------- rendering ----------
function render() {
  const before = S.screen === "game" ? snapshot() : null;
  document.body.dataset.screen = S.screen;
  const keepHand = document.querySelector(".hand")?.scrollLeft ?? 0;
  const keepOpps = document.querySelector(".opps")?.scrollLeft ?? 0;
  const keepBoard = document.querySelector(".board")?.scrollTop ?? 0;
  if (S.screen === "home") $app.innerHTML = homeHTML();
  else if (S.screen === "joining") $app.innerHTML = joiningHTML();
  else if (S.screen === "lobby") $app.innerHTML = lobbyHTML();
  else if (S.screen === "game") $app.innerHTML = gameHTML();
  else if (S.screen === "over") $app.innerHTML = overHTML();
  $app.insertAdjacentHTML("beforeend", sheetHTML());
  const h = document.querySelector(".hand"); if (h) h.scrollLeft = keepHand;
  const o = document.querySelector(".opps"); if (o) o.scrollLeft = keepOpps;
  const bd = document.querySelector(".board"); if (bd) bd.scrollTop = keepBoard;
  updateTimers();
  motion(before);
  keepAwake();
  if (S.sel && selOptions()?.kind === "hand" && S.scrolledFor !== S.sel.cid + S.sel.i) {
    S.scrolledFor = S.sel.cid + S.sel.i;
    document.querySelector(".hand .hc.pickable")?.scrollIntoView({ behavior: "smooth", block: "end", inline: "nearest" });
  }
}

function homeHTML() {
  const joining = !!S.code;
  return `
  <div class="hero">
    <img class="logo" src="/play/wordmark.webp" alt="Bananarchy">
    <p>The card game where you never wait your turn. 2 to 6 players, about 30 minutes.</p>
    <div class="cardstrip">${["steal", "yoink", "gorilla", "smash", "denied"].map((k, i) => `<img src="${IMG(k)}" alt="" style="--r:${(i - 2) * 5}deg" data-anim="fan|strip${i}">`).join("")}</div>
  </div>
  ${houseRules() ? `<div class="panel house" data-anim="rise|house"><b>Your draft card rules are on.</b> Rooms you create here use them. <a href="/play/admin">Edit</a> · <button class="linkish" data-act="houseoff">Turn off</button></div>` : ""}
  <div class="panel" data-anim="rise|home-panel">
    <div class="field"><label for="name">Your monkey name</label><input id="name" maxlength="16" autocomplete="nickname" placeholder="e.g. Capuchin Mel" value="${esc(S.name)}"></div>
    ${joining ? `
      <div class="field"><label for="code">Room code</label><input id="code" value="${esc(S.code)}" maxlength="6" autocapitalize="characters"></div>
      <button class="btn primary big" style="width:100%" data-act="join">Join the game</button>
      <p class="or">or</p>
      <button class="btn ghost" style="width:100%" data-act="create">Start a new room instead</button>` : `
      <button class="btn primary big" style="width:100%" data-act="create">Create a room</button>
      <button class="btn" style="width:100%;margin-top:10px" data-act="solo">🤖 Play against the computer</button>
      <p class="or">or join a friend</p>
      <div class="row"><input id="code" class="field" style="flex:1;font:inherit;font-size:17px;padding:10px 12px;border:2px solid var(--ink);border-radius:10px;margin:0;text-transform:uppercase" placeholder="Room code" maxlength="6"><button class="btn" data-act="join">Join</button></div>`}
    <p class="note" style="margin-top:14px">No accounts. The person who creates the room keeps the page open while you play, because their browser runs the game.</p>
    <div class="row split"><button class="linkish" data-act="help">How to play</button><button class="linkish" data-act="sound">${soundOn() ? "🔊 Sound on" : "🔇 Sound off"}</button></div>
  </div>`;
}
function joiningHTML() {
  const failed = S.status === "failed";
  return `<div class="hero"><img class="logo" src="/play/wordmark.webp" alt="Bananarchy"></div>
  <div class="panel" style="text-align:center" data-anim="rise|join-panel">
    <h2>${failed ? "Couldn't join" : "Joining room " + esc(S.code) + "…"}</h2>
    <p class="note">${failed ? esc(S.statusMsg) : "Swinging over to your friend's table."}</p>
    ${failed ? `<div class="row" style="justify-content:center;margin-top:10px"><button class="btn primary" data-act="join">Try again</button><button class="btn" data-act="leave">Back</button></div>` : ""}
  </div>`;
}
function lobbyHTML() {
  const L = S.lobby; const link = `${location.origin}${location.pathname}?room=${L.code}${netQuery}`;
  const n = L.players.length;
  return `<div class="hero" style="padding-top:16px"><img class="logo" src="/play/wordmark.webp" alt="Bananarchy" style="width:min(220px,60vw)"></div>
  <div class="panel" data-anim="rise|lobby-panel">
    <div class="row split"><h2>Room</h2><button class="btn small ghost" data-act="leave">Leave</button></div>
    <div class="code" data-anim="stamp|code" aria-label="${esc(L.code)}">${[...L.code].map((c, i) => `<span style="--i:${i}">${esc(c)}</span>`).join("")}</div>
    <div class="row" style="margin:12px 0 4px">
      <button class="btn primary" data-act="share" data-link="${esc(link)}">Invite friends</button>
      <button class="btn" data-act="copy" data-link="${esc(link)}">Copy link</button>
    </div>
    <p class="note">Send the link (or the code) to 1 to 5 friends. It works on phones.</p>
    ${L.rules ? `<p class="note house"><b>House rules:</b> this room plays with ${esc(L.rulesName || "draft card rules")} from the card editor.</p>` : ""}
    <h3 style="margin-top:14px">Players (${n}/${MAX_PLAYERS})</h3>
    <ul class="plist">${L.players.map((p, i) => `<li data-anim="pop|pl${i}-${ak(p.name)}"><span class="dot ${p.connected ? "" : "off"}"></span><b>${esc(p.name)}</b>${i === S.you ? " (you)" : ""}${p.bot ? ` <span class="botmark" title="Computer player">🤖 computer</span>` : ""}<span class="tag">${i === 0 ? "host" : S.isHost ? `<button class="btn small ghost" data-act="kick" data-seat="${i}">Remove</button>` : ""}</span></li>`).join("")}</ul>
    ${S.isHost && n < MAX_PLAYERS ? `<button class="btn small" data-act="addbot" style="margin-bottom:12px">🤖 Add a computer player</button>` : ""}
    ${S.isHost ? `
      <div class="field"><label for="react">Time to react to a card</label>
        <select id="react" data-act="react">${[3, 6, 10, 15].map((s) => `<option value="${s}" ${L.settings.reactSeconds === s ? "selected" : ""}>${s} seconds${s === 6 ? " (recommended)" : ""}</option>`).join("")}</select></div>
      <label class="check"><input type="checkbox" data-act="botsfill" ${L.settings.botsFill !== false ? "checked" : ""}> If someone drops out, the computer plays for them until they're back</label>
      <button class="btn primary big" style="width:100%" data-act="start" ${n < 2 ? "disabled" : ""}>${n < 2 ? "Invite a friend or add a computer player" : `Start with ${n} players`}</button>
      <p class="note" style="margin-top:10px">Keep this tab open: your browser runs the game for everyone.</p>`
      : `<p class="note">Waiting for ${esc(L.players[0]?.name)} to start the game…</p>`}
    ${S.status === "error" ? `<p class="note" style="color:var(--danger)">${esc(S.statusMsg)}</p>` : ""}
  </div>`;
}

function chipHTML(b, ctx) {
  const o = ctx.opts, picked = ctx.picked?.includes(b.id), moved = ctx.moved?.includes(b.id);
  const pickable = o && o.includes(b.id);
  const cls = ["chip", b.stashed && "stashed", pickable && "pickable", o && !pickable && "dim", moved && "moved", picked && "picked"].filter(Boolean).join(" ");
  return `<button class="${cls}" data-bid="${esc(b.id)}" data-owner="${esc(ctx.owner)}" data-fkey="b${esc(b.id)}" data-anim="pop|c${ak(b.id)}" ${pickable ? `data-act="pickb" data-b="${esc(b.id)}"` : "disabled"} title="${esc(bLabel(b))}${b.stashed ? ", stashed" : ""}"><img src="${bananaImg(b)}" alt="${esc(bLabel(b))}${b.stashed ? " (stashed)" : ""}"></button>`;
}
function targetCtx() {
  const o = selOptions(); const v = V();
  return {
    bananaOpts: o?.kind === "banana" ? o.opts : null,
    playerOpts: o?.kind === "player" ? o.opts : null,
    handOpts: o?.kind === "hand" ? o.opts : null,
    picked: S.sel ? Object.values(S.sel.t) : [],
    moved: v.window?.kind === "yoink" ? v.window.moved : [],
  };
}
function playerBox(i, tc) {
  const v = V(), p = v.players[i], active = v.active === i, pick = tc.playerOpts?.includes(i);
  const thinking = v.waitingOn.includes(i);
  return `<div class="pbox ${active ? "active" : ""} ${pick ? "pickable" : ""} ${p.connected ? "" : "off"}" data-who="${i}" data-anim="rise|pb${i}${active ? ` wiggle|turn${turnKey()}` : ""}" ${pick ? `data-act="pickp" data-p="${i}"` : ""}>
    <div class="pname">${active ? `<span class="turn">TURN</span>` : ""}${esc(p.name)}${p.connected ? "" : " (away)"}${S.lobby?.players?.[i]?.bot ? ` <span class="botmark" title="Computer player">🤖</span>` : S.lobby?.players?.[i]?.autopilot ? ` <span class="botmark" title="The computer is playing for them until they're back">🤖 auto</span>` : ""}</div>
    <div class="meta"><span class="handcount"><img src="${IMG("monkey-back")}" alt="">×${p.handCount}</span><span>${p.bananas.length} 🍌</span>${thinking ? `<span class="thinking">choosing…</span>` : ""}</div>
    <div class="chips">${p.bananas.length ? p.bananas.map((b) => chipHTML(b, { opts: tc.bananaOpts, picked: tc.picked, moved: tc.moved, owner: i })).join("") : `<span class="empty">no bananas</span>`}</div>
  </div>`;
}

function tableStatus() {
  const v = V(), top = v.stack.at(-1), w = v.window;
  if (v.waitingOn.length) {
    const who = v.waitingOn.filter((x) => x !== S.you).map((x) => v.players[x].name);
    return { status: v.waitingOn.includes(S.you) ? "Your choice!" : `${who.join(", ")} ${who.length > 1 ? "are" : "is"} choosing…`, sub: "" };
  }
  if (w?.kind === "yoink") return { status: "Bananas changed hands!", sub: w.canReact ? "Got a Yoink? Now's the time." : "Anyone with a Yoink can grab one…", timer: true };
  if (top) {
    const d = R.defs[top.k];
    let txt = `${pn(top.by)} played ${d.name}`;
    if (d.type === "reaction" && top.on) { const t = v.stack.find((x) => x.uid === top.on); if (t) txt += ` on ${R.defs[t.k].name}`; }
    const tb = top.targets || {}, bits = [];
    if (tb.banana) { const f = bananaById(tb.banana); if (f) bits.push(`${pnPoss(f.owner)} ${bLabel(f.b)} banana`); }
    if (tb.banana2) { const f = bananaById(tb.banana2); if (f) bits.push(`${pnPoss(f.owner)} ${bLabel(f.b)} banana`); }
    if (tb.player !== undefined) bits.push(pn(tb.player));
    if (tb.dir) bits.push(tb.dir);
    return { status: txt, sub: (bits.length ? "→ " + bits.join(", ") + ". " : "") + (w?.canReact ? "You can react!" : w ? "Waiting for reactions…" : "Resolving…"), timer: !!w };
  }
  if (v.phase === "turnStart") return { status: v.active === S.you ? "Your turn!" : `${pn(v.active)}'s turn`, sub: v.active === S.you ? "Draw and play, or take a special action." : "Deciding: play or special action…" };
  return { status: v.active === S.you ? "Your turn: play cards!" : `${pn(v.active)}'s turn`, sub: v.active === S.you ? (v.actionPlayed ? "Action played. Anytime cards are still fair game." : "Play 1 Action and any Anytime cards, then end your turn.") : "Anyone can play Anytime cards. Never wait your turn!" };
}

function gameHTML() {
  const v = V(), tc = targetCtx(), me = v.players[S.you];
  const opps = v.players.map((_, i) => i).filter((i) => i !== S.you);
  // seat order starting after me, so neighbours sit at the ends
  opps.sort((a, b) => ((a - S.you + v.players.length) % v.players.length) - ((b - S.you + v.players.length) % v.players.length));
  const ts = tableStatus();
  const myTurn = v.active === S.you, w = v.window;
  const pickMe = tc.playerOpts?.includes(S.you);
  const conn = S.isHost ? "" : S.status === "open" ? "" : S.status === "failed" ? "Disconnected" : "Reconnecting…";
  const o = selOptions();
  const stack = v.stack.length ? `<div class="stack">${v.stack.map((p, i) => `<div class="sc ${i === v.stack.length - 1 ? "top" : ""} ${p.cancelled ? "cancelled" : ""}" data-uid="${esc(p.uid)}" data-fkey="s${esc(p.uid)}" data-anim="slam|st${ak(p.uid)}${p.cancelled ? ` x|cx${ak(p.uid)}` : ""}" data-act="zoom" data-k="${esc(p.k)}"><img src="${IMG(p.k)}" alt="${esc(R.defs[p.k].name)}"><span class="by">${esc(pn(p.by))}</span></div>`).join("")}</div>`
    : v.discardTop ? `<img class="discardimg" src="${IMG(v.discardTop)}" alt="Last card played: ${esc(R.defs[v.discardTop].name)}" data-act="zoom" data-k="${esc(v.discardTop)}">` : "";
  let buttons = "";
  if (!S.sel) {
    if (v.phase === "turnStart" && myTurn) buttons = `<button class="btn primary big" data-act="begin" data-anim="pop|b-begin${turnKey()}">Draw &amp; play</button><button class="btn" data-act="sheet" data-s="special" data-anim="pop|b-special${turnKey()}">Special action</button>`;
    else if (w?.canReact) buttons = `<button class="btn primary" data-act="pass" data-anim="pop|b-pass${ak(w.kind)}${ak(v.stack.at(-1)?.uid)}">Let it happen</button>`;
    else if (v.phase === "play" && myTurn && !v.stack.length && !w && !v.waitingOn.length) buttons = `<button class="btn primary" data-act="end" data-anim="pop|b-end${turnKey()}">End my turn</button>`;
  }
  // The dock sits on top of your own hand, which stays pinned to the bottom of the screen:
  // the targeting banner, and on phones the main buttons and reaction timer too.
  const timerHTML = ts.timer && w ? `<div class="timer"><i data-ms="${+w.msLeft || 0}" data-total="${(w.kind === "yoink" ? 5 : v.settings.reactSeconds) * 1000}"></i></div>` : "";
  const dock = S.sel
    ? `<div class="dock"><div class="banner" data-anim="drop|ban${ak(S.sel.cid)}"><img src="${IMG(S.sel.k)}" alt=""><span class="txt">${esc(R.defs[S.sel.k].name)}: ${esc(o?.label || "")}</span>${o?.kind === "dir" ? `<button class="btn small" data-act="pickd" data-d="left">⬅ Left</button><button class="btn small" data-act="pickd" data-d="right">Right ➡</button>` : ""}<button class="btn small" data-act="cancel">Cancel</button></div></div>`
    : buttons || timerHTML ? `<div class="dock">${timerHTML ? `<div class="dockstatus">${esc(ts.status)}${ts.sub ? ` <span>${esc(ts.sub)}</span>` : ""}</div>${timerHTML}` : ""}${buttons ? `<div class="actions">${buttons}</div>` : ""}</div>` : "";
  const reactable = new Set(w?.canReact ? v.hand.filter((h) => h.playable && R.defs[h.k].type === "reaction").map((h) => h.id) : []);
  return `<div class="game">
    <div class="topbar"><span class="title">Bananarchy</span><span class="pill">Room ${esc(S.code)}</span><span class="pill" title="Banana cards left in the pile">🍌 ${v.decks.banana}</span><span class="conn">${conn}</span><span class="spacer"></span>
      <span class="tbfull"><button class="btn small ghost" data-act="sound" aria-label="${soundOn() ? "Mute sounds" : "Turn sounds on"}" title="${soundOn() ? "Mute" : "Sound on"}">${soundOn() ? "🔊" : "🔇"}</button><button class="btn small ghost" data-act="sheet" data-s="help">Rules</button><button class="btn small ghost" data-act="leave">Leave</button></span><button class="btn small ghost tbmenu" data-act="sheet" data-s="menu" aria-label="Menu">☰</button></div>
    <div class="board">
    <div class="opps">${opps.map((i) => playerBox(i, tc)).join("")}</div>
    <div class="table">
      <div class="piles">
        <div class="pile" title="Monkey pile" data-pile="monkey"><img src="${IMG("monkey-back")}" alt="Monkey pile"><span class="n" data-anim="bump|m${ak(v.decks.monkey)}">${v.decks.monkey}</span></div>
        <div class="pile" title="Banana pile" data-pile="banana"><img src="${IMG("banana-rotten")}" alt="Banana pile"><span class="n" data-anim="bump|bp${ak(v.decks.banana)}">${v.decks.banana}</span></div>
      </div>
      <div class="center">${stack}
        <div class="status" data-anim="pop|st-${ak(ts.status)}">${esc(ts.status)}</div><div class="substatus">${esc(ts.sub)}</div>
        ${timerHTML}
        <div class="actions">${buttons}</div>
      </div>
    </div>
    <div class="ticker" data-act="sheet" data-s="log">${v.log.slice(-3).map((l) => `<div data-anim="slide|lg${ak(l.i)}">${esc(l.text)}</div>`).join("")}</div>
    </div>
    <div class="mine ${myTurn ? "active" : ""} ${pickMe ? "pbox pickable" : ""}" data-who="${S.you}" data-anim="rise|mine" ${pickMe ? `data-act="pickp" data-p="${S.you}"` : ""}>
      ${dock}
      <div class="head"><span class="who">${esc(me.name)} (you)</span>${myTurn ? `<span class="pill" style="background:var(--player);color:#fff;border-color:var(--player)">YOUR TURN</span>` : ""}<span class="spacer" style="flex:1"></span><span class="note">tap a card to read it</span></div>
      <div class="chips">${me.bananas.length ? me.bananas.map((b) => chipHTML(b, { opts: tc.bananaOpts, picked: tc.picked, moved: tc.moved, owner: S.you })).join("") : `<span class="empty">No bananas. Go steal some!</span>`}</div>
      <div class="hand">${v.hand.map((h) => {
        const pick = tc.handOpts?.includes(h.id);
        const cls = ["hc", h.playable && !S.sel && "playable", reactable.has(h.id) && "react", pick && "pickable", S.sel?.cid === h.id && "picked"].filter(Boolean).join(" ");
        return `<button class="${cls}" data-act="${pick ? "pickh" : "card"}" data-c="${esc(h.id)}" data-anim="deal|h${ak(h.id)}"><img src="${IMG(h.k)}" alt="${esc(R.defs[h.k].name)}"></button>`;
      }).join("")}</div>
    </div>
  </div>`;
}

function overHTML() {
  const v = V(), o = v.over;
  return `<div class="results">
    <div class="hero" style="padding-top:16px"><div class="crown">👑🍌</div><h1 style="font-size:36px">${esc(o.winners.map((w) => v.players[w].name).join(" & "))} ${o.winners.length > 1 ? "share the crown" : "is Monkey King"}!</h1><p>${esc(o.why)} All hail the mighty leader.</p></div>
    ${o.ranked.map((i, n) => { const p = v.players[i], sc = p.score; return `<div class="rank ${o.winners.includes(i) ? "win" : ""}" data-anim="rise|rk${i}">
      <div class="top"><span class="pos">${n + 1}</span><span class="nm">${esc(p.name)}${i === S.you ? " (you)" : ""}</span><span class="pts">${sc.total}</span></div>
      <div class="parts">${sc.parts.map((x) => `${esc(x.label)} ${x.note ? `(${esc(x.note)})` : (x.pts >= 0 ? "+" : "") + x.pts}`).join(" · ")} · ${sc.cards} banana cards, ${sc.rotten} rotten</div>
      <div class="sc">${p.bananas.map((b) => `<img src="${bananaImg(b)}" alt="${esc(bLabel(b))}">`).join("")}${(p.scoringCards || []).map((k) => `<img src="${IMG(k)}" alt="${esc(R.defs[k].name)}" style="width:60px">`).join("")}</div>
    </div>`; }).join("")}
    <div class="row" style="justify-content:center;margin:16px 0 30px">
      ${S.isHost ? `<button class="btn primary big" data-act="again">Play again</button>` : `<p class="note">Waiting for the host to start another round…</p>`}
      <button class="btn" data-act="sheet" data-s="log">Game log</button><button class="btn ghost" data-act="leave">Leave</button>
    </div></div>`;
}

// ---------- sheets ----------
function sheetHTML() {
  const html = sheetInner();
  if (!html) return "";
  const v = V(), pr = v && !v.over ? v.prompts[0] : null;
  const key = pr ? "p" + pr.id : S.detail ? "d" + S.detail : "s" + S.sheet + (S.sheet === "zoom" ? S.zoomK : "");
  return html.replace('<div class="scrim"', `<div class="scrim" data-anim="sheetup|${ak(key)}"`);
}
function sheetInner() {
  const v = V();
  // A pending choice always wins.
  const pr = v && !v.over ? v.prompts[0] : null;
  if (pr) return promptHTML(pr);
  if (S.detail && v) {
    const h = v.hand.find((x) => x.id === S.detail); if (!h) return "";
    const d = R.defs[h.k];
    return `<div class="scrim" data-act="close"><div class="sheet" data-stop>
      <img class="bigcard" src="${IMG(h.k)}" alt="${esc(d.name)}: ${esc(d.text)}">
      <p class="why">${h.playable ? "" : esc(whyNot(h))}</p>
      <div class="row" style="justify-content:center">${h.playable ? `<button class="btn primary big" data-act="play" data-c="${esc(h.id)}">Play ${esc(d.name)}</button>` : ""}<button class="btn" data-act="close">Close</button></div>
    </div></div>`;
  }
  if (S.sheet === "zoom") return `<div class="scrim" data-act="close"><div class="sheet" data-stop><img class="bigcard" src="${IMG(S.zoomK)}" alt="${esc(R.defs[S.zoomK]?.name)}"><div class="row" style="justify-content:center"><button class="btn" data-act="close">Close</button></div></div></div>`;
  if (S.sheet === "log" && v) return `<div class="scrim" data-act="close"><div class="sheet" data-stop><h3>What happened</h3><ul class="log">${[...v.log].reverse().map((l) => `<li>${esc(l.text)}</li>`).join("")}</ul><div class="row" style="justify-content:center;margin-top:10px"><button class="btn" data-act="close">Close</button></div></div></div>`;
  if (S.sheet === "help") return helpHTML();
  if (S.sheet === "menu") return `<div class="scrim" data-act="close"><div class="sheet menu" data-stop>
      <button class="btn" data-act="sound">${soundOn() ? "🔊 Sound on" : "🔇 Sound off"}</button>
      <button class="btn" data-act="sheet" data-s="help">How to play</button>
      ${v ? `<button class="btn" data-act="sheet" data-s="log">What happened</button>` : ""}
      <button class="btn danger" data-act="leave">Leave the game</button>
      <button class="btn ghost" data-act="close">Close</button>
    </div></div>`;
  if (S.sheet === "special" && v) {
    const mine = v.players[S.you].bananas.filter((b) => !b.stashed);
    return `<div class="scrim" data-act="close"><div class="sheet" data-stop>
      <h3>Special action</h3><p class="note">Instead of drawing and playing. Nobody can play cards during a special action.</p>
      <h3 style="font-size:19px;margin-top:12px">Stash a banana</h3><p class="note">Discard your whole hand, then pick one banana to stash. Stashed bananas are safe from everything. You refill to 5 and your turn ends.</p>
      <div class="opts">${mine.length ? mine.map((b) => `<button class="opt" data-act="stash" data-b="${esc(b.id)}"><img src="${bananaImg(b)}" alt="">${esc(bLabel(b))}</button>`).join("") : `<span class="note">You have no unstashed bananas.</span>`}</div>
      <h3 style="font-size:19px;margin-top:12px">Discard &amp; refill</h3><p class="note">Pick up to 5 cards to throw away, refill to 5, and end your turn.</p>
      <div class="opts">${v.hand.map((h) => `<button class="opt card ${S.refillPick.includes(h.id) ? "sel" : ""}" data-act="refillpick" data-c="${esc(h.id)}"><img src="${IMG(h.k)}" alt="${esc(R.defs[h.k].name)}"></button>`).join("")}</div>
      <div class="row" style="justify-content:center"><button class="btn primary" data-act="refill">Discard ${S.refillPick.length} &amp; refill</button><button class="btn" data-act="close">Back</button></div>
    </div></div>`;
  }
  return "";
}
function promptHTML(pr) {
  const v = V(); let opts = "";
  if (pr.kind === "banana") opts = pr.options.map((id) => { const f = bananaById(id); if (!f) return ""; return `<button class="opt ${S.promptPick === id ? "sel" : ""}" data-act="answer" data-v="${esc(id)}"><img src="${bananaImg(f.b)}" alt="">${esc(bLabel(f.b))}<span class="note">${esc(f.owner === S.you ? "yours" : v.players[f.owner].name)}</span></button>`; }).join("");
  else if (pr.kind === "hand") opts = pr.options.map((id) => { const k = v.hand.find((h) => h.id === id)?.k; return k ? `<button class="opt card" data-act="answer" data-v="${esc(id)}"><img src="${IMG(k)}" alt="${esc(R.defs[k].name)}"></button>` : ""; }).join("");
  else if (pr.kind === "card") opts = pr.options.map((id, n) => `<button class="opt card" data-act="answer" data-v="${esc(id)}"><img src="${IMG(pr.reveal?.[n] || "monkey-back")}" alt="${esc(R.defs[pr.reveal?.[n]]?.name || "card")}"></button>`).join("");
  else if (pr.kind === "player") opts = pr.options.map((i) => `<button class="opt" data-act="answer" data-v="${esc(i)}" data-num>${esc(pn(i))}</button>`).join("");
  else if (pr.kind === "dir") opts = `<button class="opt" data-act="answer" data-v="left">⬅ Left</button><button class="opt" data-act="answer" data-v="right">Right ➡</button>`;
  return `<div class="scrim"><div class="sheet"><h3>${esc(pr.label)}</h3><div class="opts">${opts}</div><p class="countdown">A random choice is made in <b data-countdown="${+pr.msLeft || 0}">${Math.ceil(pr.msLeft / 1000)}</b>s</p></div></div>`;
}
function whyNot(h) {
  const v = V(), d = R.defs[h.k];
  if (d.type === "scoring") return "Scoring cards stay in your hand and add points at the end of the game.";
  if (d.type === "reaction") return "Reaction cards are played right after someone plays a card it can answer. Watch for the blue glow.";
  if (v.phase === "turnStart") return v.active === S.you ? "Choose Draw & play (or a special action) first." : "Wait until the active player has drawn.";
  if (v.stack.length || v.window || v.waitingOn.length) return "Wait for the card in play to finish.";
  if (d.type === "action") return v.active !== S.you ? "Action cards can only be played on your own turn." : "You've already played an Action card this turn.";
  return "There's nothing to target with this card right now.";
}
function helpHTML() {
  return `<div class="scrim" data-act="close"><div class="sheet" data-stop>
    <h3>How to play</h3>
    <p><b>Goal:</b> hoard the most banana points. The game ends the moment the last Banana Card is drawn.</p>
    <div class="helpimgs"><img src="${IMG("summary-play")}" alt="Turn summary: draw, play cards, end turn"><img src="${IMG("summary-special")}" alt="Special actions: stash a banana or discard and refill"></div>
    <h3 style="font-size:19px;margin-top:12px">Playing online</h3>
    <ul class="rules">
      <li><b>Action</b> (red): only on your turn, one per turn.</li>
      <li><b>Anytime</b> (green): anyone can play them during the active player's turn, once that player has drawn.</li>
      <li><b>Reaction</b> (blue): when a card is played, everyone who can answer it gets a few seconds. Your reaction cards glow blue. Tap one to play it, or tap “Let it happen”.</li>
      <li><b>Yoink</b>: after a banana moves from one player to another, Yoink holders get a few seconds to steal it.</li>
      <li><b>Scoring</b> (orange): keep them in your hand. They count at the end.</li>
      <li>Cards resolve one at a time, newest first. Denied! can cancel any card, even another Denied!</li>
      <li>If you take too long to make a choice, a random one is made for you.</li>
      <li>Rotten bananas are −1, unripe are 0. Stashed bananas (turned sideways) are safe.</li>
    </ul>
    <p class="note">Full rulebook: <a href="/how-to-play" target="_blank" rel="noopener">pickupandplaygames.com/how-to-play</a></p>
    <div class="row" style="justify-content:center"><button class="btn" data-act="close">Close</button></div>
  </div></div>`;
}

// ---------- timers ----------
function updateTimers() {
  const el = performance.now() - S.receivedAt;
  document.querySelectorAll(".timer i").forEach((i) => { const left = Math.max(0, +i.dataset.ms - el); i.style.transform = `scaleX(${left / +i.dataset.total})`; const hurry = left > 0 && left < 1500; i.parentElement.classList.toggle("hurry", hurry);
    if (hurry && performance.now() - (S.tickAt || 0) > 320) { S.tickAt = performance.now(); play("tick"); } });
  document.querySelectorAll("[data-countdown]").forEach((b) => { b.textContent = Math.ceil(Math.max(0, +b.dataset.countdown - el) / 1000); });
}
setInterval(updateTimers, 100);

// ---------- input ----------
$app.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act]");
  if (!t) return;
  if (t.dataset.act === "close" && e.target.closest("[data-stop]") && !e.target.closest("button")) return; // clicks inside a sheet
  const a = t.dataset.act;
  if (t.tagName === "BUTTON" && a !== "sound") play("tap");
  switch (a) {
    case "sound": setSound(!soundOn()); return render();
    case "houseoff": try { const h = JSON.parse(localStorage.getItem(HOUSE_KEY)); h.on = false; localStorage.setItem(HOUSE_KEY, JSON.stringify(h)); } catch { /* ignore */ } return render();
    case "create": return createRoom();
    case "solo": return createRoom(2);
    case "addbot": return send({ type: "addBot" });
    case "join": return joinRoom();
    case "leave": return leave();
    case "help": S.sheet = "help"; return render();
    case "share": { const link = t.dataset.link; if (navigator.share) navigator.share({ title: "Play Bananarchy with me", text: `Join my Bananarchy game! Room ${S.code}`, url: link }).catch(() => {}); else copy(link); return; }
    case "copy": return copy(t.dataset.link);
    case "kick": return send({ type: "kick", seat: +t.dataset.seat });
    case "start": return send({ type: "start" });
    case "again": S.net.newGame(); return;
    case "begin": return send({ type: "begin" });
    case "end": return send({ type: "end" });
    case "pass": return send({ type: "pass" });
    case "card": S.detail = t.dataset.c; return render();
    case "play": return startPlay(t.dataset.c);
    case "cancel": S.sel = null; return render();
    case "pickb": return choose(t.dataset.b);
    case "pickp": return choose(+t.dataset.p);
    case "pickh": return choose(t.dataset.c);
    case "pickd": return choose(t.dataset.d);
    case "zoom": S.sheet = "zoom"; S.zoomK = t.dataset.k; return render();
    case "sheet": S.sheet = t.dataset.s; S.refillPick = []; return render();
    case "close": S.sheet = null; S.detail = null; return render();
    case "stash": S.sheet = null; send({ type: "special", which: "stash", banana: t.dataset.b }); return render();
    case "refillpick": { const c = t.dataset.c; S.refillPick = S.refillPick.includes(c) ? S.refillPick.filter((x) => x !== c) : S.refillPick.length < 5 ? [...S.refillPick, c] : S.refillPick; return render(); }
    case "refill": S.sheet = null; send({ type: "special", which: "refill", discard: S.refillPick }); S.refillPick = []; return render();
    case "answer": { const pr = V().prompts[0]; if (!pr) return; const val = pr.kind === "player" ? +t.dataset.v : t.dataset.v; send({ type: "answer", prompt: pr.id, value: val }); S.promptPick = val; return; }
  }
});
$app.addEventListener("change", (e) => {
  if (e.target.dataset.act === "react") send({ type: "settings", reactSeconds: +e.target.value });
  if (e.target.dataset.act === "botsfill") send({ type: "settings", botsFill: e.target.checked });
});
$app.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "code") joinRoom(); });
function copy(text) { navigator.clipboard?.writeText(text).then(() => toast("Link copied!"), () => toast(text)); }

render();
