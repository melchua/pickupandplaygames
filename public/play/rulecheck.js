// Checks a set of card rules for mistakes the card editor should point out before anyone plays them.
import { compileRules, VOCAB, BLOCK_SPECS } from "./engine.js";

export function checkRules(rules) {
  const out = []; // {card: key|null, msg, level: "error"|"warn"}
  const err = (card, msg) => out.push({ card, msg, level: "error" });
  const warn = (card, msg) => out.push({ card, msg, level: "warn" });
  const keys = new Set();
  let monkeys = 0;
  for (const c of rules.cards || []) {
    const nm = c.name || c.key || "A card";
    if (!c.name?.trim()) err(c.key, "Give the card a name.");
    if (keys.has(c.key)) err(c.key, `${nm}: two cards share the id "${c.key}".`); keys.add(c.key);
    if (!VOCAB.types.includes(c.type)) err(c.key, `${nm}: pick a card type.`);
    if (!(Number.isInteger(c.count) && c.count >= 0 && c.count <= 20)) err(c.key, `${nm}: copies in the deck must be a whole number from 0 to 20.`);
    monkeys += c.count | 0;
    const tk = {};
    (c.targets || []).forEach((t, i) => {
      const where = `${nm}, choice ${i + 1}`;
      if (!VOCAB.pick[t.pick]) return err(c.key, `${where}: pick what the player chooses.`);
      if (tk[t.key]) err(c.key, `${where}: two choices share the name "${t.key}".`);
      if (VOCAB.from[t.pick] && !VOCAB.from[t.pick].includes(t.from)) err(c.key, `${where}: pick who it can come from.`);
      for (const o of t.only || []) {
        const [f, ref] = o.split(":");
        if (!(VOCAB.only[t.pick] || []).some((v) => v === f || v === f + ":")) err(c.key, `${where}: "${o}" doesn't apply to this kind of choice.`);
        if (ref !== undefined && tk[ref] !== "banana") err(c.key, `${where}: "${f}" must point at an earlier banana choice.`);
      }
      if (t.from === "justMoved" && c.react?.window !== "yoink") warn(c.key, `${where}: "bananas that just changed hands" only exist during a Yoink window, so this card can rarely be played.`);
      tk[t.key] = t.pick;
    });
    for (const [i, st] of (c.effect || []).entries()) {
      const spec = BLOCK_SPECS[st.do], where = `${nm}, step ${i + 1}`;
      if (!spec) { err(c.key, `${where}: pick what happens.`); continue; }
      for (const [f, kind] of Object.entries(spec.refs)) {
        const base = kind.replace(/[?[\]]/g, ""), v = st[f];
        if (kind.endsWith("[]")) { if (!(v || []).length) err(c.key, `${where}: choose at least one banana.`); else for (const x of v) if (tk[x] !== base) err(c.key, `${where}: "${x}" isn't a banana the player chooses.`); continue; }
        if (v === undefined || v === "") { if (!kind.endsWith("?")) err(c.key, `${where}: it needs ${VOCAB.pick[base]} that the player chooses. Add that choice above, then pick it here.`); continue; }
        if (tk[v] !== base) err(c.key, `${where}: "${v}" isn't ${VOCAB.pick[base]} the player chooses.`);
      }
      for (const [f, kind] of Object.entries(spec.opts)) {
        if (Array.isArray(kind) && !kind.includes(st[f])) err(c.key, `${where}: choose a setting for "${f}".`);
        if (kind === "number" && !(Number.isInteger(+st[f]) && +st[f] >= 1 && +st[f] <= 10)) err(c.key, `${where}: the number must be 1 to 10.`);
      }
    }
    if ((c.type === "action" || c.type === "anytime") && !(c.effect || []).length) warn(c.key, `${nm}: it doesn't do anything yet. Add a step.`);
    if (c.type === "reaction") {
      const r = c.react || {};
      if (r.window === "yoink") { if ((c.targets || [])[0]?.from !== "justMoved") err(c.key, `${nm}: a Yoink-style card's first choice must be a banana that just changed hands.`); }
      else if (!VOCAB.react.answers.includes(r.answers) || !VOCAB.react.against.includes(r.against) || !VOCAB.react.then.includes(r.then)) err(c.key, `${nm}: choose what this reaction answers and what it does.`);
    }
    if (c.type === "scoring" && !c.score) err(c.key, `${nm}: choose how it scores.`);
  }
  if (monkeys < 36) warn(null, `There are ${monkeys} Monkey Cards in the deck. A 6-player game deals 30 at the start, so keep at least 36.`);
  const b = rules.bananas || {};
  if ((b[1] | 0) < 6) err(null, "Keep at least 6 one-point bananas: every player starts with one.");
  if (!out.some((x) => x.level === "error")) { try { compileRules(rules); } catch (e) { err(null, e.message); } }
  return out;
}
