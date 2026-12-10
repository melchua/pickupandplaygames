// Bananarchy rules engine. Runs on the host only (the room creator's browser, or Node in tests).
// Pure game logic: no DOM, no network. The host calls act() for player input and tick() on a timer,
// then sends each player viewFor(state, pid).
//
// Cards are data (rules.js): each card lists what the player targets and a recipe of building blocks
// (BLOCKS below) that run when it resolves. Blocks are generator functions: they yield prompt requests
// (a choice a player must make) and get the answer back, so a choice made by several players at once
// (Surprise Gorilla Attack) reads top to bottom. State is kept in memory on the host; it is never serialised.
import { OFFICIAL_RULES } from "./rules.js";

export const DEFAULTS = { reactSeconds: 6, promptSeconds: 40, yoinkSeconds: 5, awaySeconds: 20 };
export { OFFICIAL_RULES };

// ---------- helpers used by targeting ----------
const others = (s, me) => s.players.map((_, i) => i).filter((i) => i !== me);
const everyone = (s) => s.players.map((_, i) => i);
const unstashed = (p) => p.bananas.filter((b) => !b.stashed);
const neighbours = (s, i) => {
  const n = s.players.length;
  return [...new Set([(i + n - 1) % n, (i + 1) % n])].filter((x) => x !== i);
};
const maxUnstashed = (s, pool) => {
  const m = Math.max(0, ...pool.map((i) => unstashed(s.players[i]).length));
  return m === 0 ? [] : pool.filter((i) => unstashed(s.players[i]).length === m);
};
const bananaOwner = (s, bid) => s.players.findIndex((p) => p.bananas.some((b) => b.id === bid));
const findBanana = (s, bid) => {
  for (const p of s.players) { const b = p.bananas.find((x) => x.id === bid); if (b) return b; }
  return null;
};
const unstashedOf = (s, owners) => owners.flatMap((i) => unstashed(s.players[i]).map((b) => b.id));
const POOLS = { others: (s, me) => others(s, me), neighbours: (s, me) => neighbours(s, me), anyone: (s) => everyone(s) };

// ---------- the vocabulary (also drives the admin editor) ----------
export const VOCAB = {
  types: ["action", "anytime", "reaction", "scoring"],
  pick: { banana: "a banana", player: "a player", hand: "one of your own cards", dir: "left or right" },
  from: { banana: ["others", "neighbours", "anyone", "justMoved"], player: ["others", "anyone"] },
  only: { banana: ["notRotten", "notSameAs:", "notOwnerOf:"], player: ["hasCards", "hasBananas", "mostBananas", "notOwnerOf:"] },
  react: { answers: ["any", "monkey", "action", "anytime"], against: ["anyone", "me", "others"], then: ["cancel", "slip"] },
};
// Each block: which settings refer to targets (refs), plus its other settings, for validation and the editor.
export const BLOCK_SPECS = {
  drawBananas:           { refs: {}, opts: { count: "number" } },
  everyoneDrawsBanana:   { refs: {}, opts: { order: ["clockwise", "reverse"] } },
  drawMonkeyCards:       { refs: {}, opts: { count: "number" } },
  stealBanana:           { refs: { banana: "banana" }, opts: { from: ["others", "neighbours", "anyone"] } },
  giveBanana:            { refs: { banana: "banana", to: "player" }, opts: {} },
  swapTwoBananas:        { refs: { a: "banana", b: "banana" }, opts: {} },
  swapAllBananas:        { refs: { with: "player" }, opts: {} },
  passAllBananas:        { refs: { dir: "dir" }, opts: {} },
  handOutBananas:        { refs: { from: "player" }, opts: { to: ["everyoneElse", "theirNeighbours"], chooser: ["owner", "me"] } },
  rotBanana:             { refs: { banana: "banana" }, opts: {} },
  returnBananasToPile:   { refs: { bananas: "banana[]" }, opts: { from: ["others", "anyone"] } },
  eatBanana:             { refs: { banana: "banana" }, opts: { from: ["others", "anyone"] } },
  everyoneDiscardsBanana:{ refs: {}, opts: {} },
  grabRandomCards:       { refs: { from: "player", except: "hand?" }, opts: { count: "number" } },
  giveCard:              { refs: { card: "hand", to: "player" }, opts: {} },
  swapHands:             { refs: { with: "player" }, opts: {} },
  lookAndTakeCard:       { refs: { from: "player" }, opts: { then: ["keep", "play"] } },
};

// Turn one target spec into {key, kind, label, optional, victim, opts(state, me, sofar, playingCardId)}.
function compileTarget(t) {
  const only = t.only || [];
  const arg = (name) => only.find((o) => o.startsWith(name + ":"))?.slice(name.length + 1);
  const has = (name) => only.includes(name);
  const out = { key: t.key, kind: t.pick, label: t.label || "Choose", optional: !!t.optional, victim: t.pick !== "player" || !t.notVictim };
  if (t.pick === "banana") {
    out.opts = (s, me, sofar) => {
      if (t.from === "justMoved") return (s.window?.kind === "yoink" ? s.window.moved : []).filter((b) => { const o = bananaOwner(s, b); return o >= 0 && o !== me && !findBanana(s, b).stashed; });
      let pool = (POOLS[t.from] || POOLS.anyone)(s, me);
      const no = arg("notOwnerOf"); if (no) { const o = bananaOwner(s, sofar[no]); pool = pool.filter((i) => i !== o); }
      let ids = unstashedOf(s, pool);
      if (has("notRotten")) ids = ids.filter((id) => !findBanana(s, id).rotten);
      const ns = arg("notSameAs"); if (ns) ids = ids.filter((id) => id !== sofar[ns]);
      return ids;
    };
  } else if (t.pick === "player") {
    out.opts = (s, me, sofar) => {
      let pool = (t.from === "anyone" ? everyone(s) : others(s, me));
      const no = arg("notOwnerOf"); if (no) { const o = bananaOwner(s, sofar[no]); pool = pool.filter((i) => i !== o); }
      if (has("hasCards")) pool = pool.filter((i) => s.players[i].hand.length > 0);
      if (has("hasBananas")) pool = pool.filter((i) => unstashed(s.players[i]).length > 0);
      if (has("mostBananas")) pool = maxUnstashed(s, pool);
      return pool;
    };
  } else if (t.pick === "hand") {
    out.opts = (s, me, sofar, playing) => s.players[me].hand.filter((c) => c !== playing);
  } else out.kind = "dir";
  return out;
}

// Rules (data) -> what the engine and UI use. Throws on a recipe the engine can't run.
export function compileRules(rules) {
  const defs = {}, targets = {}, list = [];
  for (const c of rules.cards) {
    if (!c.key || defs[c.key]) throw new Error(`Card key "${c.key}" is missing or used twice.`);
    // Keys and art names end up in image URLs and HTML attributes on every player's screen, so keep them plain.
    if (!/^[\w-]{1,40}$/.test(c.key)) throw new Error(`Card key "${c.key}" can only use letters, numbers, - and _.`);
    const art = c.art === undefined ? (OFFICIAL_RULES.cards.some((o) => o.key === c.key) ? c.key : "") : /^[\w-]{1,40}$/.test(c.art) ? c.art : "";
    defs[c.key] = { ...c, name: String(c.name || c.key), type: VOCAB.types.includes(c.type) ? c.type : "action", text: String(c.text || ""), art, targets: c.targets || [], effect: c.effect || [] };
    targets[c.key] = (c.targets || []).map(compileTarget);
    for (const st of c.effect || []) if (!BLOCKS[st.do]) throw new Error(`${c.name}: unknown step "${st.do}".`);
    list.push(c.key);
  }
  return { defs, targets, list, handSize: rules.handSize || 5, bananas: rules.bananas || OFFICIAL_RULES.bananas, raw: rules };
}
let OFFICIAL = null;
const official = () => (OFFICIAL ||= compileRules(OFFICIAL_RULES));
// Kept for code that only ever uses the official cards (tests).
export const CARD_DEFS = new Proxy({}, { get: (_, k) => official().defs[k], ownKeys: () => official().list, getOwnPropertyDescriptor: (_, k) => ({ enumerable: true, configurable: true, value: official().defs[k] }) });
export const TARGETS = new Proxy({}, { get: (_, k) => official().targets[k] });

// ---------- setup ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(s, arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(s.rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

export function createGame(names, opts = {}) {
  const R = opts.rules ? (opts.rules.defs ? opts.rules : compileRules(opts.rules)) : official();
  const s = {
    R,
    rand: rng(opts.seed ?? Date.now()),
    settings: { ...DEFAULTS, ...(opts.settings || {}) },
    now: opts.now ?? Date.now(),
    cards: {}, // card id -> def key
    bananaById: {},
    players: names.map((n, i) => ({ name: n, hand: [], bananas: [], seat: i, connected: true })),
    monkeyDeck: [], monkeyDiscard: [], bananaDeck: [], bananaDiscard: [],
    active: 0, phase: "turnStart", actionPlayed: false,
    stack: [], window: null, prompts: [], tasks: [], log: [], seq: 0, over: null, version: 0,
  };
  let n = 0;
  for (const k of R.list) for (let i = 0; i < (R.defs[k].count | 0); i++) { const id = "m" + n++; s.cards[id] = k; s.monkeyDeck.push(id); }
  n = 0;
  for (const [v, c] of Object.entries(R.bananas)) for (let i = 0; i < c; i++) { const id = "b" + n++; s.bananaById[id] = { id, v: +v, rotten: true, stashed: false }; s.bananaDeck.push(id); }
  // Each player starts with a face-up Single Banana (value 1).
  for (const p of s.players) {
    const i = s.bananaDeck.findIndex((id) => s.bananaById[id].v === 1);
    if (i < 0) break;
    const [id] = s.bananaDeck.splice(i, 1);
    const b = s.bananaById[id]; b.rotten = false; p.bananas.push(b);
  }
  shuffle(s, s.monkeyDeck); shuffle(s, s.bananaDeck);
  // Testing aid: ?deck=N on the host's URL plays with a shorter banana pile (the cut cards are set aside).
  if (opts.bananaDeckSize > 0 && opts.bananaDeckSize < s.bananaDeck.length) s.bananaDeck.splice(0, s.bananaDeck.length - opts.bananaDeckSize).forEach((id) => s.bananaDiscard.push(id));
  for (let r = 0; r < R.handSize; r++) for (const p of s.players) p.hand.push(s.monkeyDeck.pop());
  s.active = opts.first ?? Math.floor(s.rand() * s.players.length);
  log(s, `${s.players[s.active].name} goes first.`);
  return s;
}

// ---------- helpers ----------
const def = (s, cid) => s.R.defs[s.cards[cid]];
const pname = (s, i) => s.players[i].name;
const bdesc = (b) => (b.rotten ? "a rotten banana" : b.v === 0 ? "an unripe banana" : `a ${b.v}-point banana`);
function log(s, text, extra = {}) { s.log.push({ i: ++s.seq, text, ...extra }); if (s.log.length > 80) s.log.shift(); }
function drawMonkey(s, pi) {
  if (!s.monkeyDeck.length) {
    if (!s.monkeyDiscard.length) return null;
    s.monkeyDeck = shuffle(s, s.monkeyDiscard); s.monkeyDiscard = [];
    log(s, "The Monkey pile ran out, so the discards were reshuffled.");
  }
  const c = s.monkeyDeck.pop(); s.players[pi].hand.push(c); return c;
}
// Draw a banana face-up. Returns false (and ends the game) when the deck is empty afterwards.
function drawBanana(s, pi) {
  if (s.over || !s.bananaDeck.length) return false;
  const b = s.bananaById[s.bananaDeck.pop()];
  b.rotten = false; b.stashed = false; s.players[pi].bananas.push(b);
  log(s, `${pname(s, pi)} drew ${bdesc(b)}.`, { fx: "draw", to: pi, banana: b.id });
  if (!s.bananaDeck.length) { endGame(s, "The last Banana Card was drawn."); return false; }
  return true;
}
function moveBanana(s, bid, to, ctx) {
  const from = bananaOwner(s, bid); if (from < 0 || from === to) return false;
  const p = s.players[from]; const i = p.bananas.findIndex((b) => b.id === bid);
  const [b] = p.bananas.splice(i, 1); s.players[to].bananas.push(b);
  if (ctx) ctx.moved.push(bid);
  return true;
}
function takeBanana(s, bid) { // remove from its owner, return the banana object
  const o = bananaOwner(s, bid); if (o < 0) return null;
  const p = s.players[o]; const i = p.bananas.findIndex((b) => b.id === bid);
  return p.bananas.splice(i, 1)[0];
}
const validBanana = (s, bid, owners) => { const o = bananaOwner(s, bid); const b = o >= 0 && findBanana(s, bid); return b && !b.stashed && (!owners || owners.includes(o)); };
function refill(s, pi) { const p = s.players[pi]; while (p.hand.length < s.R.handSize) if (!drawMonkey(s, pi)) break; }
function removeFromHand(s, pi, cid) { const h = s.players[pi].hand; const i = h.indexOf(cid); if (i < 0) return false; h.splice(i, 1); return true; }

export function scoreOf(s, pi) {
  const p = s.players[pi];
  const mine = [...new Set(p.hand.map((c) => s.cards[c]))].map((k) => s.R.defs[k]).filter((d) => d.type === "scoring" && d.score);
  const pickVal = (f, dflt) => { const d = mine.find((x) => x.score[f] !== undefined); return d ? { v: +d.score[f], d } : { v: dflt }; };
  const rot = pickVal("rottenWorth", -1), unripe = pickVal("unripeWorth", 0);
  const val = (b) => (b.rotten ? rot.v : b.v === 0 ? unripe.v : b.v);
  let base = 0; for (const b of p.bananas) base += val(b);
  const parts = [{ label: "Bananas", pts: base }];
  for (const d of mine) {
    if (d.score.bonus === "bestBanana" && p.bananas.length) { const best = Math.max(...p.bananas.map(val)); if (best > 0) parts.push({ label: d.name, pts: best }); }
    if (d.score.bonus === "bananaTypes") parts.push({ label: d.name, pts: new Set(p.bananas.map((b) => (b.rotten ? "r" : String(b.v)))).size });
  }
  if (rot.d && p.bananas.some((b) => b.rotten)) parts.push({ label: rot.d.name, pts: 0, note: `rotten count as ${rot.v}` });
  if (unripe.d && p.bananas.some((b) => !b.rotten && b.v === 0)) parts.push({ label: unripe.d.name, pts: 0, note: `unripe count as ${unripe.v}` });
  const total = parts.reduce((a, x) => a + x.pts, 0);
  return { total, parts, cards: p.bananas.length, rotten: p.bananas.filter((b) => b.rotten).length };
}
function endGame(s, why) {
  if (s.over) return;
  const scores = s.players.map((_, i) => ({ i, ...scoreOf(s, i) }));
  const ranked = [...scores].sort((a, b) => b.total - a.total || b.cards - a.cards || a.rotten - b.rotten);
  const top = ranked[0];
  const winners = ranked.filter((r) => r.total === top.total && r.cards === top.cards && r.rotten === top.rotten).map((r) => r.i);
  s.over = { why, scores, ranked: ranked.map((r) => r.i), winners };
  s.phase = "over"; s.stack = []; s.window = null; s.prompts = []; s.tasks = [];
  log(s, `${why} Game over! ${winners.map((w) => pname(s, w)).join(" & ")} ${winners.length > 1 ? "tie" : "wins"}!`, { fx: "over" });
}

// ---------- who a play is "against" ----------
function victims(s, play) {
  const d = def(s, play.card), t = play.targets || {}, out = new Set();
  for (const st of s.R.targets[d.key]) {
    const v = t[st.key]; if (v === undefined || v === null) continue;
    if (st.kind === "banana") { const o = bananaOwner(s, v); if (o >= 0) out.add(o); }
    if (st.kind === "player" && st.victim) out.add(v);
  }
  if (d.hitsEveryone) s.players.forEach((p, i) => unstashed(p).length && out.add(i));
  out.delete(play.by);
  return [...out];
}

// Can player pi play reaction card k right now, against the top of the stack?
function canReactWith(s, pi, k) {
  const w = s.window; if (!w || s.over) return false;
  const r = s.R.defs[k]?.react; if (!r) return false;
  if (w.kind === "yoink") return r.window === "yoink" && (s.R.targets[k][0]?.opts(s, pi, {}).length ?? 0) > 0;
  if (w.kind !== "react" || r.window) return false;
  const top = s.stack[s.stack.length - 1]; if (!top || top.cancelled || top.by === pi) return false;
  const tk = def(s, top.card).type;
  const ans = r.answers || "any";
  if (!(ans === "any" || (ans === "monkey" ? tk === "action" || tk === "anytime" : tk === ans))) return false;
  if (r.against === "me") return victims(s, top).includes(pi);
  if (r.against === "others") return victims(s, top).some((v) => v !== pi);
  return true;
}

// ---------- the stack & windows ----------
function openReactWindow(s) {
  const top = s.stack[s.stack.length - 1];
  s.window = { kind: "react", deadline: s.now + s.settings.reactSeconds * 1000, minUntil: s.now + 1200, eligible: [], passed: [] };
  s.window.eligible = s.players.map((_, i) => i).filter((i) => i !== top.by && s.players[i].hand.some((c) => def(s, c).type === "reaction" && canReactWith(s, i, s.cards[c])));
}
function openYoinkWindow(s, moved) {
  s.window = { kind: "yoink", moved, deadline: 0, passed: [], eligible: [] };
  const eligible = s.players.map((_, i) => i).filter((i) => s.players[i].hand.some((c) => s.R.defs[s.cards[c]].react?.window === "yoink" && canReactWith(s, i, s.cards[c])));
  if (!eligible.length) { s.window = null; return false; }
  Object.assign(s.window, { deadline: s.now + s.settings.yoinkSeconds * 1000, minUntil: s.now + 1200, eligible });
  return true;
}
function windowDone(s) {
  const w = s.window; if (!w) return true;
  if (s.now >= w.deadline) return true;
  if (s.now < w.minUntil) return false;
  return w.eligible.every((i) => w.passed.includes(i) || !s.players[i].connected);
}

// Push a played card onto the stack (the card has already left the player's hand).
function pushPlay(s, play) {
  play.uid = ++s.seq;
  s.stack.push(play);
  const d = def(s, play.card);
  log(s, `${pname(s, play.by)} played ${d.name}${describeTargets(s, play)}.`, { fx: "play", card: play.card, by: play.by });
  openReactWindow(s);
}
function describeTargets(s, play) {
  const t = play.targets || {}, bits = [];
  if (t.banana) { const o = bananaOwner(s, t.banana); const b = findBanana(s, t.banana); if (b) bits.push(`${o === play.by ? "their" : pname(s, o) + "'s"} ${b.rotten ? "rotten" : b.v === 0 ? "unripe" : b.v + "-point"} banana`); }
  if (t.banana2) { const o = bananaOwner(s, t.banana2); const b = findBanana(s, t.banana2); if (b) bits.push(`${pname(s, o)}'s ${b.rotten ? "rotten" : b.v === 0 ? "unripe" : b.v + "-point"} banana`); }
  if (t.player !== undefined) bits.push(pname(s, t.player));
  if (t.dir) bits.push(t.dir);
  if (def(s, play.card).react?.window || def(s, play.card).type !== "reaction") return bits.length ? ` (${bits.join(", ")})` : "";
  const target = s.stack.find((p) => p.uid === play.on);
  return target ? ` on ${def(s, target.card).name}` : "";
}

// Advance the game until it needs input. Called after every act() and tick().
function run(s) {
  for (let guard = 0; guard < 200 && !s.over; guard++) {
    if (s.prompts.length) return; // waiting for someone to choose
    if (s.tasks.length) { stepTask(s); continue; }
    if (s.window) {
      if (!windowDone(s)) return;
      const w = s.window; s.window = null;
      if (w.kind === "yoink") continue;
      // reaction window closed: resolve the top of the stack
    }
    if (!s.stack.length) return;
    const play = s.stack.pop();
    const k = s.cards[play.card], d = s.R.defs[k];
    s.monkeyDiscard.push(play.card);
    if (play.cancelled) continue; // already announced when the reaction resolved
    if (d.type === "reaction" && !d.react?.window) {
      const target = s.stack.find((p) => p.uid === play.on);
      if (target && !target.cancelled) {
        target.cancelled = true;
        if (d.react?.then === "slip") {
          // Slip: the slipped card changes owner and is played again by the slipper with new targets.
          s.stack.splice(s.stack.indexOf(target), 1); // the slipped card leaves the stack without being discarded
          log(s, `${pname(s, play.by)} slipped ${def(s, target.card).name} and plays it themselves!`, { fx: "slip", card: target.card });
          s.tasks.push({ gen: replayCard(s, play.by, target.card), ctx: { moved: [] } });
        } else {
          log(s, `${def(s, target.card).name} was cancelled by ${d.name.replace(/!$/, "")}!`, { fx: "cancel", card: target.card });
        }
      }
      continue;
    }
    // Resolve an Action, Anytime or Yoink effect.
    const ctx = { moved: [] };
    s.tasks.push({ gen: runRecipe(s, play, ctx), ctx, after: "yoink" });
  }
}

function stepTask(s, answer) {
  const task = s.tasks[s.tasks.length - 1];
  const r = task.gen.next(answer);
  if (s.over) return;
  if (r.done) {
    s.tasks.pop();
    if (task.after === "yoink") {
      const moved = [...new Set(task.ctx.moved)].filter((b) => bananaOwner(s, b) >= 0);
      if (moved.length) openYoinkWindow(s, moved);
    }
    return;
  }
  // r.value is a prompt request or an array of them (simultaneous)
  const reqs = Array.isArray(r.value) ? r.value : [r.value];
  task.waiting = { multi: Array.isArray(r.value), answers: new Array(reqs.length).fill(undefined) };
  s.prompts = reqs.map((q, idx) => ({ ...q, idx, id: ++s.seq, deadline: s.now + s.settings.promptSeconds * 1000 }));
  if (!s.prompts.length) { task.waiting = null; stepTask(s, []); }
}
function answerPrompt(s, prompt, value) {
  const task = s.tasks[s.tasks.length - 1];
  task.waiting.answers[prompt.idx] = value;
  s.prompts = s.prompts.filter((p) => p !== prompt);
  if (!s.prompts.length) {
    const a = task.waiting.multi ? task.waiting.answers : task.waiting.answers[0];
    task.waiting = null; stepTask(s, a);
  }
}
const pick = (s, arr) => arr[Math.floor(s.rand() * arr.length)];
function defaultAnswer(s, p) {
  if (["banana", "card", "player", "hand"].includes(p.kind)) return pick(s, p.options);
  return null;
}

// Ask a player to fill in targets for a card they are playing outside the normal flow (Slip, Monkey See Monkey Do).
function* askTargets(s, pi, cid) {
  const k = s.cards[cid], steps = s.R.targets[k] || [], t = {}, nm = s.R.defs[k].name;
  for (const st of steps) {
    if (st.kind === "dir") { t.dir = yield { pid: pi, kind: "dir", label: `${nm}: ${st.label}`, options: ["left", "right"] }; if (!t.dir) t.dir = "left"; continue; }
    const opts = st.opts(s, pi, t, cid);
    if (!opts.length) { if (st.optional) continue; return null; }
    const v = yield { pid: pi, kind: st.kind, label: `${nm}: ${st.label}`, options: opts };
    t[st.key] = v;
  }
  return t;
}
function* replayCard(s, pi, cid) {
  const t = yield* askTargets(s, pi, cid);
  if (!t) { s.monkeyDiscard.push(cid); log(s, `${def(s, cid).name} had no valid target and was discarded.`); return; }
  pushPlay(s, { card: cid, by: pi, targets: t, free: true });
}

// ---------- card building blocks ----------
// Each block gets (state, play, ctx, step, T) where T is the play's targets. ctx.moved collects bananas that
// changed hands (they open the Yoink window). Returning STOP ends the rest of the recipe.
const STOP = Symbol("stop");
const ownersFor = (s, me, from) => (from === "neighbours" ? neighbours(s, me) : from === "others" ? others(s, me) : null);
const BLOCKS = {
  *drawBananas(s, p, ctx, st) { for (let i = 0; i < Math.max(1, st.count | 0) && drawBanana(s, p.by); i++); },
  *everyoneDrawsBanana(s, p, ctx, st) {
    const n = s.players.length;
    for (let i = 0; i < n; i++) if (!drawBanana(s, st.order === "reverse" ? (p.by - i + n) % n : (p.by + i) % n)) return STOP;
  },
  *drawMonkeyCards(s, p, ctx, st) { for (let i = 0; i < Math.max(1, st.count | 0); i++) if (drawMonkey(s, p.by)) log(s, `${pname(s, p.by)} drew a Monkey Card.`); },
  *stealBanana(s, p, ctx, st, T) {
    const bid = T[st.banana];
    if (st.from === "anyone" ? !validBanana(s, bid) || bananaOwner(s, bid) === p.by : false) return;
    stealTo(s, bid, p.by, ctx, ownersFor(s, p.by, st.from));
  },
  *giveBanana(s, p, ctx, st, T) {
    const bid = T[st.banana], to = T[st.to];
    if (!validBanana(s, bid) || to === p.by) return;
    const from = bananaOwner(s, bid);
    if (moveBanana(s, bid, to, ctx)) log(s, `${pname(s, from)}'s banana was tossed to ${pname(s, to)}.`, { fx: "move" });
  },
  *swapTwoBananas(s, p, ctx, st, T) {
    const a = T[st.a], b = T[st.b];
    if (!validBanana(s, a) || !validBanana(s, b)) return;
    const oa = bananaOwner(s, a), ob = bananaOwner(s, b); if (oa === ob) return;
    moveBanana(s, a, ob, ctx); moveBanana(s, b, oa, ctx);
    log(s, `${pname(s, oa)} and ${pname(s, ob)} swapped a banana.`, { fx: "swap" });
  },
  *swapAllBananas(s, p, ctx, st, T) {
    const o = T[st.with]; if (o === p.by) return;
    const me = s.players[p.by], them = s.players[o];
    const mine = unstashed(me), theirs = unstashed(them);
    me.bananas = me.bananas.filter((b) => b.stashed).concat(theirs);
    them.bananas = them.bananas.filter((b) => b.stashed).concat(mine);
    ctx.moved.push(...mine.map((b) => b.id), ...theirs.map((b) => b.id));
    log(s, `${pname(s, p.by)} swapped ${mine.length} banana(s) for ${pname(s, o)}'s ${theirs.length}.`, { fx: "swap" });
  },
  *passAllBananas(s, p, ctx, st, T) {
    const dir = T[st.dir] === "right" ? "right" : "left";
    const n = s.players.length, step = dir === "right" ? 1 : n - 1;
    const piles = s.players.map((pl) => unstashed(pl));
    s.players.forEach((pl) => { pl.bananas = pl.bananas.filter((b) => b.stashed); });
    piles.forEach((pile, i) => { s.players[(i + step) % n].bananas.push(...pile); ctx.moved.push(...pile.map((b) => b.id)); });
    log(s, `Everyone passed their unstashed bananas to the ${dir}!`, { fx: "swap" });
  },
  *handOutBananas(s, p, ctx, st, T) {
    const o = T[st.from], n = s.players.length, name = def(s, p.card).name;
    const dests = st.to === "theirNeighbours" ? (n === 2 ? [(o + 1) % n, (o + 1) % n] : [(o + n - 1) % n, (o + 1) % n]) : others(s, o);
    const chooser = st.chooser === "owner" ? o : p.by;
    for (const d of dests) {
      const opts = unstashed(s.players[o]).map((b) => b.id);
      if (!opts.length || d === o) break;
      const label = st.chooser === "owner" ? `${name}: give ${pname(s, d)} which banana?` : `${name}: which of ${pname(s, o)}'s bananas goes to ${pname(s, d)}?`;
      const bid = opts.length === 1 ? opts[0] : yield { pid: chooser, kind: "banana", label, options: opts };
      if (validBanana(s, bid, [o])) {
        moveBanana(s, bid, d, ctx);
        log(s, st.chooser === "owner" ? `${pname(s, o)} gave ${pname(s, d)} ${bdesc(findBanana(s, bid))}.` : `${pname(s, o)}'s ${bdesc(findBanana(s, bid))} went to ${pname(s, d)}.`, { fx: "move" });
      }
    }
  },
  *rotBanana(s, p, ctx, st, T) {
    const b = findBanana(s, T[st.banana]); if (!b || b.stashed || b.rotten) return;
    b.rotten = true; log(s, `${pname(s, bananaOwner(s, b.id))}'s banana got smashed. Rotten!`, { fx: "smash", banana: b.id });
  },
  *returnBananasToPile(s, p, ctx, st, T) {
    for (const bid of (st.bananas || []).map((k) => T[k]).filter(Boolean)) {
      if (!validBanana(s, bid, ownersFor(s, p.by, st.from))) continue;
      const b = takeBanana(s, bid); b.rotten = true; s.bananaDeck.push(b.id);
      log(s, `${bdesc({ ...b, rotten: false })} went back into the banana deck.`, { fx: "move" });
    }
    shuffle(s, s.bananaDeck);
  },
  *eatBanana(s, p, ctx, st, T) {
    const bid = T[st.banana];
    if (!validBanana(s, bid, ownersFor(s, p.by, st.from))) return;
    const o = bananaOwner(s, bid);
    const b = takeBanana(s, bid); b.rotten = true; s.bananaDiscard.push(b.id);
    log(s, `${pname(s, p.by)} ate ${pname(s, o)}'s ${bdesc({ ...b, rotten: false })}. Yum.`, { fx: "move" });
  },
  *everyoneDiscardsBanana(s, p) {
    const who = everyone(s).filter((i) => unstashed(s.players[i]).length);
    const name = def(s, p.card).name;
    const reqs = who.map((i) => ({ pid: i, kind: "banana", label: `${name}! Discard one of your bananas`, options: unstashed(s.players[i]).map((b) => b.id) }));
    const answers = yield reqs;
    who.forEach((i, n) => {
      const bid = validBanana(s, answers[n], [i]) ? answers[n] : unstashed(s.players[i])[0]?.id;
      if (!bid) return;
      const b = takeBanana(s, bid); b.rotten = true; s.bananaDiscard.push(b.id);
      log(s, `${pname(s, i)} lost ${bdesc({ ...b, rotten: false })} to the ${name === "Surprise Gorilla Attack" ? "gorilla" : name}.`, { fx: "move" });
    });
  },
  *grabRandomCards(s, p, ctx, st, T) {
    const o = T[st.from]; if (o === p.by) return;
    grabRandom(s, o, p.by, Math.max(1, st.count | 0), st.except && T[st.except] ? [T[st.except]] : []);
  },
  *giveCard(s, p, ctx, st, T) {
    const o = T[st.to];
    if (o === p.by || !removeFromHand(s, p.by, T[st.card])) return STOP;
    s.players[o].hand.push(T[st.card]);
  },
  *swapHands(s, p, ctx, st, T) {
    const o = T[st.with]; const a = s.players[p.by], b = s.players[o];
    [a.hand, b.hand] = [b.hand, a.hand];
    log(s, `${pname(s, p.by)} and ${pname(s, o)} swapped hands.`, { fx: "swap" });
  },
  *lookAndTakeCard(s, p, ctx, st, T) {
    const o = T[st.from]; const opts = [...s.players[o].hand]; if (!opts.length) return;
    const name = def(s, p.card).name, play = st.then === "play";
    const cid = yield { pid: p.by, kind: "card", label: play ? `${name}: take a card from ${pname(s, o)} and play it now` : `${name}: take one card from ${pname(s, o)}`, options: opts, reveal: true };
    if (!removeFromHand(s, o, cid)) return;
    const t = def(s, cid).type;
    if (play && (t === "action" || t === "anytime")) {
      log(s, `${pname(s, p.by)} took ${def(s, cid).name} from ${pname(s, o)} and plays it!`, { fx: "card" });
      yield* replayCard(s, p.by, cid);
    } else {
      s.players[p.by].hand.push(cid);
      log(s, play ? `${pname(s, p.by)} took a card from ${pname(s, o)}'s hand (it can't be played right now, so they keep it).` : `${pname(s, p.by)} took a card from ${pname(s, o)}'s hand.`, { fx: "card" });
    }
  },
};
// Run a card's recipe. A step that refers to a target the player skipped is skipped.
function* runRecipe(s, play, ctx) {
  const d = def(s, play.card), T = play.targets || {};
  for (const st of d.effect) {
    const spec = BLOCK_SPECS[st.do];
    const missing = Object.entries(spec.refs).some(([f, kind]) => !kind.endsWith("?") && !kind.endsWith("[]") && (T[st[f]] === undefined || T[st[f]] === null));
    if (missing) continue;
    const r = yield* BLOCKS[st.do](s, play, ctx, st, T);
    if (r === STOP || s.over) return;
  }
}
function stealTo(s, bid, to, ctx, owners) {
  if (!validBanana(s, bid, owners)) { log(s, "The banana was out of reach."); return; }
  const from = bananaOwner(s, bid); const b = findBanana(s, bid);
  moveBanana(s, bid, to, ctx);
  log(s, `${pname(s, to)} stole ${pname(s, from)}'s ${bdesc(b).replace(/^an? /, "")}.`, { fx: "move", banana: bid });
}
function grabRandom(s, from, to, n, exclude = []) {
  let got = 0;
  for (let i = 0; i < n; i++) {
    const pool = s.players[from].hand.filter((c) => !exclude.includes(c)); if (!pool.length) break;
    const c = pick(s, pool); removeFromHand(s, from, c); s.players[to].hand.push(c); got++;
  }
  if (got) log(s, `${pname(s, to)} grabbed ${got} random card${got > 1 ? "s" : ""} from ${pname(s, from)}.`, { fx: "card" });
}

// ---------- validating targets for a normal play ----------
function checkTargets(s, pi, cid, t) {
  const k = s.cards[cid], steps = s.R.targets[k] || [], clean = {};
  for (const st of steps) {
    if (st.kind === "dir") { if (!["left", "right"].includes(t?.dir)) return null; clean.dir = t.dir; continue; }
    const opts = st.opts(s, pi, clean, cid);
    const v = t?.[st.key];
    if (v === undefined || v === null) { if (st.optional || (!opts.length && st.optional)) continue; return null; }
    if (!opts.includes(v)) return null;
    clean[st.key] = v;
  }
  return clean;
}
// Is this card playable by pi right now (ignoring targets)?
export function canPlay(s, pi, cid) {
  if (s.over || !s.players[pi].hand.includes(cid)) return false;
  const k = s.cards[cid], t = s.R.defs[k].type;
  if (t === "scoring") return false;
  if (t === "reaction") return !s.prompts.length && !s.tasks.length && canReactWith(s, pi, k);
  if (s.phase !== "play" || s.prompts.length || s.tasks.length) return false;
  if (s.window || s.stack.length) return false; // wait for the current card to resolve
  if (t === "action" && (pi !== s.active || s.actionPlayed)) return false;
  // must have at least one way to fill required targets
  const steps = s.R.targets[k] || [];
  const first = steps[0];
  if (first && first.kind !== "dir" && !first.optional && !first.opts(s, pi, {}, cid).length) return false;
  return true;
}

// ---------- player input ----------
// a = {type:"play", card, targets} | {type:"pass"} | {type:"answer", prompt, value} | {type:"begin"}
//   | {type:"special", which:"stash"|"refill", banana?, discard?:[]} | {type:"end"}
export function act(s, pi, a, now = Date.now()) {
  s.now = now;
  const err = actInner(s, pi, a);
  if (!err) { run(s); s.version++; }
  return err;
}
function actInner(s, pi, a) {
  if (s.over) return "The game is over.";
  if (!a || typeof a !== "object") return "Unknown action.";
  const me = s.players[pi]; if (!me) return "Unknown player.";
  switch (a.type) {
    case "begin": {
      if (s.phase !== "turnStart" || pi !== s.active) return "Not your turn.";
      s.phase = "play"; s.actionPlayed = false;
      drawMonkey(s, pi);
      log(s, `${me.name} starts their turn and draws a Monkey Card.`, { fx: "turn" });
      return null;
    }
    case "special": {
      if (s.phase !== "turnStart" || pi !== s.active) return "Special actions replace your whole turn.";
      if (a.which === "stash") {
        const b = me.bananas.find((x) => x.id === a.banana && !x.stashed);
        if (!b) return "Pick one of your unstashed bananas.";
        s.monkeyDiscard.push(...me.hand); me.hand = [];
        b.stashed = true;
        log(s, `${me.name} discarded their hand and stashed ${bdesc(b)}. It's safe now.`, { fx: "stash" });
      } else if (a.which === "refill") {
        const d = (Array.isArray(a.discard) ? a.discard : []).filter((c, i, arr) => me.hand.includes(c) && arr.indexOf(c) === i).slice(0, 5);
        d.forEach((c) => removeFromHand(s, pi, c)); s.monkeyDiscard.push(...d);
        log(s, `${me.name} discarded ${d.length} card${d.length === 1 ? "" : "s"} and refilled.`, { fx: "turn" });
      } else return "Unknown special action.";
      endTurn(s);
      return null;
    }
    case "end": {
      if (s.phase !== "play" || pi !== s.active) return "Not your turn.";
      if (s.stack.length || s.window || s.prompts.length || s.tasks.length) return "Wait for the cards in play to finish.";
      log(s, `${me.name} ended their turn.`, { fx: "turn" });
      endTurn(s); return null;
    }
    case "play": {
      const cid = a.card; if (!canPlay(s, pi, cid)) return "You can't play that card right now.";
      const k = s.cards[cid], t = s.R.defs[k].type, yo = s.R.defs[k].react?.window === "yoink";
      if (t === "reaction") {
        let targets = {};
        if (yo) { targets = checkTargets(s, pi, cid, a.targets); if (!targets) return "Pick a banana that just changed hands."; }
        removeFromHand(s, pi, cid);
        if (yo) { s.window = null; pushPlay(s, { card: cid, by: pi, targets }); return null; }
        const top = s.stack[s.stack.length - 1];
        pushPlay(s, { card: cid, by: pi, targets, on: top.uid });
        return null;
      }
      const targets = checkTargets(s, pi, cid, a.targets); if (!targets) return "Those targets aren't allowed.";
      removeFromHand(s, pi, cid);
      if (t === "action") s.actionPlayed = true;
      pushPlay(s, { card: cid, by: pi, targets });
      return null;
    }
    case "pass": {
      if (!s.window) return null;
      if (!s.window.passed.includes(pi)) s.window.passed.push(pi);
      return null;
    }
    case "answer": {
      const p = s.prompts.find((x) => x.id === a.prompt && x.pid === pi);
      if (!p) return "That choice has expired.";
      if (p.kind === "dir" ? !["left", "right"].includes(a.value) : !p.options.includes(a.value)) return "Pick one of the options.";
      answerPrompt(s, p, a.value); return null;
    }
  }
  return "Unknown action.";
}
function endTurn(s) {
  refill(s, s.active);
  s.active = (s.active + 1) % s.players.length;
  s.phase = "turnStart"; s.actionPlayed = false;
  log(s, `It's ${pname(s, s.active)}'s turn.`, { fx: "turn" });
}

// Timers: close reaction windows and time out prompts. Returns true when something changed.
export function tick(s, now = Date.now()) {
  s.now = now;
  if (s.over) return false;
  let changed = false;
  for (const p of [...s.prompts]) {
    if (now >= p.deadline || !s.players[p.pid].connected) {
      if (!s.prompts.includes(p)) continue;
      log(s, `${pname(s, p.pid)} took too long, so a choice was made for them.`);
      answerPrompt(s, p, defaultAnswer(s, p) ?? (p.kind === "dir" ? "left" : p.options?.[0]));
      changed = true;
    }
  }
  const before = s.window;
  if (s.window && windowDone(s)) changed = true;
  run(s);
  if (skipAwayTurn(s)) changed = true;
  if (changed || before !== s.window) s.version++;
  return changed;
}

// A line in the game log from outside the rules (the host announcing a computer player taking a seat).
export function addNote(s, text) { log(s, text); s.version++; }

export function setConnected(s, pi, on) {
  const p = s.players[pi]; if (!p) return;
  if (p.connected && !on) p.awaySince = s.now;
  p.connected = on; s.version++;
}
// A player who has dropped out must not freeze the game: once they've been away a while, skip or end their turn.
function skipAwayTurn(s) {
  const p = s.players[s.active];
  if (s.over || p.connected || s.now - (p.awaySince ?? s.now) < s.settings.awaySeconds * 1000) return false;
  if (s.stack.length || s.window || s.prompts.length || s.tasks.length) return false;
  if (s.phase === "turnStart") {
    log(s, `${p.name} is away, so their turn was skipped.`, { fx: "turn" });
    s.active = (s.active + 1) % s.players.length; s.phase = "turnStart"; s.actionPlayed = false;
    log(s, `It's ${pname(s, s.active)}'s turn.`, { fx: "turn" });
  } else {
    log(s, `${p.name} is away, so their turn ended.`, { fx: "turn" });
    endTurn(s);
  }
  p.awaySince = s.now; // give the next away turn the same grace period
  return true;
}

// ---------- what each player may see ----------
export function viewFor(s, pi) {
  const w = s.window;
  const myPrompts = s.prompts.filter((p) => p.pid === pi).map((p) => ({ id: p.id, kind: p.kind, label: p.label, options: p.options, reveal: p.reveal ? p.options.map((c) => s.cards[c]) : undefined, msLeft: p.deadline - s.now }));
  const me = s.players[pi];
  const hand = me ? me.hand.map((c) => ({ id: c, k: s.cards[c], playable: canPlay(s, pi, c) })) : [];
  return {
    v: s.version, you: pi, active: s.active, phase: s.phase, actionPlayed: s.actionPlayed,
    players: s.players.map((p, i) => ({
      name: p.name, connected: p.connected !== false, handCount: p.hand.length,
      bananas: p.bananas.map((b) => ({ id: b.id, v: b.v, rotten: b.rotten, stashed: b.stashed })),
      score: s.over ? scoreOf(s, i) : undefined,
      scoringCards: s.over ? p.hand.filter((c) => s.R.defs[s.cards[c]].type === "scoring").map((c) => s.cards[c]) : undefined,
    })),
    hand,
    decks: { monkey: s.monkeyDeck.length, monkeyDiscard: s.monkeyDiscard.length, banana: s.bananaDeck.length, bananaDiscard: s.bananaDiscard.length },
    discardTop: s.monkeyDiscard.length ? s.cards[s.monkeyDiscard[s.monkeyDiscard.length - 1]] : null,
    stack: s.stack.map((p) => ({ uid: p.uid, card: p.card, k: s.cards[p.card], by: p.by, cancelled: !!p.cancelled, on: p.on, targets: p.targets, victims: victims(s, p) })),
    window: w ? { kind: w.kind, msLeft: Math.max(0, w.deadline - s.now), canReact: w.eligible.includes(pi) && !w.passed.includes(pi), passed: w.passed.includes(pi), moved: w.moved } : null,
    waitingOn: s.prompts.map((p) => p.pid),
    prompts: myPrompts,
    log: s.log.slice(-40),
    over: s.over,
    settings: s.settings,
  };
}

// Target steps for the client UI (functions are evaluated against a light "view state" built from viewFor()).
export { others, neighbours, unstashed, bananaOwner, BLOCKS };
