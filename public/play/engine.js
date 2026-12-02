// Bananarchy rules engine. Runs on the host only (the room creator's browser, or Node in tests).
// Pure game logic: no DOM, no network. The host calls act() for player input and tick() on a timer,
// then sends each player viewFor(state, pid).
//
// Card effects are generator functions. They yield prompt requests (a choice a player must make)
// and get the answer back, so an effect that needs several players to choose (Surprise Gorilla
// Attack) reads top to bottom. State is kept in memory on the host; it is never serialised.

export const CARD_DEFS = {
  // ---- Action (active player only, one per turn) ----
  ananab:     { name: "Ananab Ah-Ah-Urb", type: "action", count: 1, text: "Each player, in reverse order, draws a Banana Card from the deck starting with you" },
  bruhaha:    { name: "Banana Bru-Ha-Ha", type: "action", count: 1, text: "Each player, in order, draws a Banana Card from the deck starting with you" },
  republic:   { name: "Banana Republic", type: "action", count: 1, text: "Swap all your Bananas with the player who has the most unstashed Banana Cards" },
  split:      { name: "Banana Split", type: "action", count: 2, text: "Choose a player: Move a Banana Card to each of their neighbours" },
  bolshevik:  { name: "Bolshevik Banana", type: "action", count: 1, text: "The player with the most unstashed Banana Cards gives one to each player, choosing who gets what" },
  gamble:     { name: "Gamble", type: "action", count: 1, text: "Swap hands with another player" },
  around:     { name: "Monkey Around", type: "action", count: 3, text: "Steal a Banana Card. Draw a Monkey Card. Draw a Banana Card" },
  mayhem:     { name: "Monkey Mayhem", type: "action", count: 2, text: "Choose left or right. All players pass their unstashed Bananas in the chosen direction" },
  pick:       { name: "Pick", type: "action", count: 5, text: "Draw a Banana Card from the deck" },
  pickpluck:  { name: "Pick & Pluck", type: "action", count: 3, text: "Draw three Banana Cards from the deck" },
  pluck:      { name: "Pluck", type: "action", count: 4, text: "Draw two Banana Cards from the deck" },
  snatch:     { name: "Snatch", type: "action", count: 2, text: "Steal a Banana Card from your neighbour" },
  snatchgrab: { name: "Snatch & Grab", type: "action", count: 2, text: "Steal a Banana Card from your neighbour and a random Monkey Card from a different player" },
  steal:      { name: "Steal", type: "action", count: 3, text: "Steal a Banana Card from any player" },
  // ---- Anytime (anyone, any time during the active player's play) ----
  trees:      { name: "Bananas Don't Grow On Trees You Know", type: "anytime", count: 1, text: "Steal two Banana Cards from any player(s) and reshuffle them into the banana deck" },
  distraction:{ name: "Clever Distraction", type: "anytime", count: 3, text: "Swap one player's Banana Card with another's" },
  grab:       { name: "Grab", type: "anytime", count: 4, text: "Steal a random Monkey Card from another player" },
  msmdo:      { name: "Monkey See, Monkey Do", type: "anytime", count: 2, text: "Look at another player's hand, steal one card and play it immediately" },
  msmponder:  { name: "Monkey See, Monkey Ponder", type: "anytime", count: 2, text: "Look at another player's hand, steal one Monkey Card" },
  smash:      { name: "Smash", type: "anytime", count: 5, text: "Flip over any one Banana Card to the rotten side" },
  snack:      { name: "Snack", type: "anytime", count: 2, text: "Steal a player's Banana Card and immediately discard it. Then draw a Monkey Card" },
  gorilla:    { name: "Surprise Gorilla Attack", type: "anytime", count: 1, text: "Each player discards one Banana Card" },
  toss:       { name: "Toss", type: "anytime", count: 3, text: "Give any player's Banana Card to a player other than yourself" },
  trick:      { name: "Trick", type: "anytime", count: 2, text: "Swap one Monkey Card from your hand for two random Monkey Cards from another player" },
  // ---- Reaction (in response to the card just played) ----
  block:      { name: "Block", type: "reaction", count: 3, text: "Cancel an Anytime Card that was just played against you" },
  denied:     { name: "Denied!", type: "reaction", count: 3, text: "Cancel a Monkey Card that was just played" },
  shield:     { name: "Shield", type: "reaction", count: 2, text: "Cancel a Monkey Card that was just played against another player" },
  slip:       { name: "Slip", type: "reaction", count: 2, text: "Cancel an Anytime Card and immediately play it yourself" },
  yoink:      { name: "Yoink", type: "reaction", count: 5, text: "Steal a Banana Card that just changed hands" },
  // ---- Scoring (kept in hand, counted at the end) ----
  bread:      { name: "Bake Banana Bread", type: "scoring", count: 1, text: "Count all your ROTTEN Bananas as 1 point" },
  manifesto:  { name: "Banana Manifesto", type: "scoring", count: 1, text: "Add 1 point for each type of Banana Card you have" },
  smoothie:   { name: "Banana Smoothie", type: "scoring", count: 1, text: "Double the point value of one of your Banana Cards" },
  ripening:   { name: "Ripening Agent", type: "scoring", count: 1, text: "Count all your UNRIPE Bananas as 1 point" },
};

export const BANANA_COUNTS = { 1: 16, 2: 4, 3: 4, 0: 8 };
export const HAND_SIZE = 5;
export const DEFAULTS = { reactSeconds: 6, promptSeconds: 40, yoinkSeconds: 5 };

// Target steps a player fills in when playing a card. Each step: {key, kind, label, filter(state, me, sofar)}.
// kind "banana" picks one banana id, "player" picks one player index, "hand" picks one of your own cards,
// "dir" picks "left"/"right". optional:true steps are skipped when nothing qualifies.
const others = (s, me) => s.players.map((_, i) => i).filter((i) => i !== me);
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

export const TARGETS = {
  steal:      [{ key: "banana", kind: "banana", label: "Pick a banana to steal", opts: (s, me) => unstashedOf(s, others(s, me)) }],
  around:     [{ key: "banana", kind: "banana", label: "Pick a banana to steal", optional: true, opts: (s, me) => unstashedOf(s, others(s, me)) }],
  snatch:     [{ key: "banana", kind: "banana", label: "Pick a banana from a neighbour", opts: (s, me) => unstashedOf(s, neighbours(s, me)) }],
  snatchgrab: [
    { key: "banana", kind: "banana", label: "Pick a banana from a neighbour", opts: (s, me) => unstashedOf(s, neighbours(s, me)) },
    { key: "player", kind: "player", label: "Grab a random Monkey Card from…", optional: true,
      opts: (s, me, t) => others(s, me).filter((i) => i !== bananaOwner(s, t.banana) && s.players[i].hand.length > 0) },
  ],
  republic:   [{ key: "player", kind: "player", label: "Swap bananas with…", opts: (s, me) => maxUnstashed(s, others(s, me)) }],
  bolshevik:  [{ key: "player", kind: "player", label: "Who has the most bananas?", opts: (s) => maxUnstashed(s, s.players.map((_, i) => i)) }],
  split:      [{ key: "player", kind: "player", label: "Split whose bananas?", opts: (s) => s.players.map((_, i) => i).filter((i) => unstashed(s.players[i]).length > 0) }],
  mayhem:     [{ key: "dir", kind: "dir", label: "Pass bananas which way?" }],
  gamble:     [{ key: "player", kind: "player", label: "Swap hands with…", opts: (s, me) => others(s, me) }],
  trees:      [
    { key: "banana", kind: "banana", label: "First banana to reshuffle", opts: (s, me) => unstashedOf(s, others(s, me)) },
    { key: "banana2", kind: "banana", label: "Second banana to reshuffle", optional: true, opts: (s, me, t) => unstashedOf(s, others(s, me)).filter((b) => b !== t.banana) },
  ],
  distraction:[
    { key: "banana", kind: "banana", label: "Pick the first banana", opts: (s) => unstashedOf(s, s.players.map((_, i) => i)) },
    { key: "banana2", kind: "banana", label: "Swap it with…", opts: (s, me, t) => unstashedOf(s, s.players.map((_, i) => i).filter((i) => i !== bananaOwner(s, t.banana))) },
  ],
  grab:       [{ key: "player", kind: "player", label: "Grab from…", opts: (s, me) => others(s, me).filter((i) => s.players[i].hand.length > 0) }],
  msmdo:      [{ key: "player", kind: "player", label: "Look at whose hand?", opts: (s, me) => others(s, me).filter((i) => s.players[i].hand.length > 0) }],
  msmponder:  [{ key: "player", kind: "player", label: "Look at whose hand?", opts: (s, me) => others(s, me).filter((i) => s.players[i].hand.length > 0) }],
  smash:      [{ key: "banana", kind: "banana", label: "Pick a banana to smash", opts: (s) => s.players.flatMap((p) => unstashed(p).filter((b) => !b.rotten).map((b) => b.id)) }],
  snack:      [{ key: "banana", kind: "banana", label: "Pick a banana to eat", opts: (s, me) => unstashedOf(s, others(s, me)) }],
  toss:       [
    { key: "banana", kind: "banana", label: "Pick a banana to toss", opts: (s) => unstashedOf(s, s.players.map((_, i) => i)) },
    { key: "player", kind: "player", label: "Toss it to…", opts: (s, me, t) => others(s, me).filter((i) => i !== bananaOwner(s, t.banana)) },
  ],
  trick:      [
    { key: "hand", kind: "hand", label: "Pick a card to give away", opts: (s, me, t, playing) => s.players[me].hand.filter((c) => c !== playing) },
    { key: "player", kind: "player", label: "Take two random cards from…", opts: (s, me) => others(s, me).filter((i) => s.players[i].hand.length > 0) },
  ],
  yoink:      [{ key: "banana", kind: "banana", label: "Yoink which banana?", opts: (s, me) => (s.window?.kind === "yoink" ? s.window.moved : []).filter((b) => { const o = bananaOwner(s, b); return o >= 0 && o !== me && !findBanana(s, b).stashed; }) }],
};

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
  const s = {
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
  for (const [k, d] of Object.entries(CARD_DEFS)) for (let i = 0; i < d.count; i++) { const id = "m" + n++; s.cards[id] = k; s.monkeyDeck.push(id); }
  n = 0;
  for (const [v, c] of Object.entries(BANANA_COUNTS)) for (let i = 0; i < c; i++) { const id = "b" + n++; s.bananaById[id] = { id, v: +v, rotten: true, stashed: false }; s.bananaDeck.push(id); }
  // Each player starts with a face-up Single Banana (value 1).
  for (const p of s.players) {
    const i = s.bananaDeck.findIndex((id) => s.bananaById[id].v === 1);
    const [id] = s.bananaDeck.splice(i, 1);
    const b = s.bananaById[id]; b.rotten = false; p.bananas.push(b);
  }
  shuffle(s, s.monkeyDeck); shuffle(s, s.bananaDeck);
  // Testing aid: ?deck=N on the host's URL plays with a shorter banana pile (the cut cards are set aside).
  if (opts.bananaDeckSize > 0 && opts.bananaDeckSize < s.bananaDeck.length) s.bananaDeck.splice(0, s.bananaDeck.length - opts.bananaDeckSize).forEach((id) => s.bananaDiscard.push(id));
  for (let r = 0; r < HAND_SIZE; r++) for (const p of s.players) p.hand.push(s.monkeyDeck.pop());
  s.active = opts.first ?? Math.floor(s.rand() * s.players.length);
  log(s, `${s.players[s.active].name} goes first.`);
  return s;
}

// ---------- helpers ----------
const def = (s, cid) => CARD_DEFS[s.cards[cid]];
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
function refill(s, pi) { const p = s.players[pi]; while (p.hand.length < HAND_SIZE) if (!drawMonkey(s, pi)) break; }
function removeFromHand(s, pi, cid) { const h = s.players[pi].hand; const i = h.indexOf(cid); if (i < 0) return false; h.splice(i, 1); return true; }

export function scoreOf(s, pi) {
  const p = s.players[pi];
  const has = (k) => p.hand.some((c) => s.cards[c] === k);
  const val = (b) => (b.rotten ? (has("bread") ? 1 : -1) : b.v === 0 ? (has("ripening") ? 1 : 0) : b.v);
  let base = 0; for (const b of p.bananas) base += val(b);
  const parts = [{ label: "Bananas", pts: base }];
  if (has("smoothie") && p.bananas.length) { const best = Math.max(...p.bananas.map(val)); if (best > 0) parts.push({ label: "Banana Smoothie", pts: best }); }
  if (has("manifesto")) {
    const types = new Set(p.bananas.map((b) => (b.rotten ? "r" : String(b.v))));
    parts.push({ label: "Banana Manifesto", pts: types.size });
  }
  if (has("bread") && p.bananas.some((b) => b.rotten)) parts.push({ label: "Bake Banana Bread", pts: 0, note: "rotten count as 1" });
  if (has("ripening") && p.bananas.some((b) => !b.rotten && b.v === 0)) parts.push({ label: "Ripening Agent", pts: 0, note: "unripe count as 1" });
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
  const k = s.cards[play.card], t = play.targets || {}, me = play.by, out = new Set();
  const addB = (bid) => { const o = bananaOwner(s, bid); if (o >= 0) out.add(o); };
  if (t.banana && k !== "yoink") addB(t.banana);
  if (t.banana2) addB(t.banana2);
  if (k === "yoink" && t.banana) addB(t.banana);
  if (t.player !== undefined && !["toss", "bolshevik"].includes(k)) out.add(t.player);
  if (k === "bolshevik" && t.player !== undefined) out.add(t.player);
  if (k === "gorilla" || k === "mayhem") s.players.forEach((p, i) => unstashed(p).length && out.add(i));
  out.delete(me);
  return [...out];
}

// Can player pi play reaction card k right now, against the top of the stack?
function canReactWith(s, pi, k) {
  const w = s.window; if (!w || s.over) return false;
  if (w.kind === "yoink") return k === "yoink" && TARGETS.yoink[0].opts(s, pi).length > 0;
  if (w.kind !== "react") return false;
  const top = s.stack[s.stack.length - 1]; if (!top || top.cancelled || top.by === pi) return false;
  const tk = def(s, top.card).type;
  if (k === "denied") return true;
  if (tk === "reaction") return false; // only Denied! answers a reaction
  if (k === "block") return tk === "anytime" && victims(s, top).includes(pi);
  if (k === "shield") return victims(s, top).some((v) => v !== pi);
  if (k === "slip") return tk === "anytime";
  return false;
}

// ---------- the stack & windows ----------
function openReactWindow(s) {
  const top = s.stack[s.stack.length - 1];
  s.window = { kind: "react", deadline: s.now + s.settings.reactSeconds * 1000, minUntil: s.now + 1200, eligible: [], passed: [] };
  s.window.eligible = s.players.map((_, i) => i).filter((i) => i !== top.by && s.players[i].hand.some((c) => def(s, c).type === "reaction" && canReactWith(s, i, s.cards[c])));
}
function openYoinkWindow(s, moved) {
  s.window = { kind: "yoink", moved, deadline: 0, passed: [], eligible: [] };
  const eligible = s.players.map((_, i) => i).filter((i) => s.players[i].hand.some((c) => s.cards[c] === "yoink") && canReactWith(s, i, "yoink"));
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
  if (s.cards[play.card] === "yoink" || def(s, play.card).type !== "reaction") return bits.length ? ` (${bits.join(", ")})` : "";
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
    const k = s.cards[play.card], d = CARD_DEFS[k];
    s.monkeyDiscard.push(play.card);
    if (play.cancelled) continue; // already announced when the reaction resolved
    if (d.type === "reaction" && k !== "yoink") {
      const target = s.stack.find((p) => p.uid === play.on);
      if (target && !target.cancelled) {
        target.cancelled = true;
        if (k === "slip") {
          // Slip: the slipped card changes owner and is played again by the slipper with new targets.
          s.stack.splice(s.stack.indexOf(target), 1); // the slipped card leaves the stack without being discarded
          log(s, `${pname(s, play.by)} slipped ${CARD_DEFS[s.cards[target.card]].name} and plays it themselves!`, { fx: "slip", card: target.card });
          s.tasks.push({ gen: replayCard(s, play.by, target.card), ctx: { moved: [] } });
        } else {
          log(s, `${CARD_DEFS[s.cards[target.card]].name} was cancelled by ${d.name.replace(/!$/, "")}!`, { fx: "cancel", card: target.card });
        }
      }
      continue;
    }
    // Resolve an Action, Anytime or Yoink effect.
    const ctx = { moved: [] };
    s.tasks.push({ gen: EFFECTS[k](s, play, ctx), ctx, after: "yoink" });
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
  if (p.kind === "banana" || p.kind === "card" || p.kind === "player") return pick(s, p.options);
  if (p.kind === "targets") return null; // give up on replaying
  return null;
}

// Ask a player to fill in targets for a card they are playing outside the normal flow (Slip, Monkey See Monkey Do).
function* askTargets(s, pi, cid) {
  const k = s.cards[cid], steps = TARGETS[k] || [], t = {};
  for (const st of steps) {
    if (st.kind === "dir") { t.dir = yield { pid: pi, kind: "dir", label: `${CARD_DEFS[k].name}: ${st.label}`, options: ["left", "right"] }; if (!t.dir) t.dir = "left"; continue; }
    const opts = st.opts(s, pi, t, cid);
    if (!opts.length) { if (st.optional) continue; return null; }
    const v = yield { pid: pi, kind: st.kind, label: `${CARD_DEFS[k].name}: ${st.label}`, options: opts };
    t[st.key] = v;
  }
  return t;
}
function* replayCard(s, pi, cid) {
  const t = yield* askTargets(s, pi, cid);
  if (!t) { s.monkeyDiscard.push(cid); log(s, `${CARD_DEFS[s.cards[cid]].name} had no valid target and was discarded.`); return; }
  pushPlay(s, { card: cid, by: pi, targets: t, free: true });
}

// ---------- card effects ----------
const EFFECTS = {
  *pick(s, p) { drawBanana(s, p.by); },
  *pluck(s, p) { for (let i = 0; i < 2 && drawBanana(s, p.by); i++); },
  *pickpluck(s, p) { for (let i = 0; i < 3 && drawBanana(s, p.by); i++); },
  *bruhaha(s, p) { const n = s.players.length; for (let i = 0; i < n; i++) if (!drawBanana(s, (p.by + i) % n)) return; },
  *ananab(s, p) { const n = s.players.length; for (let i = 0; i < n; i++) if (!drawBanana(s, (p.by - i + n) % n)) return; },
  *steal(s, p, ctx) { stealTo(s, p.targets.banana, p.by, ctx, others(s, p.by)); },
  *snatch(s, p, ctx) { stealTo(s, p.targets.banana, p.by, ctx, neighbours(s, p.by)); },
  *around(s, p, ctx) {
    if (p.targets.banana) stealTo(s, p.targets.banana, p.by, ctx, others(s, p.by));
    if (drawMonkey(s, p.by)) log(s, `${pname(s, p.by)} drew a Monkey Card.`);
    drawBanana(s, p.by);
  },
  *snatchgrab(s, p, ctx) {
    const from = bananaOwner(s, p.targets.banana);
    stealTo(s, p.targets.banana, p.by, ctx, neighbours(s, p.by));
    if (p.targets.player !== undefined && p.targets.player !== from) grabRandom(s, p.targets.player, p.by, 1);
  },
  *republic(s, p, ctx) {
    const o = p.targets.player; const me = s.players[p.by], them = s.players[o];
    const mine = unstashed(me), theirs = unstashed(them);
    me.bananas = me.bananas.filter((b) => b.stashed).concat(theirs);
    them.bananas = them.bananas.filter((b) => b.stashed).concat(mine);
    ctx.moved.push(...mine.map((b) => b.id), ...theirs.map((b) => b.id));
    log(s, `${pname(s, p.by)} swapped ${mine.length} banana(s) for ${pname(s, o)}'s ${theirs.length}.`, { fx: "swap" });
  },
  *bolshevik(s, p, ctx) {
    const rich = p.targets.player;
    for (const r of others(s, rich)) {
      const opts = unstashed(s.players[rich]).map((b) => b.id);
      if (!opts.length) break;
      const bid = opts.length === 1 ? opts[0] : yield { pid: rich, kind: "banana", label: `Bolshevik Banana: give ${pname(s, r)} which banana?`, options: opts };
      if (validBanana(s, bid, [rich])) { moveBanana(s, bid, r, ctx); log(s, `${pname(s, rich)} gave ${pname(s, r)} ${bdesc(findBanana(s, bid))}.`, { fx: "move" }); }
    }
  },
  *split(s, p, ctx) {
    const o = p.targets.player, n = s.players.length;
    const dests = n === 2 ? [(o + 1) % n, (o + 1) % n] : [(o + n - 1) % n, (o + 1) % n];
    for (const d of dests) {
      const opts = unstashed(s.players[o]).map((b) => b.id);
      if (!opts.length || d === o) break;
      const bid = opts.length === 1 ? opts[0] : yield { pid: p.by, kind: "banana", label: `Banana Split: which of ${pname(s, o)}'s bananas goes to ${pname(s, d)}?`, options: opts };
      if (validBanana(s, bid, [o])) { moveBanana(s, bid, d, ctx); log(s, `${pname(s, o)}'s ${bdesc(findBanana(s, bid))} went to ${pname(s, d)}.`, { fx: "move" }); }
    }
  },
  *mayhem(s, p, ctx) {
    const n = s.players.length, step = p.targets.dir === "right" ? 1 : n - 1;
    const piles = s.players.map((pl) => unstashed(pl));
    s.players.forEach((pl) => { pl.bananas = pl.bananas.filter((b) => b.stashed); });
    piles.forEach((pile, i) => { s.players[(i + step) % n].bananas.push(...pile); ctx.moved.push(...pile.map((b) => b.id)); });
    log(s, `Everyone passed their unstashed bananas to the ${p.targets.dir}!`, { fx: "swap" });
  },
  *gamble(s, p) {
    const o = p.targets.player; const a = s.players[p.by], b = s.players[o];
    [a.hand, b.hand] = [b.hand, a.hand];
    log(s, `${pname(s, p.by)} and ${pname(s, o)} swapped hands.`, { fx: "swap" });
  },
  *trees(s, p) {
    for (const bid of [p.targets.banana, p.targets.banana2].filter(Boolean)) {
      if (!validBanana(s, bid, others(s, p.by))) continue;
      const b = takeBanana(s, bid); b.rotten = true; s.bananaDeck.push(b.id);
      log(s, `${bdesc({ ...b, rotten: false })} went back into the banana deck.`, { fx: "move" });
    }
    shuffle(s, s.bananaDeck);
  },
  *distraction(s, p, ctx) {
    const a = p.targets.banana, b = p.targets.banana2;
    if (!validBanana(s, a) || !validBanana(s, b)) return;
    const oa = bananaOwner(s, a), ob = bananaOwner(s, b); if (oa === ob) return;
    moveBanana(s, a, ob, ctx); moveBanana(s, b, oa, ctx);
    log(s, `${pname(s, oa)} and ${pname(s, ob)} swapped a banana.`, { fx: "swap" });
  },
  *grab(s, p) { grabRandom(s, p.targets.player, p.by, 1); },
  *msmponder(s, p) {
    const o = p.targets.player; const opts = [...s.players[o].hand]; if (!opts.length) return;
    const cid = yield { pid: p.by, kind: "card", label: `Monkey See, Monkey Ponder: take one card from ${pname(s, o)}`, options: opts, reveal: true };
    if (removeFromHand(s, o, cid)) { s.players[p.by].hand.push(cid); log(s, `${pname(s, p.by)} took a card from ${pname(s, o)}'s hand.`, { fx: "card" }); }
  },
  *msmdo(s, p) {
    const o = p.targets.player; const opts = [...s.players[o].hand]; if (!opts.length) return;
    const cid = yield { pid: p.by, kind: "card", label: `Monkey See, Monkey Do: take a card from ${pname(s, o)} and play it now`, options: opts, reveal: true };
    if (!removeFromHand(s, o, cid)) return;
    const t = def(s, cid).type;
    if (t === "action" || t === "anytime") {
      log(s, `${pname(s, p.by)} took ${def(s, cid).name} from ${pname(s, o)} and plays it!`, { fx: "card" });
      yield* replayCard(s, p.by, cid);
    } else {
      s.players[p.by].hand.push(cid);
      log(s, `${pname(s, p.by)} took a card from ${pname(s, o)}'s hand (it can't be played right now, so they keep it).`, { fx: "card" });
    }
  },
  *smash(s, p) {
    const b = findBanana(s, p.targets.banana); if (!b || b.stashed || b.rotten) return;
    b.rotten = true; log(s, `${pname(s, bananaOwner(s, b.id))}'s banana got smashed. Rotten!`, { fx: "smash", banana: b.id });
  },
  *snack(s, p) {
    if (validBanana(s, p.targets.banana, others(s, p.by))) {
      const o = bananaOwner(s, p.targets.banana);
      const b = takeBanana(s, p.targets.banana); b.rotten = true; s.bananaDiscard.push(b.id);
      log(s, `${pname(s, p.by)} ate ${pname(s, o)}'s ${bdesc({ ...b, rotten: false })}. Yum.`, { fx: "move" });
    }
    if (drawMonkey(s, p.by)) log(s, `${pname(s, p.by)} drew a Monkey Card.`);
  },
  *gorilla(s) {
    const who = s.players.map((_, i) => i).filter((i) => unstashed(s.players[i]).length);
    const reqs = who.map((i) => ({ pid: i, kind: "banana", label: "Surprise Gorilla Attack! Discard one of your bananas", options: unstashed(s.players[i]).map((b) => b.id) }));
    const answers = yield reqs;
    who.forEach((i, n) => {
      const bid = validBanana(s, answers[n], [i]) ? answers[n] : unstashed(s.players[i])[0]?.id;
      if (!bid) return;
      const b = takeBanana(s, bid); b.rotten = true; s.bananaDiscard.push(b.id);
      log(s, `${pname(s, i)} lost ${bdesc({ ...b, rotten: false })} to the gorilla.`, { fx: "move" });
    });
  },
  *toss(s, p, ctx) {
    const to = p.targets.player;
    if (!validBanana(s, p.targets.banana) || to === p.by) return;
    const from = bananaOwner(s, p.targets.banana);
    if (moveBanana(s, p.targets.banana, to, ctx)) log(s, `${pname(s, from)}'s banana was tossed to ${pname(s, to)}.`, { fx: "move" });
  },
  *trick(s, p) {
    const o = p.targets.player;
    if (!removeFromHand(s, p.by, p.targets.hand)) return;
    s.players[o].hand.push(p.targets.hand);
    grabRandom(s, o, p.by, 2, [p.targets.hand]);
  },
  *yoink(s, p, ctx) {
    if (!validBanana(s, p.targets.banana)) return;
    const from = bananaOwner(s, p.targets.banana);
    if (from === p.by) return;
    moveBanana(s, p.targets.banana, p.by, ctx);
    log(s, `${pname(s, p.by)} yoinked ${pname(s, from)}'s banana!`, { fx: "move" });
  },
};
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
  const k = s.cards[cid], steps = TARGETS[k] || [], clean = {};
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
  const k = s.cards[cid], t = CARD_DEFS[k].type;
  if (t === "scoring") return false;
  if (t === "reaction") return !s.prompts.length && !s.tasks.length && canReactWith(s, pi, k);
  if (s.phase !== "play" || s.prompts.length || s.tasks.length) return false;
  if (s.window || s.stack.length) return false; // wait for the current card to resolve
  if (t === "action" && (pi !== s.active || s.actionPlayed)) return false;
  // must have at least one way to fill required targets
  const steps = TARGETS[k] || [];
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
        const d = (a.discard || []).filter((c, i, arr) => me.hand.includes(c) && arr.indexOf(c) === i).slice(0, 5);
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
      const k = s.cards[cid], t = CARD_DEFS[k].type;
      if (t === "reaction") {
        let targets = {};
        if (k === "yoink") { targets = checkTargets(s, pi, cid, a.targets); if (!targets) return "Pick a banana that just changed hands."; }
        removeFromHand(s, pi, cid);
        if (k === "yoink") { s.window = null; pushPlay(s, { card: cid, by: pi, targets }); return null; }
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
  if (changed || before !== s.window) s.version++;
  return changed;
}

export function setConnected(s, pi, on) { if (s.players[pi]) { s.players[pi].connected = on; s.version++; } }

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
      scoringCards: s.over ? p.hand.filter((c) => CARD_DEFS[s.cards[c]].type === "scoring").map((c) => s.cards[c]) : undefined,
    })),
    hand,
    decks: { monkey: s.monkeyDeck.length, monkeyDiscard: s.monkeyDiscard.length, banana: s.bananaDeck.length, bananaDiscard: s.bananaDiscard.length },
    discardTop: s.monkeyDiscard.length ? s.cards[s.monkeyDiscard[s.monkeyDiscard.length - 1]] : null,
    stack: s.stack.map((p) => ({ uid: p.uid, k: s.cards[p.card], by: p.by, cancelled: !!p.cancelled, on: p.on, targets: p.targets, victims: victims(s, p) })),
    window: w ? { kind: w.kind, msLeft: Math.max(0, w.deadline - s.now), canReact: w.eligible.includes(pi) && !w.passed.includes(pi), passed: w.passed.includes(pi), moved: w.moved } : null,
    waitingOn: s.prompts.map((p) => p.pid),
    prompts: myPrompts,
    log: s.log.slice(-40),
    over: s.over,
    settings: s.settings,
  };
}

// Target steps for the client UI (functions are evaluated against a light "view state" built from viewFor()).
export { others, neighbours, unstashed, bananaOwner };
