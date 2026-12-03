// Bananarchy online: sound effects, synthesised with Web Audio (no audio files to load or license).
// Browsers only allow sound after the first tap, so the audio context is created on the first pointerdown.

let ctx = null, master = null, on = true;
try { on = localStorage.getItem("bn-sound") !== "off"; } catch { /* private mode */ }
const last = {};

function unlock() {
  if (ctx) { if (ctx.state === "suspended") ctx.resume().catch(() => {}); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = 0.55;
  const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination);
}
addEventListener("pointerdown", unlock, { capture: true });
addEventListener("keydown", unlock, { capture: true });

export function soundOn() { return on; }
export function setSound(v) { on = v; try { localStorage.setItem("bn-sound", v ? "on" : "off"); } catch { /* ignore */ } if (v) { unlock(); play("pop"); } }

// ---------- building blocks ----------
function env(g, t, a, d, peak) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function tone(type, f0, f1, t, dur, peak = 0.3, a = 0.005) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(g, t, a, dur, peak); o.connect(g); g.connect(master); o.start(t); o.stop(t + a + dur + 0.05);
}
let noiseBuf = null;
function noise(t, dur, { type = "bandpass", f0 = 1000, f1 = f0, q = 1, peak = 0.3, a = 0.005 } = {}) {
  if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(g, t, a, dur, peak); s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5); s.stop(t + a + dur + 0.05);
}
const notes = (type, seq, t, step, dur, peak) => seq.forEach((f, i) => tone(type, f, f, t + i * step, dur, peak, 0.01));

// ---------- the sounds ----------
const SOUNDS = {
  tap: (t) => tone("square", 1100, 700, t, 0.035, 0.08),
  deal: (t) => noise(t, 0.12, { f0: 3500, f1: 1200, q: 0.8, peak: 0.22 }),
  slap: (t) => { noise(t, 0.09, { type: "lowpass", f0: 2500, f1: 400, peak: 0.5, a: 0.002 }); tone("sine", 160, 60, t, 0.12, 0.45, 0.002); },
  pop: (t) => tone("sine", 420, 980, t, 0.09, 0.35, 0.004),
  whoosh: (t) => { noise(t, 0.38, { f0: 300, f1: 2600, q: 1.4, peak: 0.28, a: 0.12 }); tone("triangle", 500, 1200, t + 0.3, 0.12, 0.18); },
  splat: (t) => { noise(t, 0.22, { type: "lowpass", f0: 1800, f1: 200, peak: 0.45, a: 0.003 }); tone("sine", 300, 70, t, 0.2, 0.35, 0.003); },
  turn: (t) => { notes("triangle", [523, 659, 784, 1047], t, 0.085, 0.16, 0.25); tone("sine", 1047, 1047, t + 0.34, 0.3, 0.12, 0.01); },
  denied: (t) => { tone("sawtooth", 220, 210, t, 0.16, 0.18, 0.005); tone("sawtooth", 165, 150, t + 0.19, 0.3, 0.2, 0.005); },
  ding: (t) => { tone("sine", 1318, 1318, t, 0.25, 0.2, 0.004); tone("sine", 1760, 1760, t + 0.12, 0.3, 0.16, 0.004); },
  tick: (t) => tone("square", 1800, 1800, t, 0.025, 0.06, 0.002),
  bump: (t) => tone("sine", 220, 330, t, 0.07, 0.25),
  win: (t) => { notes("triangle", [392, 523, 659, 784], t, 0.11, 0.18, 0.25); notes("square", [1047, 1047], t + 0.48, 0.14, 0.12, 0.08); tone("triangle", 1047, 1047, t + 0.78, 0.7, 0.28, 0.01); tone("triangle", 784, 784, t + 0.78, 0.7, 0.18, 0.01); },
};

export function play(name, delay = 0) {
  if (on && window.__sfxLog) window.__sfxLog.push(name); // used by the UI tests
  if (!on || !ctx || ctx.state !== "running" || !SOUNDS[name]) return;
  const now = performance.now(); if (!delay) { if (now - (last[name] || 0) < 70) return; last[name] = now; }
  try { SOUNDS[name](ctx.currentTime + 0.01 + delay); } catch { /* ignore */ }
}
