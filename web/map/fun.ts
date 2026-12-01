// The fun layers over the flat maps, each switched in the Layers menu:
// - Robot face: the robot gets eyes and moods (busy, happy, sleepy, grumpy, dizzy) and says
//   a few words when something happens.
// - Dust bunnies: fluffy critters gather in rooms that are overdue for a clean (from
//   Freshness) and go poof when the robot's path reaches them.
// - Christmas: snow falling over the map, twinkling lights round the home, a tree with
//   presents by the dock and a Santa hat on the robot. On by itself in December.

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

/** Where the tree stands, in base px: a step from the dock into the home, on open floor. */
let treeCache = { key: "", at: { x: 0, y: 0 } };
function treeSpot(): { x: number; y: number } {
  const m = S.map!;
  const mask = S.mask!;
  const key = `${m.mask.length}:${m.mask.slice(-32)}:${m.charger?.x}:${m.charger?.y}`;
  if (treeCache.key === key) return treeCache.at;
  const { w, h, data } = mask;
  const floor = (x: number, y: number) => {
    const bx = Math.round(x);
    const by = Math.round(y);
    if (bx < 0 || by < 0 || bx >= w || by >= h) return false;
    const o = (by * w + bx) * 4;
    return data[o + 3] > 0 && data[o] > 0 && data[o + 1] !== 1 && data[o + 1] !== 2;
  };
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (floor(x, y)) { sx += x; sy += y; n++; }
  const cx = n ? sx / n : w / 2;
  const cy = n ? sy / n : h / 2;
  const dock = m.charger ? { x: m.charger.x / m.scale, y: m.charger.y / m.scale } : { x: cx, y: cy };
  let dx = cx - dock.x;
  let dy = cy - dock.y;
  const l = Math.hypot(dx, dy) || 1;
  dx /= l;
  dy /= l;
  // Walk from the dock towards the middle until there's room for the tree.
  let at = { x: cx, y: cy };
  for (let d = 16; d < 80; d += 2) {
    const x = dock.x + dx * d;
    const y = dock.y + dy * d;
    let ok = true;
    for (let oy = -5; ok && oy <= 5; oy += 5) for (let ox = -5; ok && ox <= 5; ox += 5) ok = floor(x + ox, y + oy);
    if (ok) {
      at = { x, y };
      break;
    }
  }
  treeCache = { key, at: { x: at.x * m.scale, y: at.y * m.scale } };
  return treeCache.at;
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
  const spot = l.winter ? treeSpot() : null;
  const tree = spot ? at(spot.x, spot.y) : null;
  const key = [m.mask.length, m.mask.slice(-32), l.candy, l.bunnies, l.winter, candies?.length, bl.map((b) => b.cell).join(","), lights?.length, tree?.x].join(":");
  return { candies, canes: l.winter, bunnies: bunnyList, lights, tree, hat: l.winter, face: l.face, key };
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
  const spot = treeSpot();
  xmasSvg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);
  // The tree's drawing stands on its pot, so lift it by half its height to centre it on the spot.
  xmasSvg.innerHTML = `<defs>${defs()}</defs>${stringLights(homeOutline(), m.scale)}${tree(spot.x, spot.y + 12 * m.scale, (26 * m.scale) / 60)}`;
}

function defs(): string {
  let d = BULBS.map(
    ([glass, core, edge], i) => `
    <radialGradient id="xm-b${i}" cx="42%" cy="62%" r="70%"><stop offset="0" stop-color="${core}"/><stop offset=".38" stop-color="${glass}"/><stop offset="1" stop-color="${edge}"/></radialGradient>
    <radialGradient id="xm-g${i}"><stop offset="0" stop-color="${glass}" stop-opacity=".75"/><stop offset=".45" stop-color="${glass}" stop-opacity=".22"/><stop offset="1" stop-color="${glass}" stop-opacity="0"/></radialGradient>`,
  ).join("");
  d += `
    <linearGradient id="xm-needles" x1="0" x2="1"><stop offset="0" stop-color="#4fbf68"/><stop offset=".45" stop-color="#1f8a44"/><stop offset="1" stop-color="#0c4f27"/></linearGradient>
    <linearGradient id="xm-pot" x1="0" x2="1"><stop offset="0" stop-color="#e2443f"/><stop offset=".55" stop-color="#b3212b"/><stop offset="1" stop-color="#7d1119"/></linearGradient>
    <linearGradient id="xm-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3a8"/><stop offset=".5" stop-color="#ffc93c"/><stop offset="1" stop-color="#d98d00"/></linearGradient>
    <radialGradient id="xm-halo"><stop offset="0" stop-color="#fff1b0" stop-opacity=".9"/><stop offset=".35" stop-color="#ffd23f" stop-opacity=".35"/><stop offset="1" stop-color="#ffd23f" stop-opacity="0"/></radialGradient>
    <radialGradient id="xm-fairy"><stop offset="0" stop-color="#fffbe8"/><stop offset=".3" stop-color="#ffe9a6" stop-opacity=".85"/><stop offset="1" stop-color="#ffd35a" stop-opacity="0"/></radialGradient>
    <radialGradient id="xm-shadow"><stop offset="0" stop-color="#000" stop-opacity=".35"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`;
  for (const [id, hi, mid, lo] of [
    ["red", "#ffb3b3", "#e0242f", "#7a0a12"],
    ["gold", "#fff6c2", "#f2b630", "#8a5a00"],
    ["blue", "#c7dcff", "#2f6ee8", "#0b2a7a"],
    ["silver", "#ffffff", "#c9d1dc", "#6b7685"],
    ["plum", "#f5c8ff", "#b23cc9", "#5a0f6b"],
  ]) {
    d += `<radialGradient id="xm-o-${id}" cx="35%" cy="32%" r="75%"><stop offset="0" stop-color="${hi}"/><stop offset=".45" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></radialGradient>`;
  }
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

/* -- the tree -- */

/** A Christmas tree with presents, standing at (x, y) (the bottom of its pot), u = one unit
 *  of a 60-unit-tall drawing. */
function tree(x: number, y: number, u: number): string {
  const U = (v: number) => f1(v * u);
  // Tiers from the bottom up: [top y, bottom y, half width, scallops].
  const tiers: [number, number, number, number][] = [
    [-30, -9, 22, 6],
    [-40, -21, 17.5, 5],
    [-49, -32, 13, 4],
    [-56, -42, 8.5, 3],
  ];
  const tierPath = ([top, bottom, hw, n]: [number, number, number, number]) => {
    let d = `M0 ${U(top)} Q${U(-hw * 0.28)} ${U(top + (bottom - top) * 0.5)} ${U(-hw)} ${U(bottom)}`;
    const w = (hw * 2) / n;
    for (let i = 0; i < n; i++) d += ` Q${U(-hw + w * (i + 0.5))} ${U(bottom + 3.2)} ${U(-hw + w * (i + 1))} ${U(bottom)}`;
    return `${d} Q${U(hw * 0.28)} ${U(top + (bottom - top) * 0.5)} 0 ${U(top)}Z`;
  };
  let g = `<ellipse cx="0" cy="${U(0.6)}" rx="${U(27)}" ry="${U(5)}" fill="url(#xm-shadow)"/>`;
  // Trunk and pot.
  g += `<rect x="${U(-2.6)}" y="${U(-12)}" width="${U(5.2)}" height="${U(6)}" fill="#6b3f1f"/>`;
  g += `<path d="M${U(-8)} ${U(-7.5)} L${U(8)} ${U(-7.5)} L${U(6)} 0 L${U(-6)} 0Z" fill="url(#xm-pot)"/>`;
  g += `<rect x="${U(-8.6)}" y="${U(-8.6)}" width="${U(17.2)}" height="${U(2.4)}" rx="${U(0.8)}" fill="url(#xm-gold)"/>`;
  // Tiers, each with the shadow of the one above on it, needle strokes and snow on the hem.
  tiers.forEach((t, i) => {
    const [top, bottom, hw, n] = t;
    g += `<clipPath id="xm-t${i}"><path d="${tierPath(t)}"/></clipPath>`;
    g += `<path d="${tierPath(t)}" fill="url(#xm-needles)"/>`;
    let needles = "";
    for (let k = 0; k < 26; k++) {
      const nx = (rand(i * 31 + k, 3) * 2 - 1) * hw;
      const ny = top + 4 + rand(k, i * 7 + 1) * (bottom - top);
      needles += `<path d="M${U(nx - 1.6)} ${U(ny - 1.2)} L${U(nx)} ${U(ny + 0.6)} L${U(nx + 1.6)} ${U(ny - 1.2)}" />`;
    }
    g += `<g clip-path="url(#xm-t${i})"><g class="needles" stroke-width="${U(0.45)}">${needles}</g>`;
    if (i < tiers.length - 1) {
      const up = tiers[i + 1];
      g += `<path d="${tierPath(up)}" transform="translate(0 ${U(2.6)})" fill="#062e15" opacity=".45"/>`;
    }
    g += `</g>`;
    const w = (hw * 2) / n;
    for (let k = 0; k < n; k++) {
      g += `<ellipse cx="${U(-hw + w * (k + 0.5))}" cy="${U(bottom + 1.6)}" rx="${U(w * 0.32)}" ry="${U(0.9)}" fill="#f6fbff" opacity=".92"/>`;
    }
  });
  // A garland of gold beads, swooping round.
  for (const [ax, ay, bx, by, cy] of [
    [-19, -16, 16, -12, -6],
    [-14, -28, 12, -25, -20],
    [-9, -38, 8, -36, -31],
  ]) {
    g += `<path class="garland" d="M${U(ax)} ${U(ay)} Q${U((ax + bx) / 2)} ${U(cy)} ${U(bx)} ${U(by)}" stroke-width="${U(1.1)}" stroke-dasharray="0.01 ${U(1.7)}"/>`;
  }
  // Baubles.
  for (const [ox, oy, r, c] of [
    [-13, -14, 2.3, "red"], [8, -16, 2.1, "gold"], [-3, -11, 1.9, "blue"], [15, -12, 1.8, "plum"],
    [-8, -25, 2.0, "gold"], [6, -27, 2.1, "red"], [-1, -30, 1.6, "silver"],
    [-5, -38, 1.7, "blue"], [5, -40, 1.5, "plum"], [0, -46, 1.5, "red"],
  ] as [number, number, number, string][]) {
    g += `<rect x="${U(ox - 0.5)}" y="${U(oy - r - 0.9)}" width="${U(1)}" height="${U(1.1)}" fill="#d9b24a"/>
      <circle cx="${U(ox)}" cy="${U(oy)}" r="${U(r)}" fill="url(#xm-o-${c})"/>
      <circle cx="${U(ox - r * 0.38)}" cy="${U(oy - r * 0.4)}" r="${U(r * 0.22)}" fill="#fff" opacity=".8"/>`;
  }
  // Fairy lights.
  for (let k = 0; k < 18; k++) {
    const t = tiers[k % 4];
    const fx = (rand(k, 17) * 2 - 1) * t[2] * 0.8;
    const fy = t[0] + 5 + rand(17, k) * (t[1] - t[0] - 3);
    g += `<circle class="fairy" cx="${U(fx)}" cy="${U(fy)}" r="${U(1.5)}" fill="url(#xm-fairy)" style="animation-delay:${(-rand(k, 19) * 3).toFixed(2)}s"/>`;
  }
  // The star, with a halo.
  g += `<circle class="halo" cx="0" cy="${U(-58)}" r="${U(9)}" fill="url(#xm-halo)"/>`;
  g += `<polygon points="${star(0, -58 * u, 4.6 * u)}" fill="url(#xm-gold)" stroke="#b87900" stroke-width="${U(0.35)}"/>`;
  // Presents.
  g += present(-20, 0, 9, 7, u, "#d62839", "#ffd35a") + present(14, 0, 8, 6, u, "#2b59c3", "#e9eef5") + present(-9, 1.5, 6, 5, u, "#1f8a44", "#e0313b");
  return `<g class="tree" transform="translate(${f1(x)} ${f1(y)})">${g}</g>`;
}

/** A wrapped present seen a little from above: front, top, ribbon and bow. */
function present(cx: number, base: number, w: number, h: number, u: number, paper: string, ribbon: string): string {
  const U = (v: number) => f1(v * u);
  const x0 = cx - w / 2;
  const top = base - h;
  const lid = 2.2;
  return `<g>
    <rect x="${U(x0)}" y="${U(top)}" width="${U(w)}" height="${U(h)}" rx="${U(0.4)}" fill="${paper}"/>
    <rect x="${U(x0)}" y="${U(top)}" width="${U(w)}" height="${U(h)}" rx="${U(0.4)}" fill="#000" opacity=".12" style="clip-path: inset(0 0 0 55%)"/>
    <path d="M${U(x0)} ${U(top)} L${U(x0 + 1.2)} ${U(top - lid)} L${U(x0 + w + 1.2)} ${U(top - lid)} L${U(x0 + w)} ${U(top)}Z" fill="${paper}" style="filter: brightness(1.25)"/>
    <rect x="${U(cx - 0.6)}" y="${U(top)}" width="${U(1.2)}" height="${U(h)}" fill="${ribbon}"/>
    <path d="M${U(cx + 0.6 - 0.6)} ${U(top)} L${U(cx + 0.6 + 0.6)} ${U(top - lid)} L${U(cx + 0.6 + 1.8)} ${U(top - lid)} L${U(cx + 0.6 + 0.6)} ${U(top)}Z" fill="${ribbon}"/>
    <ellipse cx="${U(cx - 1.6)}" cy="${U(top - lid - 0.6)}" rx="${U(1.8)}" ry="${U(1)}" fill="${ribbon}" transform="rotate(-25 ${U(cx - 1.6)} ${U(top - lid - 0.6)})"/>
    <ellipse cx="${U(cx + 2.2)}" cy="${U(top - lid - 0.6)}" rx="${U(1.8)}" ry="${U(1)}" fill="${ribbon}" transform="rotate(25 ${U(cx + 2.2)} ${U(top - lid - 0.6)})"/>
    <circle cx="${U(cx + 0.3)}" cy="${U(top - lid - 0.3)}" r="${U(0.75)}" fill="${ribbon}" style="filter: brightness(.85)"/>
  </g>`;
}

function star(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return pts.join(" ");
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
