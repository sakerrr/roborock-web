// The fun layers over the flat maps, each switched in the Layers menu:
// - Robot face: the robot gets eyes and moods (busy, happy, sleepy, grumpy, dizzy) and says
//   a few words when something happens.
// - Dust bunnies: fluffy critters gather in rooms that are overdue for a clean (from
//   Freshness) and go poof when the robot's path reaches them.
// - Christmas: snow falling (and settling) over the map, twinkling lights round the home
//   and a Santa hat on the robot. On by itself in December.

import { $ } from "../dom";
import { loadFreshness } from "../freshness";
import { S } from "../state";
import { coverage, place } from "./candy";
import { sfx } from "../sound";
import type { Fun3D } from "../fun3d";

const bunniesSvg = $<SVGSVGElement>("#map-bunnies");
const xmasSvg = $<SVGSVGElement>("#map-xmas");
const snow = $("#map-snow");
const cover = $<SVGSVGElement>("#map-snowcover");
const coverLayer = cover.querySelector("g")!;
const marker = $("#robot-marker");
const bubble = $("#robot-bubble");

const DAY = 86400;
const rand = (a: number, b: number) => {
  const s = Math.sin(a * 91.7 + b * 47.3) * 43758.5453;
  return s - Math.floor(s);
};
const flat = () => !S.edit && (S.viewMode === "2d" || S.viewMode === "plan");

/** Christmas is on by itself from December to Epiphany, unless switched off. */
export function christmasSeason(d = new Date()): boolean {
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
}

/** Draw every fun layer that's on. Cheap when nothing changed. */
export function renderFun(): void {
  robotMood();
  renderBunnies();
  renderChristmas();
}

/* ---------------- the robot's face and moods ---------------- */

type Mood = "busy" | "happy" | "sleepy" | "grumpy" | "dizzy";
let lastPhase: string | null = null;
let lastRoom: number | null = null;
let lastRoomSaid = 0;
let sayTimer: ReturnType<typeof setTimeout> | undefined;

const pick = (lines: string[]) => lines[Math.floor(Math.random() * lines.length)];

function moodNow(): Mood {
  const st = S.status;
  if (!st) return "sleepy";
  if (st.phase === "error" || st.error) return "dizzy";
  if (st.dock_error) return "grumpy";
  if (st.phase === "cleaning" || st.phase === "returning") return "busy";
  const hour = new Date().getHours();
  if (hour >= 22 || hour < 7 || (st.battery ?? 100) < 25) return "sleepy";
  return "happy";
}

export function robotMood(): void {
  const on = S.layers.face;
  marker.classList.toggle("has-face", on);
  marker.classList.toggle("xmas", S.layers.winter);
  if (!on) {
    marker.removeAttribute("data-mood");
    bubble.hidden = true;
    return;
  }
  const mood = moodNow();
  marker.dataset.mood = mood;

  // A few words when something happens.
  const phase = S.status?.phase ?? null;
  if (phase !== lastPhase) {
    if (lastPhase !== null) {
      if (phase === "cleaning" && lastPhase !== "paused") {
        say(pick(["Let's do this!", "Time to tidy!", "Here I go!", "Crumbs, beware."]));
        sfx("start");
      }
      else if (phase === "cleaning") say("Back to work!");
      else if (phase === "paused") say("Taking a breather.");
      else if (phase === "returning") say(pick(["Heading home…", "Back to base!", "My dock is calling."]));
      else if ((phase === "docked" || phase === "dock") && lastPhase === "returning") {
        say(pick(["All clean!", "Nailed it.", "Spotless. You're welcome."]));
        sfx("done");
      } else if (mood === "dizzy") {
        say(pick(["Help, I'm stuck…", "Whoa. Which way is up?"]));
        sfx("stuck");
      }
    }
    lastPhase = phase;
  }
  if (mood === "grumpy" && phase !== lastPhase) say("Something's up with my dock…");
  const room = S.map?.robot_room ?? null;
  if (phase === "cleaning" && room && room !== lastRoom && Date.now() - lastRoomSaid > 20_000) {
    const name = S.map?.rooms.find((r) => r.id === room)?.name;
    if (name && lastRoom !== null) {
      say(pick([`Hello, ${name}!`, `${name}, here I come.`, `On to ${name}!`]));
      lastRoomSaid = Date.now();
    }
  }
  lastRoom = room;
}

export function say(text: string, ms = 3500): void {
  if (!S.layers.face) return;
  bubble.textContent = text;
  bubble.hidden = false;
  bubble.classList.remove("show");
  void bubble.offsetWidth;
  bubble.classList.add("show");
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => (bubble.hidden = true), ms);
}

document.addEventListener("robot-say", (e) => say(String((e as CustomEvent).detail)));

/* ---------------- dust bunnies ---------------- */

let bunniesKey = "";
let bunniesShown: Set<number> | null = null;

interface Bunny { x: number; y: number; cell: number; room: number; days: number; hop: number }

function bunnies(): Bunny[] {
  const f = S.fresh;
  const m = S.map;
  if (!f?.rooms || !m) return [];
  const now = Date.now() / 1000;
  const spots = place(); // the same free-floor spots candies use
  const out: Bunny[] = [];
  for (const r of f.rooms) {
    const since = r.last_cleaned ?? f.since ?? now;
    const overdue = (now - since) / DAY - r.interval;
    if (overdue <= 0) continue;
    // One to begin with, then more the longer the room waits.
    const n = Math.min(12, 1 + Math.floor(overdue * 0.8));
    const here = spots.filter((c) => c.room === r.id).sort((a, b) => rand(a.cell, 1) - rand(b.cell, 1));
    for (const c of here.slice(0, n)) out.push({ x: c.x, y: c.y, cell: c.cell, room: r.id, days: Math.floor(overdue), hop: rand(c.cell, 7) * 3 });
  }
  return out;
}

function bunnyShape(r: number): string {
  // A fuzzy ball (a ring of puffs), two ears, two eyes.
  let puffs = "";
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    puffs += `<circle cx="${(Math.cos(a) * r * 0.78).toFixed(1)}" cy="${(Math.sin(a) * r * 0.78).toFixed(1)}" r="${(r * 0.42).toFixed(1)}"/>`;
  }
  return `<g class="fur">${puffs}<circle r="${r * 0.9}"/></g>
    <ellipse class="ear" cx="${-r * 0.42}" cy="${-r * 1.25}" rx="${r * 0.22}" ry="${r * 0.55}" transform="rotate(-14 ${-r * 0.42} ${-r * 1.25})"/>
    <ellipse class="ear" cx="${r * 0.42}" cy="${-r * 1.25}" rx="${r * 0.22}" ry="${r * 0.55}" transform="rotate(14 ${r * 0.42} ${-r * 1.25})"/>
    <circle class="eye" cx="${-r * 0.32}" cy="${-r * 0.1}" r="${r * 0.22}"/><circle class="eye" cx="${r * 0.32}" cy="${-r * 0.1}" r="${r * 0.22}"/>
    <circle class="pupil" cx="${-r * 0.28}" cy="${-r * 0.05}" r="${r * 0.11}"/><circle class="pupil" cx="${r * 0.36}" cy="${-r * 0.05}" r="${r * 0.11}"/>`;
}

function renderBunnies(): void {
  const m = S.map;
  const on = S.layers.bunnies && flat() && !!m && !!S.mask;
  bunniesSvg.classList.toggle("on", on);
  if (!on || !m) return;
  if (!S.fresh) {
    void loadFreshness().then(() => renderBunnies());
    return;
  }
  const list = bunnies();
  const cells = coverage();
  const gone = new Set(list.map((b, i) => (cells[b.cell] ? i : -1)).filter((i) => i >= 0));
  const key = `${S.fresh.map}:${list.map((b) => b.cell).join(",")}:${[...gone].join(",")}`;
  if (key === bunniesKey) return;
  const fresh = bunniesShown ? [...gone].filter((i) => !bunniesShown!.has(i)) : [];
  bunniesKey = key;
  bunniesShown = gone;
  const r = 2.1 * m.scale;
  bunniesSvg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);
  bunniesSvg.innerHTML = list
    .map((b, i) => {
      const state = gone.has(i) ? (fresh.includes(i) ? " poof" : " gone") : "";
      return `<g transform="translate(${b.x.toFixed(1)} ${b.y.toFixed(1)})"><g class="bunny${state}" style="animation-delay:${b.hop.toFixed(2)}s">${bunnyShape(r)}</g></g>`;
    })
    .join("");
  if (fresh.length) {
    sfx("poof");
    document.dispatchEvent(new CustomEvent("robot-say", { detail: fresh.length > 1 ? `Poof! ${fresh.length} dust bunnies gone.` : "Bye, dust bunny!" }));
  }
}

/* ---------------- 3D ---------------- */

/** What the 3D view should show of the fun layers, in its scene units. */
export function fun3d(): Fun3D | null {
  const m = S.map;
  const mask = S.mask;
  if (!m || !mask) return null;
  const W = mask.w;
  const H = mask.h;
  const at = (x: number, y: number) => ({ x: x / m.scale - W / 2, z: y / m.scale - H / 2 });
  const l = S.layers;
  const cells = l.candy || l.bunnies ? coverage() : null;
  const candies = l.candy && cells ? place().map((c) => ({ ...at(c.x, c.y), lolly: c.lolly, colour: c.colour, eaten: !!cells[c.cell] })) : null;
  if (l.bunnies && !S.fresh) void loadFreshness();
  const bl = l.bunnies && cells ? bunnies() : [];
  const bunnyList = l.bunnies && cells ? bl.map((b) => ({ ...at(b.x, b.y), gone: !!cells[b.cell] })) : null;
  const lights = l.winter ? anchorsOf(homeOutline()).map(({ p, n }) => ({ x: p[0] - W / 2, z: p[1] - H / 2, nx: n[0], nz: n[1] })) : null;
  const key = [m.mask.length, m.mask.slice(-32), l.candy, l.bunnies, l.winter, candies?.length, bl.map((b) => b.cell).join(","), lights?.length].join(":");
  return { candies, canes: l.winter, bunnies: bunnyList, lights, hat: l.winter, face: l.face, key };
}

/* ---------------- Christmas ---------------- */

let xmasKey = "";
const f1 = (n: number) => n.toFixed(1);

// Classic glass bulbs: [glass, light core, deep edge].
const BULBS: [string, string, string][] = [
  ["#ff2d3a", "#ffd3cf", "#9e0b16"],
  ["#ffb21f", "#fff3c4", "#a35c00"],
  ["#22c55e", "#d9ffe6", "#0b6b2e"],
  ["#2f7bff", "#d6e6ff", "#0f3a9e"],
  ["#ff4fb8", "#ffe0f3", "#9c1466"],
  ["#ffe9b0", "#fffdf4", "#c99a3a"],
];

function renderChristmas(): void {
  const m = S.map;
  const mask = S.mask;
  const on = S.layers.winter && flat() && !!m && !!mask;
  xmasSvg.classList.toggle("on", on);
  snow.hidden = !S.layers.winter;
  if (!snow.childElementCount && !snow.hidden) makeSnow();
  if (on !== cover.classList.contains("on") || (on && !settling)) settleSnow();
  if (!on) {
    clearTimeout(settling);
    settling = undefined;
    cover.classList.remove("on");
  }
  if (!on || !m || !mask) return;
  const key = `${m.mask.length}:${m.mask.slice(-48)}:${m.width}:${m.charger?.x ?? ""}`;
  if (key === xmasKey) return;
  xmasKey = key;
  xmasSvg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);
  xmasSvg.innerHTML = `<defs>${defs()}</defs>${stringLights(homeOutline(), m.scale)}`;
}

function defs(): string {
  let d = BULBS.map(
    ([glass, core, edge], i) => `
    <radialGradient id="xm-b${i}" cx="42%" cy="62%" r="70%"><stop offset="0" stop-color="${core}"/><stop offset=".38" stop-color="${glass}"/><stop offset="1" stop-color="${edge}"/></radialGradient>
    <radialGradient id="xm-g${i}"><stop offset="0" stop-color="${glass}" stop-opacity=".75"/><stop offset=".45" stop-color="${glass}" stop-opacity=".22"/><stop offset="1" stop-color="${glass}" stop-opacity="0"/></radialGradient>`,
  ).join("");
  return d;
}

/* -- string lights round the home -- */

const N8 = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];

/** The outer outline of the home, in blocks, traced on a coarse grid and smoothed. */
function outline(mask: { w: number; h: number; data: Uint8ClampedArray }): [number, number][] {
  const K = 3;
  const W = Math.ceil(mask.w / K);
  const H = Math.ceil(mask.h / K);
  const g = new Uint8Array(W * H);
  for (let y = 0; y < mask.h; y++) for (let x = 0; x < mask.w; x++) if (mask.data[(y * mask.w + x) * 4 + 3]) g[Math.floor(y / K) * W + Math.floor(x / K)] = 1;
  const occ = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && g[y * W + x] === 1;
  let sx = -1;
  let sy = -1;
  for (let i = 0; i < g.length && sx < 0; i++) if (g[i]) [sx, sy] = [i % W, Math.floor(i / W)];
  if (sx < 0) return [];
  // Moore-neighbour tracing, clockwise.
  const pts: [number, number][] = [[sx, sy]];
  let cx = sx;
  let cy = sy;
  let back = 0; // where we came from, as an index into N8 (west of the first cell is empty)
  for (let it = 0; it < 40000; it++) {
    let moved = false;
    for (let k = 1; k <= 8; k++) {
      const d = (back + k) % 8;
      const nx = cx + N8[d][0];
      const ny = cy + N8[d][1];
      if (!occ(nx, ny)) continue;
      const prev = N8[(back + k - 1) % 8];
      const bx = cx + prev[0] - nx;
      const by = cy + prev[1] - ny;
      back = N8.findIndex(([ax, ay]) => ax === bx && ay === by);
      cx = nx;
      cy = ny;
      moved = true;
      break;
    }
    if (!moved || (cx === sx && cy === sy)) break;
    pts.push([cx, cy]);
  }
  // Smooth the staircase, back in blocks.
  const n = pts.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let x = 0;
    let y = 0;
    for (let j = -3; j <= 3; j++) {
      const p = pts[(i + j + n) % n];
      x += p[0];
      y += p[1];
    }
    out.push([(x / 7 + 0.5) * K, (y / 7 + 0.5) * K]);
  }
  return out;
}

/** Points every 40 cm round the outline, with the outward normal at each, in blocks. */
function anchorsOf(loop: [number, number][]): { p: [number, number]; n: [number, number] }[] {
  if (loop.length < 8) return [];
  const SPACING = 8; // blocks
  const anchors: [number, number][] = [];
  let carry = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = carry;
    while (t < len) {
      anchors.push([a[0] + ((b[0] - a[0]) * t) / len, a[1] + ((b[1] - a[1]) * t) / len]);
      t += SPACING;
    }
    carry = t - len;
  }
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const dir = area > 0 ? 1 : -1; // outward normal side
  return anchors.map((p, i) => {
    const a = anchors[(i - 1 + anchors.length) % anchors.length];
    const b = anchors[(i + 1) % anchors.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return { p, n: [(dir * dy) / l, (-dir * dx) / l] as [number, number] };
  });
}

let outlineCache = { key: "", loop: [] as [number, number][] };
function homeOutline(): [number, number][] {
  const m = S.map!;
  const key = `${m.mask.length}:${m.mask.slice(-48)}`;
  if (outlineCache.key !== key) outlineCache = { key, loop: outline(S.mask!) };
  return outlineCache.loop;
}

/** Bulbs hang from a cable draped in soft scallops just outside the walls. */
function stringLights(loop: [number, number][], scale: number): string {
  const A = anchorsOf(loop);
  if (A.length < 4) return "";
  const anchors = A.map((a) => a.p);
  const normal = (i: number) => A[(i + A.length) % A.length].n;
  const OFF = 1.6; // blocks outside the wall
  const SAG = 2.2;
  const P = anchors.map((p, i) => {
    const nn = normal(i);
    return [(p[0] + nn[0] * OFF) * scale, (p[1] + nn[1] * OFF) * scale] as [number, number];
  });
  let cable = `M${f1(P[0][0])} ${f1(P[0][1])}`;
  let bulbs = "";
  let glows = "";
  const s = 0.72 * scale; // bulb unit
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const b = P[(i + 1) % P.length];
    const nn = normal(i);
    const n2 = normal((i + 1) % P.length);
    const nm: [number, number] = [(nn[0] + n2[0]) / 2, (nn[1] + n2[1]) / 2];
    const c: [number, number] = [(a[0] + b[0]) / 2 + nm[0] * SAG * scale, (a[1] + b[1]) / 2 + nm[1] * SAG * scale];
    cable += ` Q${f1(c[0])} ${f1(c[1])} ${f1(b[0])} ${f1(b[1])}`;
    // The bulb hangs at the low point of the drape, pointing away from the wall.
    const bx = 0.25 * a[0] + 0.5 * c[0] + 0.25 * b[0];
    const by = 0.25 * a[1] + 0.5 * c[1] + 0.25 * b[1];
    const angle = (Math.atan2(nm[1], nm[0]) * 180) / Math.PI - 90;
    const k = i % BULBS.length;
    const dur = (1.8 + rand(i, 11) * 2.6).toFixed(2);
    const delay = (-rand(i, 13) * 4).toFixed(2);
    const tip = 3.4 * s;
    const gx = bx + Math.cos(((angle + 90) * Math.PI) / 180) * tip;
    const gy = by + Math.sin(((angle + 90) * Math.PI) / 180) * tip;
    glows += `<circle class="glow" cx="${f1(gx)}" cy="${f1(gy)}" r="${f1(6.5 * s)}" fill="url(#xm-g${k})" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`;
    bulbs += `<g transform="translate(${f1(bx)} ${f1(by)}) rotate(${angle.toFixed(0)})">
      <rect x="${f1(-0.75 * s)}" y="${f1(-0.3 * s)}" width="${f1(1.5 * s)}" height="${f1(1.9 * s)}" rx="${f1(0.35 * s)}" fill="#163a22"/>
      <path class="bulb" d="M0 ${f1(1.3 * s)} C${f1(1.55 * s)} ${f1(1.75 * s)} ${f1(1.7 * s)} ${f1(4.1 * s)} 0 ${f1(5.4 * s)} C${f1(-1.7 * s)} ${f1(4.1 * s)} ${f1(-1.55 * s)} ${f1(1.75 * s)} 0 ${f1(1.3 * s)}Z" fill="url(#xm-b${k})" style="animation-duration:${dur}s;animation-delay:${delay}s"/>
      <ellipse cx="${f1(-0.55 * s)}" cy="${f1(2.6 * s)}" rx="${f1(0.28 * s)}" ry="${f1(0.75 * s)}" fill="#fff" opacity=".55"/>
    </g>`;
  }
  cable += " Z";
  return `<g class="lights"><g class="glows">${glows}</g><path class="cable" d="${cable}" stroke-width="${f1(0.42 * scale)}"/>${bulbs}</g>`;
}

/* -- snow that settles on the map, builds up in a flurry and slowly melts -- */

let settling: ReturnType<typeof setTimeout> | undefined;
const MAX_FLAKES = 500;

function settleSnow(): void {
  clearTimeout(settling);
  const m = S.map;
  const mask = S.mask;
  const on = S.layers.winter && flat() && !!m && !!mask && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  cover.classList.toggle("on", on);
  if (!on || !m || !mask) return;
  cover.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);
  if (!document.hidden && coverLayer.childElementCount < MAX_FLAKES) {
    const spot = snowSpot();
    if (spot) {
      const r = (0.9 + Math.random() * 2) * m.scale;
      const life = 50 + Math.random() * 80; // seconds before it has melted
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", f1(spot.x));
      c.setAttribute("cy", f1(spot.y));
      c.setAttribute("r", f1(r));
      c.setAttribute("fill", "url(#xm-flake)");
      c.style.animationDuration = `${life.toFixed(0)}s`;
      c.addEventListener("animationend", () => c.remove());
      coverLayer.append(c);
    }
  }
  // Snowfall comes in waves: a flurry every few minutes, calmer in between.
  const wave = 0.5 + 0.5 * Math.sin(Date.now() / 45_000);
  settling = setTimeout(settleSnow, 140 + (1 - wave) * 700);
}

/** Where a flake lands: mostly in drifts along the walls, the rest anywhere on the floor. */
function snowSpot(): { x: number; y: number } | null {
  const m = S.map!;
  const { w, h, data } = S.mask!;
  if (Math.random() < 0.6) {
    const loop = homeOutline();
    if (loop.length) {
      const [x, y] = loop[Math.floor(Math.random() * loop.length)];
      return { x: (x + (Math.random() - 0.5) * 4) * m.scale, y: (y + (Math.random() - 0.5) * 4) * m.scale };
    }
  }
  for (let i = 0; i < 12; i++) {
    const x = Math.floor(Math.random() * w);
    const y = Math.floor(Math.random() * h);
    const o = (y * w + x) * 4;
    if (data[o + 3] && data[o + 1] !== 2) return { x: (x + 0.5) * m.scale, y: (y + 0.5) * m.scale };
  }
  return null;
}

/** Snow in three depths: small and slow far away, bigger, softer and faster close up. */
function makeSnow(): void {
  let html = "";
  for (let i = 0; i < 60; i++) {
    const depth = i % 3; // 0 far, 1 middle, 2 near
    const size = [1.6, 2.8, 4.4][depth] + rand(i, 3) * 1.4;
    const fall = [16, 11, 7.5][depth] + rand(i, 2) * 4;
    const op = [0.5, 0.75, 0.9][depth] - rand(i, 6) * 0.15;
    html += `<i class="d${depth}" style="left:${(rand(i, 1) * 100).toFixed(1)}%;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px;animation-duration:${fall.toFixed(1)}s,${(2.5 + rand(i, 4) * 3).toFixed(1)}s;animation-delay:${(-rand(i, 5) * 16).toFixed(1)}s,0s;opacity:${op.toFixed(2)}"></i>`;
  }
  snow.innerHTML = html;
}
