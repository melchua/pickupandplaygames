// Computer players. Runs on the host next to the engine (and in Node for tests); no DOM, no network.
//
// Bots know no card by name. To judge a play they copy the game, make the play in the copy with the real
// engine, let it resolve (everyone else passes), and score the result. So a card made in the editor gets
// sensible play with no extra code. Bots only use what a person at the table could know: their own hand,
// the bananas on the table and how many cards each player holds. In the copy, unknown draws are averaged
// (every banana left in the pile counts as the pile's average value) and the Monkey pile is reshuffled.
//
// BotDriver gives them human pacing: a bot waits a second or two before it acts, gets the same reaction
// windows as everyone else, and passes when it doesn't want to react so the window can close early.
import { act, tick, canPlay, scoreOf } from "./engine.js";

// ---------- small helpers ----------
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
const defOf = (s, cid) => s.R.defs[s.cards[cid]];
const bval = (b) => (b.rotten ? -1 : b.v);
const ownerOf = (s, bid) => s.players.findIndex((p) => p.bananas.some((b) => b.id === bid));
const bananaById = (s, bid) => { for (const p of s.players) { const b = p.bananas.find((x) => x.id === bid); if (b) return b; } return null; };
const bananaPts = (p) => p.bananas.reduce((a, b) => a + bval(b), 0);

// How much a card is worth keeping in hand (roughly, in banana points). Reactions that cancel anything are
// worth the most, so bots save them for real threats.
function keepValue(d) {
  if (d.type === "reaction") return d.react?.window ? 0.8 : d.react?.answers === "any" ? 1.6 : 1.2;
  if (d.type === "anytime") return 0.8;
  if (d.type === "action") return 0.6;
  return 0.3; // scoring cards are counted in the score itself
}
const UNKNOWN_CARD = 0.5;

// ---------- copying and finishing a game ----------
export function copyGame(s, seed) {
  // Generators (s.tasks) can't be copied, so callers only copy a game that has none running.
  const { R, rand, tasks, log, ...rest } = s; void rand; void tasks; void log;
  const c = structuredClone(rest);
  c.R = R; c.rand = rng(seed); c.tasks = []; c.log = [];
  // Unknown draws: the Monkey pile gets reshuffled, and every banana in the pile is worth the pile's average.
  for (let i = c.monkeyDeck.length - 1; i > 0; i--) { const j = Math.floor(c.rand() * (i + 1)); [c.monkeyDeck[i], c.monkeyDeck[j]] = [c.monkeyDeck[j], c.monkeyDeck[i]]; }
  const pile = c.bananaDeck.map((id) => c.bananaById[id]);
  const avg = pile.length ? pile.reduce((a, b) => a + b.v, 0) / pile.length : 1;
  for (const b of pile) b.v = avg;
  return c;
}
// Let the copy run until nobody needs to do anything: everyone passes on reactions, choices use the quick rules below.
export function settle(c) {
  for (let guard = 0; guard < 60 && !c.over; guard++) {
    if (c.prompts.length) { const p = c.prompts[0]; act(c, p.pid, { type: "answer", prompt: p.id, value: quickAnswer(c, p) }, c.now); continue; }
    if (c.window) { tick(c, Math.max(c.now, c.window.deadline) + 1); continue; }
    if (c.stack.length || c.tasks.length) { tick(c, c.now + 1); continue; }
    break;
  }
}

// ---------- judging a position for player `me` ----------
// Close to the end, points on the table matter more than cards in hand. Worked out once per decision from the
// real game, so every option is judged on the same scale.
const lateness = (s) => Math.min(1, Math.max(0.3, s.bananaDeck.length / 14));
// known: card ids `me` has seen in their own hand. Cards that arrive unseen (a swapped hand) count as average.
export function judge(c, me, known, late = 1) {
  if (c.over) return c.over.winners.includes(me) ? 50 : -50 + c.over.ranked.indexOf(me) * -2;
  const p = c.players[me];
  const seen = p.hand.filter((cid) => known.has(cid));
  // Cards past the seventh add little: a huge hand is no use if you never play it.
  const vals = seen.map((cid) => keepValue(defOf(c, cid))).concat(new Array(p.hand.length - seen.length).fill(UNKNOWN_CARD)).sort((a, b) => b - a);
  let handQ = vals.reduce((a, v, i) => a + (i < 7 ? v : 0.05), 0);
  // On your own turn the hand refills at the end, so a card spent now comes back as a fresh one.
  if (c.active === me && c.phase === "play") handQ += Math.max(0, c.R.handSize - p.hand.length) * UNKNOWN_CARD;
  // My score: only scoring cards I know I hold count.
  const fullHand = p.hand; p.hand = seen;
  const mine = scoreOf(c, me).total; p.hand = fullHand;
  const others = c.players.map((q, i) => (i === me ? null : bananaPts(q))).filter((x) => x !== null);
  const maxO = others.length ? Math.max(...others) : 0, avgO = others.length ? others.reduce((a, x) => a + x, 0) / others.length : 0;
  const theirCards = c.players.reduce((a, q, i) => a + (i === me ? 0 : q.hand.length), 0);
  const safe = p.bananas.filter((b) => b.stashed).reduce((a, b) => a + Math.max(0, bval(b)), 0);
  return mine - 0.65 * maxO - 0.35 * avgO + late * handQ - 0.08 * theirCards + 0.3 * safe;
}

// ---------- choosing targets ----------
// Every way to fill a card's targets, with lookalike bananas (same owner, value, rot) tried once. Capped.
function targetSets(s, pi, cid, cap = 90) {
  const steps = s.R.targets[s.cards[cid]] || [], out = [];
  const walk = (i, t) => {
    if (out.length >= cap) return;
    if (i === steps.length) { out.push({ ...t }); return; }
    const st = steps[i];
    if (st.kind === "dir") { for (const d of ["left", "right"]) walk(i + 1, { ...t, dir: d }); return; }
    let opts = st.opts(s, pi, t, cid);
    if (st.kind === "banana") {
      const seen = new Set();
      opts = opts.filter((bid) => { const b = bananaById(s, bid); const k = `${ownerOf(s, bid)}|${b?.v}|${b?.rotten}`; if (seen.has(k)) return false; seen.add(k); return true; });
    } else if (st.kind === "hand") {
      const seen = new Set();
      opts = opts.filter((c) => (seen.has(s.cards[c]) ? false : seen.add(s.cards[c])));
    }
    if (!opts.length) { if (st.optional) walk(i + 1, t); return; }
    for (const o of opts) walk(i + 1, { ...t, [st.key]: o });
    if (st.optional) walk(i + 1, t);
  };
  walk(0, {});
  return out;
}

// Quick rules for a choice made in the middle of a card (who gets which banana, which card to take...).
// Used for real choices and inside the copies. Choices about your own things: give up the worst.
// Choices about other players' things: go after the best, and the leader first.
function quickAnswer(s, p) {
  const me = p.pid, o = p.options || [];
  const leader = leaderOf(s, me);
  if (p.kind === "dir") {
    // You receive the pile of the player the bananas come from.
    const n = s.players.length, fromPile = (step) => bananaPts({ bananas: s.players[(me - step + n * 2) % n].bananas.filter((b) => !b.stashed) });
    return fromPile(1) >= fromPile(n - 1) ? "right" : "left";
  }
  if (p.kind === "banana") {
    const mine = o.filter((bid) => ownerOf(s, bid) === me);
    if (mine.length === o.length) return minBy(o, (bid) => bval(bananaById(s, bid)));
    const theirs = o.filter((bid) => ownerOf(s, bid) !== me);
    return maxBy(theirs, (bid) => bval(bananaById(s, bid)) + (ownerOf(s, bid) === leader ? 0.5 : 0));
  }
  if (p.kind === "player") {
    // Giving something away? Pick whoever is furthest behind. Otherwise pick on the leader.
    const giving = /\bto\b|give|toss/i.test(p.label || "");
    const pts = (i) => bananaPts(s.players[i]) + (i === me ? (giving ? 99 : -99) : 0);
    return giving ? minBy(o, pts) : maxBy(o, pts);
  }
  if (p.kind === "card") return maxBy(o, (cid) => { const d = defOf(s, cid); return d.type === "scoring" ? 1.1 : d.type === "anytime" ? 1.2 : keepValue(d); });
  if (p.kind === "hand") return minBy(o, (cid) => keepValue(defOf(s, cid)));
  return o[0];
}
function leaderOf(s, me) {
  let best = -1, at = -Infinity;
  s.players.forEach((q, i) => { if (i !== me && bananaPts(q) > at) { at = bananaPts(q); best = i; } });
  return best;
}
const maxBy = (arr, f) => arr.reduce((b, x) => (b === undefined || f(x) > f(b) ? x : b), undefined);
const minBy = (arr, f) => arr.reduce((b, x) => (b === undefined || f(x) < f(b) ? x : b), undefined);

// ---------- planning ----------
// Try each playable card (and each way to aim it) in a copy of the game. Returns {gain, action} for the best one,
// compared with doing nothing (`base`). Only call when no card effect is half-way through (s.tasks empty).
export function bestPlay(s, me, seed, filter = () => true) {
  const known = new Set(s.players[me].hand), late = lateness(s);
  const base = (() => { const c = copyGame(s, seed); settle(c); return judge(c, me, known, late); })();
  let best = { gain: -Infinity, action: null };
  let n = 0;
  for (const cid of [...new Set(s.players[me].hand)]) {
    if (!canPlay(s, me, cid) || !filter(defOf(s, cid))) continue;
    for (const t of targetSets(s, me, cid)) {
      if (++n > 400) break;
      const c = copyGame(s, seed);
      if (act(c, me, { type: "play", card: cid, targets: t }, c.now)) continue;
      settle(c);
      const g = judge(c, me, known, late) - base;
      if (g > best.gain) best = { gain: g, action: { type: "play", card: cid, targets: t } };
    }
  }
  return best;
}
// In a reaction window, judge reacting against passing. Passing is judged by letting the card resolve.
function bestReaction(s, me, seed) {
  if (s.tasks.length) return null;
  const known = new Set(s.players[me].hand), late = lateness(s);
  const passed = copyGame(s, seed); act(passed, me, { type: "pass" }, passed.now); settle(passed);
  const base = judge(passed, me, known, late);
  let best = { gain: -Infinity, action: null };
  for (const cid of [...new Set(s.players[me].hand)]) {
    if (!canPlay(s, me, cid)) continue;
    for (const t of targetSets(s, me, cid)) {
      const c = copyGame(s, seed);
      if (act(c, me, { type: "play", card: cid, targets: t }, c.now)) continue;
      settle(c);
      const g = judge(c, me, known, late) - base;
      if (g > best.gain) best = { gain: g, action: { type: "play", card: cid, targets: t } };
    }
  }
  return best;
}
// Turn start: take a normal turn, or one of the two special actions (stash a banana / swap out cards).
function turnStartChoice(s, me, seed) {
  const p = s.players[me], known = new Set(p.hand), late = lateness(s);
  const after = (a) => { const c = copyGame(s, seed); if (act(c, me, a, c.now)) return { v: -Infinity, c }; settle(c); return { v: judge(c, me, known, late), c }; };
  const begin = after({ type: "begin" });
  // Value of the turn itself: best card you'd play next, in the copy (whose new card is a random draw).
  if (!begin.c.over && begin.v > -Infinity) { const bp = bestPlay(begin.c, me, seed + 1, (d) => d.type === "action"); if (bp.gain > 0) begin.v += bp.gain; }
  let best = { v: begin.v, a: { type: "begin" } };
  const free = p.bananas.filter((b) => !b.stashed);
  if (free.length && s.bananaDeck.length > 4) {
    const top = maxBy(free, bval);
    // A stashed banana is safe for the rest of the game; worth more the more points there are to lose.
    const st = after({ type: "special", which: "stash", banana: top.id });
    st.v += Math.max(0, bval(top) - 1) * 0.9;
    if (st.v > best.v) best = { v: st.v, a: { type: "special", which: "stash", banana: top.id } };
  }
  const junk = p.hand.filter((cid) => { const d = defOf(s, cid); return d.type !== "scoring" && keepValue(d) < 0.7 && !canPlay(s, me, cid) && d.type !== "action"; });
  if (junk.length >= 3) {
    const rf = after({ type: "special", which: "refill", discard: junk });
    if (rf.v > best.v) best = { v: rf.v, a: { type: "special", which: "refill", discard: junk } };
  }
  return best.a;
}

// ---------- what a bot should be doing right now ----------
// Returns {key, kind} or null. The key changes whenever the bot faces a new decision, so each one is made once.
export function situation(s, me) {
  if (s.over) return null;
  const pr = s.prompts.find((p) => p.pid === me);
  if (pr) return { key: "p" + pr.id, kind: "prompt", deadline: pr.deadline };
  const w = s.window;
  if (w) return w.eligible.includes(me) && !w.passed.includes(me) ? { key: `w${w.kind}${w.deadline}`, kind: "react", deadline: w.deadline } : null;
  if (s.prompts.length || s.tasks.length || s.stack.length) return null;
  if (s.active === me) return s.phase === "turnStart" ? { key: "t" + s.seq, kind: "turnStart" } : { key: "a" + s.seq, kind: "turn" };
  if (s.phase === "play" && s.players[me].hand.some((cid) => defOf(s, cid).type === "anytime" && canPlay(s, me, cid))) return { key: "o" + s.seq, kind: "offTurn" };
  return null;
}

// The move for a situation. Thresholds: how much better than doing nothing a play has to look.
export function decide(s, me, kind, seed = 1) {
  if (kind === "prompt") {
    const p = s.prompts.find((x) => x.pid === me); if (!p) return null;
    return { type: "answer", prompt: p.id, value: quickAnswer(s, p) };
  }
  if (kind === "react") {
    const r = bestReaction(s, me, seed);
    return r && r.action && r.gain > 0.4 ? r.action : { type: "pass" };
  }
  if (kind === "turnStart") return turnStartChoice(s, me, seed);
  if (kind === "turn") {
    const b = bestPlay(s, me, seed);
    return b.action && b.gain > 0.15 ? b.action : { type: "end" };
  }
  if (kind === "offTurn") {
    const b = bestPlay(s, me, seed, (d) => d.type === "anytime");
    return b.action && b.gain > 1 ? b.action : null;
  }
  return null;
}

// How long a bot "thinks" before each kind of move, in ms [min, max].
export const THINK = { prompt: [900, 2000], react: [1300, 2800], turnStart: [900, 1600], turn: [1100, 2200], offTurn: [2200, 4500] };

// Drives the bots for one game. step() is called on the host's timer; doAct(seat, action) applies a move
// and returns an error string or null. One bot moves per step, so moves never land on top of each other.
export class BotDriver {
  constructor(seed = Date.now()) { this.rand = rng(seed); this.plans = new Map(); }
  step(s, seats, now, doAct) {
    if (!s || s.over) return false;
    const due = [];
    for (const me of seats) {
      const sit = situation(s, me);
      if (!sit) { this.plans.delete(me); continue; }
      let plan = this.plans.get(me);
      if (!plan || plan.key !== sit.key) {
        const [a, b] = THINK[sit.kind];
        let at = now + a + this.rand() * (b - a);
        if (sit.deadline) at = Math.min(at, sit.deadline - 700);
        plan = { key: sit.key, kind: sit.kind, at, done: false };
        this.plans.set(me, plan);
      }
      if (!plan.done && now >= plan.at) due.push([me, plan]);
    }
    if (!due.length) return false;
    due.sort((x, y) => x[1].at - y[1].at);
    const [me, plan] = due[0];
    plan.done = true;
    let a = null;
    try { a = decide(s, me, plan.kind, Math.floor(this.rand() * 1e9)); } catch (e) { console.error("Bot error", e); }
    if (!a) {
      // Something went wrong while thinking; never leave the game waiting on a bot.
      if (plan.kind === "turn") a = { type: "end" };
      else if (plan.kind === "turnStart") a = { type: "begin" };
      else if (plan.kind === "react") a = { type: "pass" };
      else if (plan.kind === "prompt") { const p = s.prompts.find((x) => x.pid === me); if (p) a = { type: "answer", prompt: p.id, value: p.kind === "dir" ? "left" : p.options[0] }; }
      if (!a) return false;
    }
    const err = doAct(me, a);
    if (err && a.type === "play") doAct(me, plan.kind === "turn" ? { type: "end" } : { type: "pass" });
    return true;
  }
}

export const BOT_NAMES = ["Chef Gustavo", "Peg Leg Pip", "DJ Split", "Major Mayhem", "Sir Peelsalot", "Riot Rita", "Nana Banana", "Shadow Peel", "Axel Peel", "Monsieur Silence", "El Platano", "Sunburnt Steve", "Lil Chaos", "King Bunch XIV", "Senator Slick", "Glitch", "Ragnar Ripebeard", "Guru Om Nom"];
