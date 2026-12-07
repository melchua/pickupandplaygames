// Draws a card that has no printed art yet (a new or reworded card) from its name, type and text.
const TYPE_COL = { action: "#f25944", anytime: "#61bd4f", reaction: "#0084d0", scoring: "#ffc627" };
const svgCache = new Map();
// A card with no printed art yet (a new or reworded card) is drawn from its name and text.
export function cardSvg(d) {
  const key = JSON.stringify([d.name, d.type, d.text]); if (svgCache.has(key)) return svgCache.get(key);
  const x = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const wrap = (t, n) => { const out = []; let line = ""; for (const w of String(t).split(/\s+/)) { if ((line + " " + w).trim().length > n) { out.push(line); line = w; } else line = (line + " " + w).trim(); } if (line) out.push(line); return out; };
  const col = TYPE_COL[d.type] || "#888", nm = wrap(d.name.toUpperCase(), 13).slice(0, 3), tx = wrap(d.text || "", 24).slice(0, 7);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 586"><rect width="420" height="586" rx="34" fill="#fff"/><rect x="16" y="16" width="388" height="554" rx="26" fill="${col}"/><rect x="36" y="64" width="348" height="486" rx="18" fill="#fff"/>
<text x="210" y="50" font-family="Londrina Solid,Arial Black,sans-serif" font-size="30" fill="#fff" text-anchor="middle" letter-spacing="2">${x(d.type.toUpperCase())}</text>
${nm.map((l, i) => `<text x="210" y="${125 + i * 50}" font-family="Londrina Solid,Arial Black,sans-serif" font-weight="900" font-size="50" fill="#111" text-anchor="middle">${x(l)}</text>`).join("")}
<text x="210" y="${158 + nm.length * 50}" font-size="64" text-anchor="middle">🐒</text>
${tx.map((l, i) => `<text x="210" y="${290 + nm.length * 25 + i * 32}" font-family="Instrument Sans,Arial,sans-serif" font-weight="700" font-size="25" fill="#111" text-anchor="middle">${x(l)}</text>`).join("")}
<text x="210" y="535" font-family="Instrument Sans,Arial,sans-serif" font-size="18" fill="#999" text-anchor="middle">draft card</text></svg>`;
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); svgCache.set(key, url); return url;
}

