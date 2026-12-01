// Candy mode: a game layer over the flat maps. Candies are scattered over the floor of every
// room and the robot eats each one its cleaning path rolls over, with a score, bonus lollipops,
// a bonus for clearing a room and a best score per map. It's all worked out from the path the
// robot reports, so it plays along with a real clean and starts over with the next run.

import { $, esc, toast } from "../dom";
import { S } from "../state";
import { sfx } from "../sound";

const svg = $<SVGSVGElement>("#map-candy");
const hud = $("#candy-hud");

const STEP = 10; // blocks between candies (50 cm)
const CLEAR = 3; // blocks of free floor a candy needs round it (no walls or furniture)
const REACH = 3; // blocks: half the robot's swath, what it eats on its way
const LOLLY_EVERY = 17; // about one in this many is a lollipop
const POINTS = { candy: 10, lolly: 50, room: 200 };
const COLOURS = ["#ff5fa2", "#ffb020", "#3ddc97", "#4cc9f0", "#b388ff", "#ff7a59", "#f9e84a"];

export interface Candy {
  x: number; // base px
  y: number;
  cell: number; // block index on the mask
  room: number;
  lolly: boolean;
  colour: string;
  turn: number; // degrees
}

let layout = { key: "", candies: [] as Candy[] };
let covered = { key: "", cells: new Uint8Array(0) };
let shown: Set<number> | null = null; // what the drawing shows as eaten; null: nothing drawn yet
let cleared = new Set<number>(); // rooms with every candy eaten this run

/** A stable pseudo-random number in [0, 1) for a spot, so the candies don't move between draws. */
const rand = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const visible = () => S.layers.candy && !S.edit && (S.viewMode === "2d" || S.viewMode === "plan");

/* ---- where the candies go ---- */

export function place(): Candy[] {
  const m = S.map!;
  const mask = S.mask!;
  const key = `${m.mask.length}:${m.mask.slice(-48)}:${m.width}`;
  if (layout.key === key) return layout.candies;
  const { w, h, data } = mask;
  const floor = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const o = (y * w + x) * 4;
    return data[o + 3] > 0 && data[o] > 0 && data[o + 1] !== 1 && data[o + 1] !== 2;
  };
  const candies: Candy[] = [];
  for (let row = 0, y = CLEAR; y < h - CLEAR; row++, y += STEP) {
    for (let x = CLEAR + (row % 2 ? STEP / 2 : 0); x < w - CLEAR; x += STEP) {
      // A little jitter so it looks scattered, not printed.
      const cx = Math.round(x + (rand(x, y) - 0.5) * 3);
      const cy = Math.round(y + (rand(y, x) - 0.5) * 3);
      let ok = floor(cx, cy);
      for (let dy = -CLEAR; ok && dy <= CLEAR; dy++) for (let dx = -CLEAR; ok && dx <= CLEAR; dx++) ok = floor(cx + dx, cy + dy);
      if (!ok) continue;
      const r = rand(cx * 3, cy * 7);
      candies.push({
        x: (cx + 0.5) * m.scale,
        y: (cy + 0.5) * m.scale,
        cell: cy * w + cx,
        room: data[(cy * w + cx) * 4],
        lolly: Math.floor(r * 1000) % LOLLY_EVERY === 0,
        colour: COLOURS[Math.floor(r * COLOURS.length)],
        turn: Math.round((rand(cy, cx * 5) - 0.5) * 70),
      });
    }
  }
  layout = { key, candies };
  return candies;
}

/* ---- where the robot has been ---- */

const DISK: number[][] = [];
for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) if (dx * dx + dy * dy <= REACH * REACH) DISK.push([dx, dy]);

/** The blocks the robot's path has rolled over this run. */
export function coverage(): Uint8Array {
  const m = S.map!;
  const { w, h } = S.mask!;
  const lines = m.path ?? [];
  const last = lines.at(-1)?.at(-1);
  const key = `${w}:${h}:${lines.length}:${lines.reduce((n, l) => n + l.length, 0)}:${last?.join(",") ?? ""}`;
  if (covered.key === key) return covered.cells;
  const cells = new Uint8Array(w * h);
  const mark = (bx: number, by: number) => {
    for (const [dx, dy] of DISK) {
      const x = Math.round(bx) + dx;
      const y = Math.round(by) + dy;
      if (x >= 0 && y >= 0 && x < w && y < h) cells[y * w + x] = 1;
    }
  };
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const [x1, y1] = line[i];
      const [x0, y0] = i ? line[i - 1] : line[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / m.scale / 0.75));
      for (let s = 1; s <= steps; s++) mark((x0 + ((x1 - x0) * s) / steps) / m.scale, (y0 + ((y1 - y0) * s) / steps) / m.scale);
    }
  }
  covered = { key, cells };
  return cells;
}

/* ---- drawing ---- */

function candyShape(c: Candy, r: number, winter: boolean): string {
  if (winter && !c.lolly) {
    // A candy cane: a white crook with red stripes.
    const d = `M0 ${r * 1.9} L0 ${-r * 0.5} A${r * 0.75} ${r * 0.75} 0 0 1 ${r * 1.5} ${-r * 0.5}`;
    return `<path d="${d}" class="cane" stroke-width="${r * 0.62}"/>
      <path d="${d}" class="cane-stripes" stroke-width="${r * 0.62}" stroke-dasharray="${r * 0.42} ${r * 0.42}"/>`;
  }
  if (c.lolly) {
    return `<line x1="0" y1="0" x2="0" y2="${r * 2.8}" class="stick" stroke-width="${r * 0.38}"/>
      <circle r="${r * 1.5}" fill="${c.colour}" class="body"/>
      <circle r="${r * 0.9}" class="swirl" stroke-width="${r * 0.32}" stroke-dasharray="${r * 1.2} ${r * 0.7}"/>
      <circle r="${r * 0.28}" fill="#fff" opacity=".85"/>`;
  }
  return `<polygon points="${-r * 0.9},0 ${-r * 1.9},${-r * 0.8} ${-r * 1.9},${r * 0.8}" fill="${c.colour}" class="wrap"/>
    <polygon points="${r * 0.9},0 ${r * 1.9},${-r * 0.8} ${r * 1.9},${r * 0.8}" fill="${c.colour}" class="wrap"/>
    <ellipse rx="${r * 1.15}" ry="${r * 0.9}" fill="${c.colour}" class="body"/>
    <ellipse cx="${-r * 0.35}" cy="${-r * 0.32}" rx="${r * 0.38}" ry="${r * 0.22}" fill="#fff" opacity=".7"/>`;
}

/** Draw the candies and the score, eating whatever the path has reached since the last time. */
export function renderCandy(): void {
  const m = S.map;
  const on = !!m && !!S.mask && visible();
  svg.classList.toggle("on", on);
  hud.hidden = !on;
  if (!on || !m || !S.mask) return;

  const candies = place();
  const cells = coverage();
  const eaten = new Set<number>();
  candies.forEach((c, i) => cells[c.cell] && eaten.add(i));

  // A new run: the path started over, so the candies are back. No eating animation for that.
  if (shown && [...shown].some((i) => !eaten.has(i))) {
    shown = null;
    cleared = new Set();
  }
  const fresh = shown ? [...eaten].filter((i) => !shown!.has(i)) : [];
  const live = shown !== null;

  const winter = S.layers.winter;
  if (!shown || fresh.length || svg.dataset.layout !== layout.key || svg.dataset.winter !== String(winter)) {
    svg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);
    const r = 1.45 * m.scale;
    svg.innerHTML = candies
      .map((c, i) => {
        const state = !eaten.has(i) ? "" : fresh.includes(i) ? " pop" : " gone";
        return `<g transform="translate(${c.x.toFixed(1)} ${c.y.toFixed(1)}) rotate(${c.turn})"><g class="candy${c.lolly ? " lolly" : ""}${state}">${candyShape(c, r, winter)}</g></g>`;
      })
      .join("");
    svg.dataset.layout = layout.key;
    svg.dataset.winter = String(winter);
    // Floating points over the ones just eaten (a few, so a long jump doesn't flood the map).
    for (const i of fresh.slice(0, 8)) {
      const c = candies[i];
      svg.insertAdjacentHTML("beforeend", `<text class="plus" x="${c.x}" y="${c.y - r * 2}" font-size="${r * 2.6}">+${c.lolly ? POINTS.lolly : POINTS.candy}</text>`);
    }
    if (fresh.length) {
      munch();
      sfx(fresh.some((i) => candies[i].lolly) ? "lolly" : "crunch");
      if (fresh.some((i) => candies[i].lolly)) document.dispatchEvent(new CustomEvent("robot-say", { detail: "Yum, a lollipop!" }));
    }
  }
  shown = eaten;

  // Rooms with every candy gone this run.
  const byRoom = new Map<number, { all: number; eaten: number }>();
  candies.forEach((c, i) => {
    const r = byRoom.get(c.room) ?? { all: 0, eaten: 0 };
    r.all++;
    if (eaten.has(i)) r.eaten++;
    byRoom.set(c.room, r);
  });
  for (const [id, r] of byRoom) {
    if (r.all && r.eaten === r.all && !cleared.has(id)) {
      cleared.add(id);
      if (live) {
        toast(`${m.rooms.find((x) => x.id === id)?.name ?? "A room"} cleared! +${POINTS.room}`);
        sfx("cleared");
      }
    }
  }

  const lollies = [...eaten].filter((i) => candies[i].lolly).length;
  const score = (eaten.size - lollies) * POINTS.candy + lollies * POINTS.lolly + cleared.size * POINTS.room;
  const bestKey = `candy-best:${m.image}`;
  let best = 0;
  try {
    best = Number(localStorage.getItem(bestKey)) || 0;
    if (score > best) localStorage.setItem(bestKey, String((best = score)));
  } catch {
    best = Math.max(best, score);
  }
  hud.innerHTML = `<span class="candy-ic" aria-hidden="true"></span>
    <b>${eaten.size}</b><span class="of">/ ${candies.length}</span>
    <span class="sep"></span><b>${score.toLocaleString()}</b><span class="of">pts</span>
    ${best > score ? `<span class="sep"></span><span class="of">best ${esc(best.toLocaleString())}</span>` : ""}`;
  hud.title = `Candy mode: ${eaten.size} of ${candies.length} eaten this run${cleared.size ? `, ${cleared.size} room${cleared.size === 1 ? "" : "s"} cleared` : ""}`;
}

/** The robot gives a happy little bounce when it eats. */
function munch(): void {
  const robot = document.getElementById("robot-marker");
  if (!robot) return;
  robot.classList.remove("munch");
  void robot.offsetWidth; // restart the animation
  robot.classList.add("munch");
  setTimeout(() => robot.classList.remove("munch"), 600);
}
