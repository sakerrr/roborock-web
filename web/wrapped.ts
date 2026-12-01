// Cleaning Wrapped: the robot's highlights for the last week, month or all time, as a recap
// overlay of big-number cards. Opened from the Freshness panel ("Your month") and from
// Settings → History. The numbers come from the server's history (GET …/recap?days=N).

import { api, devicePath } from "./api";
import { $$, closest, cssVar, esc, errorMessage, hexRgb, icon } from "./dom";
import { roomColours } from "./map/paint";
import { S } from "./state";

interface RoomCount {
  id: number;
  cleans: number;
  mops: number;
  last_cleaned: number | null;
}

interface Recap {
  available: boolean;
  days: number;
  from: number | null;
  to: number;
  first: number | null;
  runs: number;
  area: number;
  home: number;
  times_home: number | null;
  seconds: number;
  longest: { begin: number; duration: number; area: number | null } | null;
  fastest: { begin: number; pace: number; duration: number; area: number | null } | null;
  weekdays: number[];
  busiest_day: number | null;
  hours: number[];
  rooms: RoomCount[];
  most_cleaned: RoomCount | null;
  most_neglected: RoomCount | null;
  mapped: number;
  mopped: { runs: number; share: number; area: number };
  active_days: number;
  streak: number;
  best_streak: number;
  recent?: boolean[];
}

type Period = 7 | 30 | 0;
const PERIODS: { days: Period; label: string; title: string }[] = [
  { days: 7, label: "Week", title: "Your week" },
  { days: 30, label: "Month", title: "Your month" },
  { days: 0, label: "All time", title: "All time" },
];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY = 86400;

let root: HTMLElement | null = null;
let period: Period = 30;
let returnFocus: HTMLElement | null = null;
let loadToken = 0;
const cache = new Map<string, { at: number; data: Recap }>();

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const dateShort = (ts: number) => new Date(ts * 1000).toLocaleDateString([], { day: "numeric", month: "short" });
const dateLong = (ts: number) => new Date(ts * 1000).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
const roomName = (id: number) => S.map?.rooms.find((r) => r.id === id)?.name ?? `Room ${id}`;

/* ---- opening and closing ---- */

export function openWrapped(days = 30): void {
  if (!S.duid) return;
  period = days === 7 ? 7 : days <= 0 ? 0 : 30;
  const el = ensureRoot();
  if (el.hidden) returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  el.hidden = false;
  document.documentElement.classList.add("fx-locked");
  requestAnimationFrame(() => el.classList.add("open"));
  renderHead();
  void load();
  el.querySelector<HTMLButtonElement>(".wr-periods .active")?.focus({ preventScroll: true });
}

export function closeWrapped(): void {
  if (!root || root.hidden) return;
  root.classList.remove("open");
  root.hidden = true;
  document.documentElement.classList.remove("fx-locked");
  returnFocus?.focus({ preventScroll: true });
  returnFocus = null;
}

function ensureRoot(): HTMLElement {
  if (root) return root;
  root = document.createElement("div");
  root.className = "wr-backdrop";
  root.hidden = true;
  root.innerHTML = `
    <div class="wr" role="dialog" aria-modal="true" aria-labelledby="wr-title" aria-describedby="wr-range">
      <header class="wr-head">
        <div class="wr-head-text">
          <div class="wr-eyebrow">${icon("spark")}Cleaning Wrapped</div>
          <h2 id="wr-title">Your month</h2>
          <div class="wr-range" id="wr-range"></div>
        </div>
        <div class="wr-head-tools">
          <div class="seg small wr-periods" role="group" aria-label="Period">
            ${PERIODS.map((p) => `<button data-wr-days="${p.days}" aria-pressed="false">${p.label}</button>`).join("")}
          </div>
          <button class="wr-close" data-wr-close aria-label="Close">${icon("x")}</button>
        </div>
      </header>
      <div class="wr-body" aria-live="polite" aria-busy="true"></div>
    </div>`;
  document.body.append(root);

  root.addEventListener("click", (e) => {
    if (e.target === root || closest(e.target, "[data-wr-close]")) return closeWrapped();
    const p = closest<HTMLButtonElement>(e.target, "[data-wr-days]");
    if (p) {
      period = Number(p.dataset.wrDays) as Period;
      renderHead();
      void load();
      return;
    }
    if (closest(e.target, "[data-wr-all]")) {
      period = 0;
      renderHead();
      void load();
    }
  });
  // Keys stay in the dialog: Esc closes it, Tab goes round its buttons, and the map behind
  // doesn't pan or zoom while it's open.
  root.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      closeWrapped();
    } else if (e.key === "Tab") trapTab(e);
  });
  return root;
}

function trapTab(e: KeyboardEvent): void {
  if (!root) return;
  const items = $$<HTMLElement>("button:not(:disabled), [tabindex='0']", root).filter((b) => b.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function renderHead(r?: Recap): void {
  if (!root) return;
  const p = PERIODS.find((x) => x.days === period) ?? PERIODS[1];
  root.querySelector("#wr-title")!.textContent = p.title;
  for (const b of $$<HTMLButtonElement>("[data-wr-days]", root)) {
    const on = Number(b.dataset.wrDays) === period;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  const range = root.querySelector("#wr-range")!;
  if (!r) range.textContent = " ";
  else if (r.days === 0) range.textContent = r.first ? `Since ${new Date(r.first * 1000).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}` : "Everything so far";
  else range.textContent = `${dateShort(r.from ?? r.to - r.days * DAY)} – ${dateShort(r.to)}`;
}

/* ---- loading ---- */

async function load(): Promise<void> {
  if (!root || !S.duid) return;
  const body = root.querySelector<HTMLElement>(".wr-body")!;
  const key = `${S.duid}:${period}`;
  const hit = cache.get(key);
  const token = ++loadToken;
  if (hit && Date.now() - hit.at < 5 * 60_000) {
    show(hit.data, body);
    return;
  }
  body.setAttribute("aria-busy", "true");
  body.innerHTML = skeleton();
  try {
    const data = await api<Recap>(devicePath(`recap?days=${period}`));
    cache.set(key, { at: Date.now(), data });
    if (token === loadToken) show(data, body);
  } catch (e) {
    if (token !== loadToken) return;
    body.setAttribute("aria-busy", "false");
    body.innerHTML = `<div class="wr-empty">${icon("alert")}<h3>Couldn't make your recap</h3><p>${esc(errorMessage(e))}</p></div>`;
  }
}

function show(r: Recap, body: HTMLElement): void {
  renderHead(r);
  body.setAttribute("aria-busy", "false");
  body.innerHTML = r.available && r.runs ? cards(r) : empty(r);
  body.scrollTop = 0;
  animateIn(body);
}

const skeleton = () =>
  `<div class="wr-grid">${[["hero", ""], ["", ""], ["", ""], ["", ""], ["", ""], ["", ""]]
    .map(([c]) => `<div class="wr-card wr-skel ${c ? `wr-${c}` : ""}"><div class="skel" style="height:14px;width:40%"></div><div class="skel" style="height:44px;width:60%;margin-top:16px"></div></div>`)
    .join("")}</div>`;

function empty(r: Recap): string {
  const other = period !== 0 ? `<button class="btn-soft" data-wr-all>See all time</button>` : "";
  const text = !r.available
    ? "There's no map yet. Once the robot has finished a full clean, its highlights show up here."
    : period === 0
      ? "Every run the robot finishes while this app is running is added here, so this fills in as it cleans."
      : `No runs in the last ${period === 7 ? "week" : "month"}. The robot's been taking it easy.`;
  return `<div class="wr-empty">${emptyArt()}<h3>Nothing to wrap up yet</h3><p>${text}</p>${other}</div>`;
}

/* ---- the cards ---- */

function cards(r: Recap): string {
  const out: string[] = [];
  const times = r.times_home ?? 0;

  // Hero: the floor it covered, and how many times that is your home.
  const houses = Math.min(24, Math.max(1, Math.round(times)));
  out.push(`<section class="wr-card wr-hero" style="--i:0">
    <div class="wr-hero-glow" aria-hidden="true"></div>
    <div class="wr-label">${icon("layers")}Floor cleaned</div>
    <div class="wr-big wr-huge">${num(r.area, r.area >= 100 ? 0 : 1)}<span class="wr-unit">m²</span></div>
    ${times >= 1 ? `<p class="wr-hero-line">That's <b>${num(times, times >= 10 ? 0 : 1)} times</b> your home</p>` : r.home ? `<p class="wr-hero-line">About <b>${Math.round(times * 100)}%</b> of your home</p>` : ""}
    <div class="wr-houses" aria-hidden="true">${Array.from({ length: houses }, (_, i) => `<i style="--k:${i}">${houseSvg()}</i>`).join("")}${times > 24 ? `<span>+${Math.round(times - 24)}</span>` : ""}</div>
    ${r.home ? `<div class="wr-hero-foot">Your home is ${r.home.toLocaleString()} m² of floor</div>` : ""}
  </section>`);

  const perWeek = r.days ? (r.runs / r.days) * 7 : null;
  out.push(stat(1, "history", "Runs", num(r.runs, 0), "",
    r.days ? `On ${plural(r.active_days, "day")} of ${r.days}${perWeek && r.days > 7 ? ` · ${perWeek.toFixed(perWeek >= 10 ? 0 : 1)} a week` : ""}` : `On ${plural(r.active_days, "day")}`));

  const hours = r.seconds / 3600;
  out.push(stat(2, "clock", "Time cleaning", hours >= 1 ? num(hours, hours >= 10 ? 0 : 1) : num(r.seconds / 60, 0), hours >= 1 ? "h" : "min",
    hours >= 2 ? `Of quiet work, so you didn't have to` : "Of quiet work"));

  if (r.longest) {
    out.push(stat(3, "route", "Longest run", durationBig(r.longest.duration), "",
      `${r.longest.area ? `${r.longest.area} m² · ` : ""}${dateLong(r.longest.begin)}`, true));
  }
  if (r.fastest) {
    out.push(stat(4, "bolt", "Fastest pace", num(Math.round(r.fastest.pace), 0), "s per m²",
      `${r.fastest.area ?? "–"} m² in ${Math.round(r.fastest.duration / 60)} min · ${dateLong(r.fastest.begin)}`));
  }
  if (r.busiest_day != null) out.push(busiest(5, r));

  if (r.most_cleaned) out.push(roomCard(6, "fav", r.most_cleaned, r));
  if (r.most_neglected) out.push(roomCard(7, "lonely", r.most_neglected, r));

  out.push(mopCard(8, r));
  out.push(streakCard(9, r));
  const candy = candyBest();
  if (candy) {
    out.push(`<section class="wr-card wr-candy" style="--i:10">
      <div class="wr-label">${candySvg()}Best candy score</div>
      <div class="wr-big">${num(candy, 0)}<span class="wr-unit">pts</span></div>
      <p class="wr-sub">Your high score in candy mode</p>
    </section>`);
  } else {
    out.push(stat(10, "check", "Days with a clean", num(r.active_days, 0), r.days ? `of ${r.days}` : "",
      r.best_streak > 1 ? `Best streak: ${plural(r.best_streak, "day")} in a row` : "Every clean counts"));
  }
  if (r.rooms.length > 1 && r.mapped) out.push(roomsCard(11, r));
  return `<div class="wr-grid">${out.join("")}</div>
    <p class="wr-foot">${S.auth?.demo ? "Made-up history for the demo." : "From the runs this app has recorded. Rooms count when a run covered half their floor."}</p>`;
}

/** A big number, counted up when the card appears. */
function num(v: number, decimals: number): string {
  const text = v.toLocaleString([], { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
  return `<span class="wr-n" data-count="${v}" data-dec="${decimals}">${text}</span>`;
}

function durationBig(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${num(m, 0)}<span class="wr-unit">min</span>`;
  return `${num(Math.floor(m / 60), 0)}<span class="wr-unit">h</span> ${num(m % 60, 0)}<span class="wr-unit">min</span>`;
}

function stat(i: number, ic: string, label: string, big: string, unit: string, sub: string, raw = false): string {
  return `<section class="wr-card" style="--i:${i}">
    <div class="wr-label">${icon(ic)}${label}</div>
    <div class="wr-big">${big}${unit && !raw ? `<span class="wr-unit">${unit}</span>` : ""}</div>
    <p class="wr-sub">${sub}</p>
  </section>`;
}

function busiest(i: number, r: Recap): string {
  const max = Math.max(...r.weekdays, 1);
  const tops = r.weekdays.flatMap((n, k) => (n === max ? [k] : []));
  // A tie for first isn't much of a favourite: two share it, three or more is the whole week.
  const word = tops.length === 1 ? `${DAY_NAMES[tops[0]]}s` : tops.length === 2 ? tops.map((k) => DAY_NAMES[k].slice(0, 3)).join(" & ") : "All week";
  const label = DAY_NAMES.map((d, k) => `${d} ${r.weekdays[k]}`).join(", ");
  const when = timeOfDay(r.hours);
  return `<section class="wr-card wr-days" style="--i:${i}">
    <div class="wr-label">${icon("history")}Busiest day</div>
    <div class="wr-big wr-word">${word}</div>
    <div class="wr-bars" role="img" aria-label="Runs by day of the week: ${label}">
      ${r.weekdays.map((n, k) => `<div class="wr-bar${n === max ? " top" : ""}"><i style="--h:${Math.max(4, (n / max) * 100)}%"></i><span>${DAY_LETTERS[k]}</span></div>`).join("")}
    </div>
    <p class="wr-sub">${tops.length > 2 ? `Spread over the week${when ? `, ${when.toLowerCase()}` : ""}` : when}</p>
  </section>`;
}

function timeOfDay(hours: number[]): string {
  const parts = [
    { name: "mornings", from: 5, to: 12 },
    { name: "afternoons", from: 12, to: 17 },
    { name: "evenings", from: 17, to: 22 },
  ];
  const sum = (a: number, b: number) => hours.slice(a, b).reduce((s, n) => s + n, 0);
  const night = sum(22, 24) + sum(0, 5);
  const best = parts.map((p) => ({ name: p.name, n: sum(p.from, p.to) })).concat({ name: "nights", n: night }).sort((a, b) => b.n - a.n)[0];
  return best?.n ? `Mostly in the ${best.name}` : "";
}

function roomCard(i: number, kind: "fav" | "lonely", c: RoomCount, r: Recap): string {
  const name = roomName(c.id);
  const col = roomColours().get(c.id);
  const css = col ? `rgb(${col.join(",")})` : "var(--accent)";
  const fav = kind === "fav";
  const last = c.last_cleaned ? Math.floor((r.to - c.last_cleaned) / DAY) : null;
  const sub = fav
    ? c.mops ? `Mopped ${plural(c.mops, "time")} too` : "The robot's favourite spot"
    : last == null ? "Not cleaned yet. It's feeling a little left out" : last >= 2 ? `Last cleaned ${last} days ago. It's feeling a little left out` : "Still gets its turn";
  const count = c.cleans === 0 ? `<span class="wr-word">Not once</span>` : `${num(c.cleans, 0)}<span class="wr-unit">${c.cleans === 1 ? "clean" : "cleans"}</span>`;
  return `<section class="wr-card wr-room wr-${kind}" style="--i:${i};--room:${css}">
    <div class="wr-room-text">
      <div class="wr-label">${icon(fav ? "spark" : "moon")}${fav ? "Most cleaned room" : "Most neglected room"}</div>
      <div class="wr-room-name"><i></i>${esc(name)}</div>
      <div class="wr-big">${count}</div>
      <p class="wr-sub">${sub}</p>
    </div>
    <img class="wr-mini" alt="Where the ${esc(name)} is in your home" src="${miniMap(c.id)}">
  </section>`;
}

function mopCard(i: number, r: Recap): string {
  const share = Math.max(0, Math.min(1, r.mopped.share));
  const C = 2 * Math.PI * 40;
  return `<section class="wr-card wr-mop" style="--i:${i}">
    <div class="wr-label">${icon("drop")}Mopping</div>
    <div class="wr-mop-row">
      <svg class="wr-ring" viewBox="0 0 100 100" role="img" aria-label="${Math.round(share * 100)}% of runs mopped">
        <circle cx="50" cy="50" r="40" class="track"/>
        <circle cx="50" cy="50" r="40" class="fill" style="--dash:${(share * C).toFixed(1)};--c:${C.toFixed(1)}"/>
      </svg>
      <div><div class="wr-big">${num(Math.round(share * 100), 0)}<span class="wr-unit">%</span></div>
      <p class="wr-sub">${r.mopped.runs ? `${plural(r.mopped.runs, "run")} of ${r.runs} mopped${r.mopped.area ? ` · ${Math.round(r.mopped.area)} m²` : ""}` : "Vacuum only, this time"}</p></div>
    </div>
  </section>`;
}

function streakCard(i: number, r: Recap): string {
  const recent = r.recent ?? [];
  const today = new Date();
  const dots = recent
    .map((on, k) => {
      const d = new Date(today);
      d.setDate(today.getDate() - (recent.length - 1 - k));
      const label = `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}: ${on ? "cleaned" : "no clean"}`;
      return `<i class="${on ? "on" : ""}${k === recent.length - 1 ? " today" : ""}" title="${esc(label)}"></i>`;
    })
    .join("");
  const sub = r.streak >= 2 ? "Days in a row with a clean. Keep it going" : r.streak === 1 ? "A clean today or yesterday. Another one tomorrow makes a streak" : "No clean today or yesterday";
  return `<section class="wr-card wr-streak" style="--i:${i}">
    <div class="wr-label">${flameSvg()}Current streak</div>
    <div class="wr-big">${num(r.streak, 0)}<span class="wr-unit">${r.streak === 1 ? "day" : "days"}</span></div>
    ${dots ? `<div class="wr-dots" role="img" aria-label="Days with a clean over the last two weeks: ${recent.filter(Boolean).length} of ${recent.length}">${dots}</div>` : ""}
    <p class="wr-sub">${sub}</p>
  </section>`;
}

function roomsCard(i: number, r: Recap): string {
  const max = Math.max(...r.rooms.map((c) => c.cleans), 1);
  const rows = r.rooms
    .filter((c) => S.map?.rooms.some((x) => x.id === c.id))
    .map((c, k) => {
      const col = roomColours().get(c.id);
      const css = col ? `rgb(${col.join(",")})` : "var(--accent)";
      return `<li style="--room:${css};--w:${Math.max(2, (c.cleans / max) * 100)}%;--k:${k}">
        <span class="wr-lb-name"><i></i>${esc(roomName(c.id))}</span>
        <span class="wr-lb-bar"><i></i></span>
        <b>${c.cleans}</b>
      </li>`;
    })
    .join("");
  return `<section class="wr-card wr-rooms" style="--i:${i}">
    <div class="wr-label">${icon("rooms")}Cleans by room</div>
    <ol class="wr-lb">${rows}</ol>
  </section>`;
}

/* ---- pictures ---- */

const miniCache = new Map<string, string>();

/** The home in miniature, with one room in its colour and the rest faded. */
function miniMap(id: number): string {
  const mask = S.mask;
  const m = S.map;
  if (!mask || !m) return "";
  const col = roomColours().get(id) ?? [124, 156, 255];
  const floor = hexRgb(cssVar("--fx-mini-floor") || "#e3e8ef");
  const wall = hexRgb(cssVar("--fx-mini-wall") || "#9aa3b2");
  const key = `${m.image}:${id}:${col.join()}:${floor.join()}:${wall.join()}`;
  const hit = miniCache.get(key);
  if (hit) return hit;
  const { w, h, data } = mask;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!data[(y * w + x) * 4 + 3]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return "";
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const c = document.createElement("canvas");
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const o = ((y + y0) * w + (x + x0)) * 4;
      if (!data[o + 3]) continue;
      const t = (y * cw + x) * 4;
      const kind = data[o + 1];
      const px = kind === 1 ? wall : kind === 2 ? null : data[o] === id ? col : floor;
      if (!px) continue;
      img.data.set([px[0], px[1], px[2], 255], t);
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = c.toDataURL("image/png");
  miniCache.set(key, url);
  return url;
}

function candyBest(): number {
  let best = 0;
  try {
    for (let k = 0; k < localStorage.length; k++) {
      const key = localStorage.key(k);
      if (key?.startsWith("candy-best:")) best = Math.max(best, Number(localStorage.getItem(key)) || 0);
    }
  } catch {
    // storage blocked
  }
  return best;
}

const houseSvg = () => `<svg viewBox="0 0 24 24"><path d="M3.5 11 12 4l8.5 7v8.5a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-6v6H5a1.5 1.5 0 0 1-1.5-1.5z"/></svg>`;
const flameSvg = () => `<svg class="i" viewBox="0 0 24 24"><path d="M12 2.8c.5 3 2.6 4.8 3.9 6.6A6.4 6.4 0 0 1 17.2 13 5.2 5.2 0 0 1 6.8 13c0-1.8.8-3.3 1.9-4.4.3 1.5 1 2.5 2.1 2.9-.4-3 .2-6.1 1.2-8.7z"/></svg>`;
const candySvg = () => `<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M8.2 9.6 3.5 7.5l.9 4.5-.9 4.5 4.7-2.1M15.8 9.6l4.7-2.1-.9 4.5.9 4.5-4.7-2.1M10.5 8.2l3 7.6"/></svg>`;
const emptyArt = () => `<svg class="wr-empty-art" viewBox="0 0 120 80" aria-hidden="true">
  <ellipse cx="60" cy="70" rx="40" ry="5" class="shadow"/>
  <circle cx="60" cy="42" r="26" class="body"/>
  <circle cx="60" cy="42" r="9" class="top"/>
  <path d="M50 52c3 3 7 4 10 4s7-1 10-4" class="smile"/>
  <path d="M93 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM24 26l1.4 3.4L29 31l-3.6 1.4L24 36l-1.4-3.6L19 31l3.6-1.6z" class="spark"/>
</svg>`;

/* ---- motion ---- */

function animateIn(body: HTMLElement): void {
  if (reduced()) {
    body.classList.add("wr-settled");
    return;
  }
  body.classList.remove("wr-settled");
  requestAnimationFrame(() => requestAnimationFrame(() => body.classList.add("wr-settled")));
  const els = $$<HTMLElement>(".wr-n", body);
  const start = performance.now();
  const dur = 1100;
  const targets = els.map((el) => ({ el, to: Number(el.dataset.count) || 0, dec: Number(el.dataset.dec) || 0, final: el.textContent ?? "" }));
  const tick = (t: number) => {
    const k = Math.min(1, (t - start) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    for (const x of targets) {
      x.el.textContent = k >= 1 ? x.final : (x.to * e).toLocaleString([], { maximumFractionDigits: x.dec, minimumFractionDigits: x.dec });
    }
    if (k < 1 && root && !root.hidden) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
