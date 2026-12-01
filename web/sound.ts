// Little sound effects for the fun layers, synthesized with Web Audio (no files): a crunch
// for candy, a chime for a lollipop, a jingle when a room is cleared, a poof for dust bunnies,
// a chirp when the robot sets off, a fanfare when it's done and an "uh-oh" when it's stuck.
// Off unless switched on in the Layers menu.

import { S } from "./state";

type Sfx = "crunch" | "lolly" | "cleared" | "poof" | "start" | "done" | "stuck" | "hello";

let ctx: AudioContext | null = null;
let last = { kind: "", at: 0 };

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** One note: a short envelope so nothing clicks. */
function note(a: AudioContext, freq: number, at: number, dur: number, type: OscillatorType = "sine", vol = 0.07, slideTo?: number): void {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** A burst of filtered noise (crunches, poofs). */
function noise(a: AudioContext, at: number, dur: number, from: number, to: number, vol = 0.12): void {
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = a.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination);
  src.start(at);
}

export function sfx(kind: Sfx): void {
  if (!S.layers.sound) return;
  const now = performance.now();
  if (last.kind === kind && now - last.at < 150) return; // a burst of candies is one crunch
  last = { kind, at: now };
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  switch (kind) {
    case "crunch":
      noise(a, t, 0.07, 2400, 900, 0.16);
      note(a, 900, t, 0.06, "triangle", 0.04, 600);
      break;
    case "lolly":
      note(a, 880, t, 0.14, "sine", 0.07);
      note(a, 1320, t + 0.09, 0.22, "sine", 0.06);
      break;
    case "cleared":
      [523, 659, 784, 1047].forEach((f, i) => note(a, f, t + i * 0.09, 0.18, "triangle", 0.07));
      break;
    case "poof":
      noise(a, t, 0.28, 1400, 180, 0.18);
      break;
    case "start":
      note(a, 440, t, 0.12, "sine", 0.06, 880);
      note(a, 660, t + 0.13, 0.14, "sine", 0.06, 1320);
      break;
    case "done":
      [784, 988, 1175].forEach((f, i) => note(a, f, t + i * 0.11, 0.16, "triangle", 0.07));
      note(a, 1568, t + 0.36, 0.35, "sine", 0.07);
      if (S.layers.winter) for (let i = 0; i < 6; i++) noise(a, t + 0.4 + i * 0.07, 0.05, 6000, 5000, 0.05); // sleigh bells
      break;
    case "stuck":
      note(a, 523, t, 0.18, "square", 0.035);
      note(a, 392, t + 0.2, 0.3, "square", 0.035);
      break;
    case "hello":
      note(a, 660, t, 0.08, "sine", 0.05);
      note(a, 990, t + 0.08, 0.1, "sine", 0.05);
      break;
  }
}
