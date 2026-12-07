// Plays many quick computer games with a set of card rules, to catch a card that breaks the game.
// Used by the card editor (in a worker, see sim-worker.js) and by tests in Node.
import { createGame, act, tick, canPlay, compileRules } from "./engine.js";

const lcg = (seed) => { let a = seed; return () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648); };

function fill(s, pi, cid, r) {
  const k = s.cards[cid], t = {};
  for (const st of s.R.targets[k] || []) {
    if (st.kind === "dir") { t.dir = r() < 0.5 ? "left" : "right"; continue; }
    const o = st.opts(s, pi, t, cid); if (!o.length) { if (st.optional) continue; return null; }
    t[st.key] = o[Math.floor(r() * o.length)];
  }
  return t;
}

export function simulate(rawRules, { games = 200, onProgress } = {}) {
  const R = compileRules(rawRules);
  const rep = { games: 0, finished: 0, stuck: 0, errors: [], turns: 0, plays: {}, wins: [], scores: [], ms: 0 };
  for (const k of R.list) rep.plays[k] = 0;
  const t0 = Date.now();
  const total = R.list.reduce((a, k) => a + (R.defs[k].count | 0), 0);
  if (total < 12) { rep.errors.push({ card: null, msg: `Only ${total} Monkey Cards in the deck. Players need at least 12 to start a game.` }); return rep; }
  for (let g = 0; g < games; g++) {
    const n = 2 + (g % 5), r = lcg(g * 7919 + 13);
    let now = 1e6, last = null, s;
    try {
      s = createGame(Array.from({ length: n }, (_, i) => "P" + i), { seed: g + 1, now, rules: R });
      let steps = 0, turns = 0;
      while (!s.over && steps < 6000) {
        steps++; now += 300 + Math.floor(r() * 900);
        if (s.prompts.length) { const p = s.prompts[0]; last = { k: null, what: "a choice" }; const v = p.kind === "dir" ? "left" : p.options[Math.floor(r() * p.options.length)]; act(s, p.pid, { type: "answer", prompt: p.id, value: v }, now); continue; }
        if (s.phase === "turnStart") {
          const pi = s.active, me = s.players[pi], x = r(); turns++;
          if (x < 0.08 && me.bananas.some((b) => !b.stashed)) act(s, pi, { type: "special", which: "stash", banana: me.bananas.find((b) => !b.stashed).id }, now);
          else if (x < 0.12) act(s, pi, { type: "special", which: "refill", discard: me.hand.slice(0, 3) }, now);
          else act(s, pi, { type: "begin" }, now);
          continue;
        }
        const order = s.players.map((_, i) => i).sort(() => r() - 0.5);
        let did = false;
        for (const pi of order) {
          for (const cid of [...s.players[pi].hand]) {
            if (!canPlay(s, pi, cid) || r() < 0.45) continue;
            const t = fill(s, pi, cid, r); if (!t) continue;
            last = { k: s.cards[cid] };
            if (act(s, pi, { type: "play", card: cid, targets: t }, now)) continue;
            rep.plays[s.cards[cid]]++; did = true; break;
          }
          if (did) break;
        }
        if (!did) {
          if (s.window) { for (const i of s.window.eligible) if (r() < 0.5) act(s, i, { type: "pass" }, now); tick(s, now); }
          else if (!s.stack.length && r() < 0.5) act(s, s.active, { type: "end" }, now);
          else tick(s, now);
        }
      }
      rep.turns += turns;
      if (s.over) { rep.finished++; rep.scores.push(Math.max(...s.over.scores.map((x) => x.total))); }
      else rep.stuck++;
    } catch (e) {
      if (rep.errors.length < 20) rep.errors.push({ card: last?.k || null, msg: e.message, players: n });
    }
    rep.games++;
    if (onProgress && g % 10 === 9) onProgress(rep.games / games);
  }
  rep.ms = Date.now() - t0;
  return rep;
}
