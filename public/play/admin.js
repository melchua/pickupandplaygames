// Bananarchy card editor (/play/admin). Edits card recipes as data, tests them with simulated games,
// and lets this browser's rooms play with the draft. Drafts live in this browser only (localStorage).
import { OFFICIAL_RULES, VOCAB, BLOCK_SPECS } from "./engine.js";
import { checkRules } from "./rulecheck.js";
import { cardSvg } from "./cardart.js";

const KEY = "bn-house-rules";
const $ = (sel) => document.querySelector(sel);
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = (x) => JSON.parse(JSON.stringify(x));
const OFF = clone(OFFICIAL_RULES);
const offCard = (k) => OFF.cards.find((c) => c.key === k);

// ---------- words for the vocabulary ----------
const TYPE = { action: "Action", anytime: "Anytime", reaction: "Reaction", scoring: "Scoring" };
const TYPE_HELP = { action: "Only on your own turn, one per turn.", anytime: "Anyone can play it during the active player's turn.", reaction: "Played right after another card, to answer it.", scoring: "Kept in hand and counted at the end." };
const PICK = { banana: "A banana", player: "A player", hand: "One of their own cards", dir: "Left or right" };
const FROM = { others: "from other players", neighbours: "from their neighbours", anyone: "from anyone, including them", justMoved: "that just changed hands" };
const PFROM = { others: "other than them", anyone: "anyone, including them" };
const ONLY = { notRotten: "not rotten", hasCards: "who has cards in hand", hasBananas: "who has unstashed bananas", mostBananas: "with the most unstashed bananas", notOwnerOf: "not the owner of", notSameAs: "not the same banana as" };
const BLOCK = {
  drawBananas: "Draw Banana Cards", everyoneDrawsBanana: "Everyone draws a Banana Card", drawMonkeyCards: "Draw Monkey Cards",
  stealBanana: "Take a banana for yourself", giveBanana: "Give a banana to a player", swapTwoBananas: "Swap two bananas",
  swapAllBananas: "Swap all unstashed bananas with a player", passAllBananas: "Everyone passes their unstashed bananas",
  handOutBananas: "Hand out a player's bananas", rotBanana: "Make a banana rotten", returnBananasToPile: "Shuffle bananas back into the pile",
  eatBanana: "Discard (eat) a banana", everyoneDiscardsBanana: "Everyone discards one of their bananas",
  grabRandomCards: "Take random Monkey Cards from a player", giveCard: "Give one of your cards to a player",
  swapHands: "Swap hands with a player", lookAndTakeCard: "Look at a player's hand and take a card",
};
const FIELD = { banana: "Which banana", to: "To", a: "Banana", b: "Swap with", with: "With", dir: "Direction", from: "From", bananas: "Bananas", card: "Which card", except: "Leave out", count: "How many", order: "Order", chooser: "Who chooses", then: "Then" };
const OPT = {
  stealBanana: { from: { others: "only from other players", neighbours: "only from their neighbours", anyone: "from anyone else" } },
  returnBananasToPile: { from: { others: "only other players' bananas", anyone: "anyone's bananas" } },
  eatBanana: { from: { others: "only other players' bananas", anyone: "anyone's bananas" } },
  everyoneDrawsBanana: { order: { clockwise: "starting with you, in turn order", reverse: "starting with you, in reverse order" } },
  handOutBananas: { to: { everyoneElse: "one to each other player", theirNeighbours: "one to each of their neighbours" }, chooser: { owner: "the player who owns them", me: "you" } },
  lookAndTakeCard: { then: { keep: "keep it", play: "play it right away" } },
};
const RX = { answers: { any: "any card, even another reaction", monkey: "an Action or Anytime card", action: "an Action card", anytime: "an Anytime card" }, against: { anyone: "whoever it targets", me: "only when it targets you", others: "only when it targets someone else" }, then: { cancel: "cancel it", slip: "cancel it and play it yourself" } };
const SCORE = { "rottenWorth:1": "Rotten bananas are worth 1 point (instead of −1)", "unripeWorth:1": "Unripe bananas are worth 1 point (instead of 0)", "bonus:bestBanana": "Your best banana counts twice", "bonus:bananaTypes": "+1 point for each type of banana you have" };

// ---------- state ----------
let saved = null;
try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { /* private mode */ }
const S = { rules: saved?.rules?.cards ? saved.rules : clone(OFF), on: !!saved?.on, sel: null, q: "", test: null, testFor: "" };
S.sel = S.rules.cards[0]?.key;
function save() {
  S.rules.name = "draft card rules";
  try { localStorage.setItem(KEY, JSON.stringify({ on: S.on, rules: S.rules, savedAt: Date.now() })); } catch { toast("Couldn't save in this browser (private mode?)."); }
}
const card = () => S.rules.cards.find((c) => c.key === S.sel);
const artOf = (c) => (c.art === undefined ? (offCard(c.key) ? c.key : "") : c.art);
const IMG = (c) => (artOf(c) ? `/play/cards/${artOf(c)}.webp` : cardSvg(c));
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2800); }
function diff() {
  const now = new Map(S.rules.cards.map((c) => [c.key, c]));
  const edited = [], added = [], removed = [];
  for (const c of S.rules.cards) { const o = offCard(c.key); if (!o) added.push(c.key); else if (JSON.stringify(o) !== JSON.stringify(c)) edited.push(c.key); }
  for (const o of OFF.cards) if (!now.has(o.key)) removed.push(o.key);
  const deck = JSON.stringify([OFF.bananas, OFF.handSize]) !== JSON.stringify([S.rules.bananas, S.rules.handSize]);
  return { edited, added, removed, deck, any: edited.length + added.length + removed.length > 0 || deck };
}

// ---------- plain-English summary ----------
function tname(c, key) { const i = (c.targets || []).findIndex((t) => t.key === key); return i < 0 ? `(missing choice “${key}”)` : `choice ${i + 1}`; }
function describeTarget(c, t) {
  if (t.pick === "dir") return "left or right";
  if (t.pick === "hand") return "one of their own cards";
  const only = (t.only || []).map((o) => { const [f, r] = o.split(":"); return r ? `${ONLY[f]} ${tname(c, r)}` : ONLY[f]; });
  const base = t.pick === "banana" ? `an unstashed banana ${FROM[t.from] || ""}` : `a player ${PFROM[t.from] || ""}`;
  return [base, ...only].join(", ") + (t.optional ? " (can be skipped if there's none)" : "");
}
function describeStep(c, st) {
  const r = (f) => tname(c, st[f]), n = Math.max(1, st.count | 0), pl = (w) => (n === 1 ? `a ${w}` : `${n} ${w}s`);
  switch (st.do) {
    case "drawBananas": return `Draw ${pl("Banana Card")}.`;
    case "everyoneDrawsBanana": return `Everyone draws a Banana Card, ${OPT.everyoneDrawsBanana.order[st.order] || ""}.`;
    case "drawMonkeyCards": return `Draw ${pl("Monkey Card")}.`;
    case "stealBanana": return `Take the banana from ${r("banana")} for yourself (${OPT.stealBanana.from[st.from] || ""}).`;
    case "giveBanana": return `Give the banana from ${r("banana")} to the player from ${r("to")}.`;
    case "swapTwoBananas": return `Swap the bananas from ${r("a")} and ${r("b")} between their owners.`;
    case "swapAllBananas": return `Swap all your unstashed bananas with the player from ${r("with")}.`;
    case "passAllBananas": return `Everyone passes their unstashed bananas in the direction from ${r("dir")}.`;
    case "handOutBananas": return `The player from ${r("from")} gives away bananas, ${OPT.handOutBananas.to[st.to] || ""}. ${st.chooser === "me" ? "You" : "They"} choose which.`;
    case "rotBanana": return `Flip the banana from ${r("banana")} to rotten.`;
    case "returnBananasToPile": return `Shuffle the bananas from ${(st.bananas || []).map((k) => tname(c, k)).join(" and ") || "(none)"} back into the banana pile.`;
    case "eatBanana": return `Discard the banana from ${r("banana")}.`;
    case "everyoneDiscardsBanana": return "Everyone with unstashed bananas picks one to discard.";
    case "grabRandomCards": return `Take ${n === 1 ? "a random Monkey Card" : `${n} random Monkey Cards`} from the player from ${r("from")}${st.except ? `, not counting the card from ${r("except")}` : ""}.`;
    case "giveCard": return `Give your card from ${r("card")} to the player from ${r("to")}. (If you can't, the rest of the card stops.)`;
    case "swapHands": return `Swap hands with the player from ${r("with")}.`;
    case "lookAndTakeCard": return `Look at the hand of the player from ${r("from")}, take one card and ${OPT.lookAndTakeCard.then[st.then] || ""}.`;
  }
  return "(pick a step)";
}

// ---------- rendering ----------
function render() {
  const a = document.activeElement, fsel = a && a !== document.body ? (a.id ? `#${a.id}` : ["sc", "i", "f", "x", "act"].filter((k) => a.dataset[k] !== undefined).map((k) => `[data-${k}="${CSS.escape(a.dataset[k])}"]`).join("")) : "";
  const range = a && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd] : null;
  draw();
  if (fsel) { const el = document.querySelector(fsel); if (el) { el.focus({ preventScroll: true }); if (range) try { el.setSelectionRange(...range); } catch { /* not a text field */ } } }
}
function draw() {
  const d = diff(), probs = checkRules(S.rules), errs = probs.filter((p) => p.level === "error");
  $("#admin").innerHTML = `
  <header class="top">
    <div class="ti"><h1>Card editor</h1><span class="pillx ${d.any ? "draft" : ""}">${d.any ? `Draft: ${[d.edited.length && `${d.edited.length} edited`, d.added.length && `${d.added.length} new`, d.removed.length && `${d.removed.length} removed`, d.deck && "deck changed"].filter(Boolean).join(", ")}` : "Same as the official rules"}</span></div>
    <div class="acts">
      <button class="btn primary" data-act="test">Test it</button>
      <button class="btn ${S.on ? "on" : ""}" data-act="toggle" aria-pressed="${S.on}">${S.on ? "✓ Used in my games" : "Use in my games"}</button>
      <button class="btn" data-act="download">Download rules file</button>
      <label class="btn file">Import<input type="file" accept=".js,.json,.txt" data-act="import" hidden></label>
      <button class="btn ghost" data-act="reset">Reset to official</button>
    </div>
  </header>
  <p class="intro">Changes save in this browser as you go. <b>Use in my games</b> makes rooms you create at <a href="/play" target="_blank" rel="noopener">/play</a> on this device play with your draft, and your friends get it automatically. To make it official for everyone, download the rules file and send it to Claude.</p>
  ${errs.length ? `<div class="probs top-probs"><b>${errs.length} problem${errs.length > 1 ? "s" : ""} to fix before testing or playing:</b><ul>${errs.slice(0, 6).map((p) => `<li>${p.card ? `<button class="linkish" data-act="sel" data-k="${esc(p.card)}">${esc(p.msg)}</button>` : esc(p.msg)}</li>`).join("")}</ul></div>` : ""}
  ${testHTML()}
  <div class="grid">
    <aside class="list">
      <div class="row"><input id="q" type="search" placeholder="Find a card" value="${esc(S.q)}" aria-label="Find a card"><button class="btn small" data-act="new">+ New card</button></div>
      ${VOCAB.types.map((ty) => { const cs = S.rules.cards.filter((c) => c.type === ty && (!S.q || c.name.toLowerCase().includes(S.q.toLowerCase()))); return cs.length ? `<h4>${TYPE[ty]} <span>${cs.reduce((a, c) => a + (c.count | 0), 0)} cards</span></h4>${cs.map((c) => listItem(c, d, probs)).join("")}` : ""; }).join("")}
      ${d.removed.length ? `<h4>Removed</h4>${d.removed.map((k) => `<button class="li gone" data-act="restore" data-k="${esc(k)}"><span>${esc(offCard(k).name)}</span><em>Put back</em></button>`).join("")}` : ""}
    </aside>
    <section class="edit">${card() ? editHTML(card(), probs) : `<p class="empty">Pick a card on the left.</p>`}</section>
  </div>
  ${deckHTML()}`;
}
function listItem(c, d, probs) {
  const tag = d.added.includes(c.key) ? "new" : d.edited.includes(c.key) ? "edited" : "";
  const bad = probs.some((p) => p.card === c.key && p.level === "error");
  return `<button class="li ${c.key === S.sel ? "sel" : ""}" data-act="sel" data-k="${esc(c.key)}"><img src="${IMG(c)}" alt="" loading="lazy"><span class="nm">${esc(c.name)}</span><span class="ct">×${c.count | 0}</span>${bad ? `<em class="bad">fix</em>` : tag ? `<em class="${tag}">${tag}</em>` : ""}</button>`;
}
function sel(attrs, opts, value, blank) {
  return `<select ${attrs}>${blank ? `<option value="">${esc(blank)}</option>` : ""}${Object.entries(opts).map(([v, t]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
}
function refOpts(c, kind) { const o = {}; (c.targets || []).forEach((t, i) => { if (t.pick === kind) o[t.key] = `Choice ${i + 1}: ${t.label || PICK[t.pick]}`; }); return o; }

function editHTML(c, probs) {
  const off = offCard(c.key), mine = probs.filter((p) => p.card === c.key);
  const usesSteps = c.type === "action" || c.type === "anytime" || (c.type === "reaction" && c.react?.window === "yoink");
  return `
  <div class="cardhead">
    <figure><img class="preview" src="${IMG(c)}" alt="${esc(c.name)}"><figcaption>${artOf(c) ? "Printed art" : "Drawn from the text"}</figcaption></figure>
    <div class="fields">
      <label class="fl">Name<input data-sc="card" data-f="name" value="${esc(c.name)}" maxlength="40"></label>
      <div class="two">
        <label class="fl">Type${sel(`data-sc="card" data-f="type"`, TYPE, c.type)}</label>
        <label class="fl">Copies in the deck<input type="number" min="0" max="20" data-sc="card" data-f="count" value="${c.count | 0}"></label>
      </div>
      <p class="hint">${esc(TYPE_HELP[c.type] || "")}</p>
      <label class="fl">Text printed on the card<textarea rows="3" data-sc="card" data-f="text" maxlength="160">${esc(c.text)}</textarea></label>
      <label class="fl">Picture${sel(`data-sc="card" data-f="art"`, { ...(off || artOf(c) ? { [artOf(c) || c.key]: "Printed card art" } : {}), "": "Draw it from the name and text" }, artOf(c))}</label>
      ${artOf(c) && off && (c.text !== off.text || c.name !== off.name) ? `<p class="hint warn">You changed the text, but the printed art still shows the old wording. Switch the picture to “Draw it from the name and text” to show the new text.</p>` : ""}
    </div>
  </div>
  ${mine.length ? `<div class="probs">${mine.map((p) => `<p class="${p.level}">${esc(p.msg)}</p>`).join("")}</div>` : ""}
  ${c.type === "reaction" ? reactHTML(c) : ""}
  ${c.type === "scoring" ? `<h3>How it scores</h3>${sel(`data-sc="score"`, SCORE, c.score ? Object.entries(c.score).map(([k, v]) => `${k}:${v}`)[0] : "", "Choose…")}` : ""}
  ${usesSteps ? `
  <h3>1. When played, the player chooses</h3>
  <ol class="rows">${(c.targets || []).map((t, i) => targetRow(c, t, i)).join("") || `<li class="none">Nothing. It just happens.</li>`}</ol>
  ${c.react?.window === "yoink" ? "" : `<div class="add">${sel(`data-act="addtarget"`, PICK, "", "+ Add a choice…")}</div>`}
  <h3>2. Then, in order</h3>
  <ol class="rows">${(c.effect || []).map((st, i) => stepRow(c, st, i)).join("") || `<li class="none">No steps yet.</li>`}</ol>
  <div class="add">${sel(`data-act="addstep"`, BLOCK, "", "+ Add a step…")}</div>
  ${c.type !== "reaction" ? `<label class="chk"><input type="checkbox" data-sc="card" data-f="hitsEveryone" ${c.hitsEveryone ? "checked" : ""}> Counts as played against everyone who has bananas (so anyone can Block or Shield it)</label>` : ""}
  <div class="english"><b>In plain English:</b> ${(c.targets || []).length ? `The player picks ${(c.targets || []).map((t, i) => `(${i + 1}) ${esc(describeTarget(c, t))}`).join("; ")}. ` : ""}${(c.effect || []).map((st) => esc(describeStep(c, st))).join(" ")}</div>` : ""}
  <div class="row foot">
    <button class="btn small" data-act="dup">Duplicate</button>
    ${off && JSON.stringify(off) !== JSON.stringify(c) ? `<button class="btn small" data-act="revert">Undo my changes to this card</button>` : ""}
    <button class="btn small danger" data-act="del">Remove from the deck</button>
  </div>`;
}
function targetRow(c, t, i) {
  const earlierBananas = {}; (c.targets || []).slice(0, i).forEach((x, j) => { if (x.pick === "banana") earlierBananas[x.key] = `choice ${j + 1}`; });
  const onlyBits = (VOCAB.only[t.pick] || []).map((o) => {
    if (o.endsWith(":")) {
      const f = o.slice(0, -1), cur = (t.only || []).find((x) => x.startsWith(o))?.split(":")[1] || "";
      return Object.keys(earlierBananas).length ? `<label class="mini">${ONLY[f]} ${sel(`data-sc="t" data-i="${i}" data-f="onlyref" data-x="${f}"`, earlierBananas, cur, "—")}</label>` : "";
    }
    return `<label class="mini"><input type="checkbox" data-sc="t" data-i="${i}" data-f="only" data-x="${o}" ${(t.only || []).includes(o) ? "checked" : ""}> ${ONLY[o]}</label>`;
  }).join("");
  return `<li><div class="rowhead"><b>Choice ${i + 1}</b>
      ${sel(`data-sc="t" data-i="${i}" data-f="pick"`, PICK, t.pick)}
      ${VOCAB.from[t.pick] ? sel(`data-sc="t" data-i="${i}" data-f="from"`, t.pick === "banana" ? FROM : PFROM, t.from) : ""}
      <span class="sp"></span>${moveBtns("t", i, c.targets.length)}</div>
    ${onlyBits ? `<div class="mini-row">Only ${onlyBits}</div>` : ""}
    <div class="mini-row"><label class="mini grow">Prompt shown to the player <input data-sc="t" data-i="${i}" data-f="label" value="${esc(t.label || "")}" maxlength="60"></label>
      ${t.pick !== "dir" ? `<label class="mini"><input type="checkbox" data-sc="t" data-i="${i}" data-f="optional" ${t.optional ? "checked" : ""}> can be skipped</label>` : ""}
      ${t.pick === "player" ? `<label class="mini"><input type="checkbox" data-sc="t" data-i="${i}" data-f="notVictim" ${t.notVictim ? "checked" : ""}> they're receiving, not being hit</label>` : ""}</div></li>`;
}
function stepRow(c, st, i) {
  const spec = BLOCK_SPECS[st.do] || { refs: {}, opts: {} };
  const refs = Object.entries(spec.refs).map(([f, kind]) => {
    const base = kind.replace(/[?[\]]/g, ""), o = refOpts(c, base);
    if (kind.endsWith("[]")) return `<span class="mini">${FIELD[f]}: ${Object.entries(o).map(([k, t]) => `<label><input type="checkbox" data-sc="s" data-i="${i}" data-f="${f}" data-x="${esc(k)}" ${(st[f] || []).includes(k) ? "checked" : ""}> ${esc(t)}</label>`).join(" ") || "add a banana choice first"}</span>`;
    return `<label class="mini">${FIELD[f]} ${sel(`data-sc="s" data-i="${i}" data-f="${f}"`, o, st[f] ?? "", kind.endsWith("?") ? "(nothing)" : Object.keys(o).length ? "Choose…" : `add “${PICK[base].toLowerCase()}” as a choice first`)}</label>`;
  });
  const opts = Object.entries(spec.opts).map(([f, kind]) => kind === "number"
    ? `<label class="mini">${FIELD[f]} <input type="number" min="1" max="10" data-sc="s" data-i="${i}" data-f="${f}" value="${st[f] ?? 1}" style="width:64px"></label>`
    : `<label class="mini">${FIELD[f]} ${sel(`data-sc="s" data-i="${i}" data-f="${f}"`, OPT[st.do]?.[f] || Object.fromEntries(kind.map((k) => [k, k])), st[f] ?? "")}</label>`);
  return `<li><div class="rowhead"><b>Step ${i + 1}</b>${sel(`data-sc="s" data-i="${i}" data-f="do"`, BLOCK, st.do)}<span class="sp"></span>${moveBtns("s", i, c.effect.length)}</div>
    ${refs.length + opts.length ? `<div class="mini-row">${[...refs, ...opts].join("")}</div>` : ""}<p class="say">${esc(describeStep(c, st))}</p></li>`;
}
function moveBtns(sc, i, n) { return `<button class="ib" data-act="up" data-sc="${sc}" data-i="${i}" ${i ? "" : "disabled"} aria-label="Move up">↑</button><button class="ib" data-act="down" data-sc="${sc}" data-i="${i}" ${i < n - 1 ? "" : "disabled"} aria-label="Move down">↓</button><button class="ib" data-act="rm" data-sc="${sc}" data-i="${i}" aria-label="Remove">✕</button>`; }
function reactHTML(c) {
  const r = c.react || {}, yo = r.window === "yoink";
  return `<h3>How it reacts</h3>
  <div class="mini-row">${sel(`data-sc="react" data-f="kind"`, { cancel: "It answers a card someone just played", yoink: "It steals a banana that just changed hands (like Yoink)" }, yo ? "yoink" : "cancel")}</div>
  ${yo ? "" : `<div class="mini-row"><label class="mini">Answers ${sel(`data-sc="react" data-f="answers"`, RX.answers, r.answers || "", "Choose…")}</label>
  <label class="mini">When ${sel(`data-sc="react" data-f="against"`, RX.against, r.against || "", "Choose…")}</label>
  <label class="mini">And ${sel(`data-sc="react" data-f="then"`, RX.then, r.then || "", "Choose…")}</label></div>
  <p class="english"><b>In plain English:</b> Right after someone else plays ${esc(RX.answers[r.answers] || "a card")}, ${esc(RX.against[r.against] || "")}, you can ${esc(RX.then[r.then] || "…")}.</p>`}`;
}
function deckHTML() {
  const b = S.rules.bananas || {};
  return `<section class="deck"><h3>Banana pile and hand size</h3><div class="mini-row">
    ${[["0", "Unripe (0 points)"], ["1", "1 point"], ["2", "2 points"], ["3", "3 points"]].map(([v, t]) => `<label class="mini">${t} <input type="number" min="0" max="40" data-sc="deck" data-f="b${v}" value="${b[v] | 0}" style="width:70px"></label>`).join("")}
    <label class="mini">Monkey Cards in each hand <input type="number" min="3" max="8" data-sc="deck" data-f="handSize" value="${S.rules.handSize || 5}" style="width:70px"></label></div>
    <p class="hint">Every player starts with one 1-point banana. The game ends when the last banana is drawn, so a bigger pile means a longer game.</p></section>`;
}
function testHTML() {
  const t = S.test; if (!t) return "";
  if (t.running) return `<section class="test"><b>Playing ${t.games} computer games…</b><div class="bar"><i style="width:${Math.round(t.progress * 100)}%"></i></div></section>`;
  if (t.failed) return `<section class="test bad"><b>The test couldn't run:</b> ${esc(t.failed)} <button class="linkish" data-act="closetest">Close</button></section>`;
  const r = t.rep, stale = S.testFor !== JSON.stringify(S.rules), name = (k) => S.rules.cards.find((c) => c.key === k)?.name || k;
  const ok = !r.errors.length && !r.stuck;
  const plays = Object.entries(r.plays).filter(([k]) => S.rules.cards.find((c) => c.key === k)?.type !== "scoring").sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...plays.map((p) => p[1]));
  return `<section class="test ${ok ? "good" : "bad"}">
    <div class="row split"><h3>${ok ? `✓ All ${r.games} test games finished` : `${r.errors.length ? `${r.errors.length} game${r.errors.length > 1 ? "s" : ""} crashed` : ""}${r.errors.length && r.stuck ? " and " : ""}${r.stuck ? `${r.stuck} got stuck` : ""}`}</h3><button class="linkish" data-act="closetest">Close</button></div>
    ${stale ? `<p class="hint warn">You've changed the rules since this test. Run it again to check the new version.</p>` : ""}
    <p>${r.games} games with 2 to 6 computer players picking at random: about ${Math.round(r.turns / Math.max(1, r.games))} turns per game, winners scored ${r.scores.length ? `${Math.min(...r.scores)} to ${Math.max(...r.scores)} points (average ${(r.scores.reduce((a, x) => a + x, 0) / r.scores.length).toFixed(1)})` : "nothing"}. Took ${(r.ms / 1000).toFixed(1)} s.</p>
    ${r.errors.map((e) => `<p class="error">${e.card ? `<b>${esc(name(e.card))}</b> broke a ${e.players}-player game: ` : ""}${esc(e.msg)}</p>`).join("")}
    <details><summary>How often each card got played</summary><div class="plays">${plays.map(([k, n]) => `<div class="pr ${n ? "" : "zero"}"><span>${esc(name(k))}</span><i style="width:${(n / max) * 100}%"></i><b>${n}</b></div>`).join("")}</div>
    <p class="hint">Cards played 0 times may never have a valid target. Reactions get played less because they need the right moment.</p></details>
  </section>`;
}
function refreshCardBits(c) {
  const eng = $(".english"); const says = document.querySelectorAll(".say");
  (c.effect || []).forEach((st, i) => { if (says[i]) says[i].textContent = describeStep(c, st); });
  if (eng && c.type !== "reaction" && c.type !== "scoring") eng.innerHTML = `<b>In plain English:</b> ${(c.targets || []).length ? `The player picks ${(c.targets || []).map((t, i) => `(${i + 1}) ${esc(describeTarget(c, t))}`).join("; ")}. ` : ""}${(c.effect || []).map((st) => esc(describeStep(c, st))).join(" ")}`;
  const img = $(".preview"); if (img) img.src = IMG(c);
  const li = document.querySelector(`.li[data-k="${CSS.escape(c.key)}"]`);
  if (li) { li.querySelector(".nm").textContent = c.name; li.querySelector("img").src = IMG(c); li.querySelector(".ct").textContent = "×" + (c.count | 0); }
}

// ---------- editing ----------
function setField(el, live) {
  const c = card(), sc = el.dataset.sc, f = el.dataset.f, i = +el.dataset.i;
  const val = el.type === "checkbox" ? el.checked : el.type === "number" ? Math.max(0, parseInt(el.value, 10) || 0) : el.value;
  if (sc === "deck") {
    if (f === "handSize") S.rules.handSize = Math.min(8, Math.max(3, val || 5));
    else { S.rules.bananas = { ...S.rules.bananas, [f.slice(1)]: val }; }
  } else if (sc === "card") {
    if (f === "hitsEveryone") { if (val) c.hitsEveryone = true; else delete c.hitsEveryone; }
    else if (f === "type") {
      c.type = val;
      if (val === "reaction" && !c.react) { c.react = { answers: "any", against: "anyone", then: "cancel" }; c.targets = []; c.effect = []; }
      if (val !== "reaction") delete c.react;
      if (val === "scoring") { c.targets = []; c.effect = []; c.score ||= { bonus: "bananaTypes" }; } else delete c.score;
    } else if (f === "count") c.count = Math.min(20, val);
    else if (f === "art") { if (offCard(c.key) && val === c.key) delete c.art; else c.art = val; }
    else c[f] = val;
  } else if (sc === "t") {
    const t = c.targets[i];
    if (f === "pick") { const old = t.key; Object.assign(t, freshTarget(c, val)); renameRefs(c, old, t.key); }
    else if (f === "only") { const x = el.dataset.x; t.only = (t.only || []).filter((o) => o !== x); if (val) t.only.push(x); if (!t.only.length) delete t.only; }
    else if (f === "onlyref") { const x = el.dataset.x; t.only = (t.only || []).filter((o) => !o.startsWith(x + ":")); if (val) t.only.push(`${x}:${val}`); if (!t.only.length) delete t.only; }
    else if (f === "optional" || f === "notVictim") { if (val) t[f] = true; else delete t[f]; }
    else t[f] = val;
  } else if (sc === "s") {
    const st = c.effect[i];
    if (f === "do") c.effect[i] = freshStep(c, val);
    else if (el.type === "checkbox") { const x = el.dataset.x; st[f] = (st[f] || []).filter((k) => k !== x); if (val) st[f].push(x); }
    else if (el.type === "number") st[f] = Math.min(10, Math.max(1, val));
    else if (val === "") delete st[f]; else st[f] = val;
  } else if (sc === "react") {
    if (f === "kind") {
      if (val === "yoink") { c.react = { window: "yoink" }; c.targets = [{ key: "banana", pick: "banana", from: "justMoved", label: "Yoink which banana?" }]; c.effect = [{ do: "stealBanana", banana: "banana", from: "anyone" }]; }
      else { c.react = { answers: "any", against: "anyone", then: "cancel" }; c.targets = []; c.effect = []; }
    } else c.react = { ...c.react, [f]: val };
  } else if (sc === "score") {
    const [k, v] = val.split(":"); c.score = val ? { [k]: k === "bonus" ? v : +v } : undefined;
  }
  save();
  if (live) refreshCardBits(c); else render();
}
function freshTarget(c, pick) {
  let n = 1, key = pick; while ((c.targets || []).some((t) => t.key === key)) key = pick + ++n;
  const t = { key, pick, label: { banana: "Pick a banana", player: "Pick a player", hand: "Tap one of your cards", dir: "Which way?" }[pick] };
  if (pick === "banana") t.from = "others"; if (pick === "player") t.from = "others";
  return t;
}
function freshStep(c, name) {
  const spec = BLOCK_SPECS[name], st = { do: name };
  for (const [f, kind] of Object.entries(spec.refs)) {
    const base = kind.replace(/[?[\]]/g, ""), ks = (c.targets || []).filter((t) => t.pick === base).map((t) => t.key);
    if (kind.endsWith("[]")) st[f] = ks.slice(0, 2); else if (!kind.endsWith("?") && ks.length) st[f] = (f === "b" && ks[1]) || ks[0];
  }
  for (const [f, kind] of Object.entries(spec.opts)) st[f] = kind === "number" ? 1 : kind[0];
  return st;
}
function renameRefs(c, from, to) {
  if (from === to) return;
  for (const st of c.effect || []) for (const f of Object.keys(BLOCK_SPECS[st.do]?.refs || {})) { if (st[f] === from) st[f] = to; if (Array.isArray(st[f])) st[f] = st[f].map((k) => (k === from ? to : k)); }
  for (const t of c.targets || []) if (t.only) t.only = t.only.map((o) => o.replace(new RegExp(`:${from}$`), `:${to}`));
}
function uniqueKey(base) { let k = base.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 16) || "card", n = 1; const k0 = k; while (S.rules.cards.some((c) => c.key === k)) k = k0 + ++n; return k; }

document.addEventListener("input", (e) => {
  if (e.target.id === "q") { S.q = e.target.value; render(); return; }
  const el = e.target.closest("[data-sc]"); if (!el || el.tagName === "SELECT" || el.type === "checkbox") return;
  setField(el, true);
});
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.dataset.act === "addtarget") { const c = card(); c.targets = [...(c.targets || []), freshTarget(c, el.value)]; save(); return render(); }
  if (el.dataset.act === "addstep") { const c = card(); c.effect = [...(c.effect || []), freshStep(c, el.value)]; save(); return render(); }
  if (el.dataset.act === "import") return importFile(el.files[0]);
  if (!el.dataset.sc) return;
  // Typing fields are saved as you type; re-rendering here would steal focus from the next field you clicked.
  const typing = el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && el.type !== "checkbox");
  if (typing) { setField(el, true); setTimeout(() => { if (!document.activeElement?.matches?.("input, textarea, select")) render(); }, 0); }
  else setField(el, false);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b || b.tagName === "SELECT" || b.tagName === "INPUT") return;
  const c = card(), a = b.dataset.act, i = +b.dataset.i;
  const list = b.dataset.sc === "t" ? c?.targets : c?.effect;
  switch (a) {
    case "sel": S.sel = b.dataset.k; render(); document.querySelector(".edit")?.scrollIntoView({ behavior: "smooth", block: "start" }); return;
    case "up": case "down": { const j = a === "up" ? i - 1 : i + 1; [list[i], list[j]] = [list[j], list[i]]; break; }
    case "rm": { const [gone] = list.splice(i, 1); if (b.dataset.sc === "t") for (const st of c.effect || []) for (const [f] of Object.entries(BLOCK_SPECS[st.do]?.refs || {})) { if (st[f] === gone.key) delete st[f]; if (Array.isArray(st[f])) st[f] = st[f].filter((k) => k !== gone.key); } break; }
    case "new": { const k = uniqueKey("newcard"); S.rules.cards.push({ key: k, name: "New card", type: "action", count: 1, text: "Draw a Banana Card from the deck", art: "", targets: [], effect: [{ do: "drawBananas", count: 1 }] }); S.sel = k; break; }
    case "dup": { const k = uniqueKey(c.key); const n = { ...clone(c), key: k, name: c.name + " (copy)", art: artOf(c) }; S.rules.cards.splice(S.rules.cards.indexOf(c) + 1, 0, n); S.sel = k; break; }
    case "del": if (!confirm(`Remove ${c.name} from the deck?${offCard(c.key) ? " You can put it back from the Removed list." : ""}`)) return; S.rules.cards.splice(S.rules.cards.indexOf(c), 1); S.sel = S.rules.cards[0]?.key; break;
    case "revert": S.rules.cards[S.rules.cards.indexOf(c)] = clone(offCard(c.key)); break;
    case "restore": { const o = clone(offCard(b.dataset.k)); const at = OFF.cards.findIndex((x) => x.key === o.key); S.rules.cards.splice(Math.min(at, S.rules.cards.length), 0, o); S.sel = o.key; break; }
    case "reset": if (!confirm("Throw away all your changes and go back to the official rules?")) return; S.rules = clone(OFF); S.sel = S.rules.cards[0].key; S.test = null; break;
    case "toggle": if (!S.on && checkRules(S.rules).some((p) => p.level === "error")) return toast("Fix the problems in red first."); S.on = !S.on; toast(S.on ? "Rooms you create on this device now use your draft." : "Rooms you create use the official rules again."); break;
    case "download": return download();
    case "test": return runTest();
    case "closetest": S.test = null; break;
    default: return;
  }
  save(); render();
});

// ---------- test, download, import ----------
let worker = null;
function runTest() {
  if (checkRules(S.rules).some((p) => p.level === "error")) return toast("Fix the problems in red first.");
  worker?.terminate();
  worker = new Worker("/play/sim-worker.js?v=1", { type: "module" });
  const games = 300, snapshot = JSON.stringify(S.rules);
  S.test = { running: true, progress: 0, games }; render();
  worker.onmessage = (e) => {
    if (e.data.progress !== undefined) { S.test.progress = e.data.progress; const i = $(".test .bar i"); if (i) i.style.width = Math.round(e.data.progress * 100) + "%"; return; }
    S.test = e.data.done ? { rep: e.data.done } : { failed: e.data.failed }; S.testFor = snapshot; worker.terminate(); worker = null; render();
    $(".test")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };
  worker.onerror = (e) => { S.test = { failed: e.message || "The test worker failed to start." }; render(); };
  worker.postMessage({ rules: JSON.parse(snapshot), games });
}
function download() {
  const d = diff();
  const head = `// Bananarchy card rules, exported from the card editor on ${new Date().toISOString().slice(0, 10)}.\n// Changes from the official rules: ${[d.edited.length && `edited ${d.edited.join(", ")}`, d.added.length && `new ${d.added.join(", ")}`, d.removed.length && `removed ${d.removed.join(", ")}`, d.deck && "banana pile or hand size"].filter(Boolean).join("; ") || "none"}.\n// To publish: replace public/play/rules.js with this file.\n\n`;
  const rules = clone(S.rules); delete rules.name;
  const blob = new Blob([head + "export const OFFICIAL_RULES = " + JSON.stringify(rules, null, 2) + ";\n"], { type: "text/javascript" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "rules.js"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("Downloaded rules.js. Send it to Claude to make it official.");
}
async function importFile(f) {
  if (!f) return;
  try {
    const txt = await f.text();
    const m = txt.match(/=\s*(\{[\s\S]*\})\s*;?\s*$/);
    const r = JSON.parse(m ? m[1] : txt);
    if (!Array.isArray(r.cards)) throw new Error("No cards in that file.");
    S.rules = r; S.sel = r.cards[0]?.key; S.test = null; save(); render(); toast(`Imported ${r.cards.length} cards.`);
  } catch (e) { toast("Couldn't read that file: " + e.message); }
}

render();
