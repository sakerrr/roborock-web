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

const bunniesSvg = $<SVGSVGElement>("#map-bunnies");
const xmasSvg = $<SVGSVGElement>("#map-xmas");
const snow = $("#map-snow");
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

/* ---------------- Christmas ---------------- */

let xmasKey = "";
const LIGHTS = ["#ff3b3b", "#ffd23f", "#3ddc6b", "#4cc9f0", "#ff7ad9", "#fff6d5"];

function renderChristmas(): void {
  const m = S.map;
  const mask = S.mask;
  const on = S.layers.winter && flat() && !!m && !!mask;
  xmasSvg.classList.toggle("on", on);
  snow.hidden = !S.layers.winter;
  if (!snow.childElementCount && !snow.hidden) makeSnow();
  if (!on || !m || !mask) return;
  const key = `${m.mask.length}:${m.mask.slice(-48)}:${m.width}:${m.charger?.x ?? ""}`;
  if (key === xmasKey) return;
  xmasKey = key;

  // Lights round the outside of the home: one bulb every ~60 cm of the outline.
  const { w, h, data } = mask;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 0;
  const taken = new Set<number>();
  const bulbs: string[] = [];
  const cellSize = 12;
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y) || (inside(x + 1, y) && inside(x - 1, y) && inside(x, y + 1) && inside(x, y - 1))) continue;
      const cell = Math.floor(y / cellSize) * 1000 + Math.floor(x / cellSize);
      if (taken.has(cell)) continue;
      taken.add(cell);
      const colour = LIGHTS[n++ % LIGHTS.length];
      const delay = (rand(x, y) * 2.4).toFixed(2);
      bulbs.push(`<circle class="bulb" cx="${((x + 0.5) * m.scale).toFixed(1)}" cy="${((y + 0.5) * m.scale).toFixed(1)}" r="${(1.3 * m.scale).toFixed(1)}" fill="${colour}" style="--glow:${colour};animation-delay:${delay}s"/>`);
    }
  }

  // A little tree with presents next to the dock (or in the middle of the home).
  const at = m.charger ?? { x: m.width / 2, y: m.height / 2 };
  const s = m.scale;
  const tx = at.x + 9 * s;
  const ty = at.y + 2 * s;
  const tree = `<g class="tree" transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)})">
    <rect x="${-1.2 * s}" y="${4 * s}" width="${2.4 * s}" height="${2.6 * s}" fill="#7a4a24" rx="${0.4 * s}"/>
    <polygon points="0,${-9 * s} ${-5.5 * s},${-1 * s} ${5.5 * s},${-1 * s}" fill="#1f9d55"/>
    <polygon points="0,${-6 * s} ${-6.8 * s},${4.4 * s} ${6.8 * s},${4.4 * s}" fill="#178a48"/>
    <circle cx="${-2.4 * s}" cy="${1.6 * s}" r="${0.75 * s}" fill="#ff3b3b"/><circle cx="${2.2 * s}" cy="${-0.4 * s}" r="${0.75 * s}" fill="#ffd23f"/>
    <circle cx="${0.6 * s}" cy="${3 * s}" r="${0.75 * s}" fill="#4cc9f0"/><circle cx="${-0.8 * s}" cy="${-3.4 * s}" r="${0.65 * s}" fill="#ff7ad9"/>
    <polygon class="star" points="${star(0, -9.6 * s, 2 * s)}" fill="#ffd23f"/>
    <g transform="translate(${6.8 * s} ${4.6 * s})"><rect x="${-1.8 * s}" y="${-1.8 * s}" width="${3.6 * s}" height="${3.2 * s}" fill="#e63946" rx="${0.3 * s}"/><rect x="${-0.35 * s}" y="${-1.8 * s}" width="${0.7 * s}" height="${3.2 * s}" fill="#ffd23f"/></g>
    <g transform="translate(${-7 * s} ${5 * s})"><rect x="${-1.5 * s}" y="${-1.5 * s}" width="${3 * s}" height="${2.6 * s}" fill="#4361ee" rx="${0.3 * s}"/><rect x="${-1.5 * s}" y="${-0.35 * s}" width="${3 * s}" height="${0.7 * s}" fill="#f1f1f1"/></g>
  </g>`;
  xmasSvg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);
  xmasSvg.innerHTML = `<g class="lights">${bulbs.join("")}</g>${tree}`;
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

function makeSnow(): void {
  let html = "";
  for (let i = 0; i < 46; i++) {
    const size = 2 + rand(i, 3) * 4;
    html += `<i style="left:${(rand(i, 1) * 100).toFixed(1)}%;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px;animation-duration:${(7 + rand(i, 2) * 9).toFixed(1)}s,${(2.5 + rand(i, 4) * 3).toFixed(1)}s;animation-delay:${(-rand(i, 5) * 14).toFixed(1)}s,0s;opacity:${(0.45 + rand(i, 6) * 0.5).toFixed(2)}"></i>`;
  }
  snow.innerHTML = html;
}
