// The Freshness replay: the last 30 days played back day by day on the map. Each frame paints
// the floor the robot cleaned that day (all its runs together) in the rooms' own colours over a
// dimmed home, with the date, the area and a scrubber of little day bars to jump around.
// The frames come from the server as 1-bit images on the room mask's grid (GET …/timelapse).

import { api, devicePath } from "./api";
import { $, closest, cssVar, errorMessage, esc, hexRgb, icon, toast } from "./dom";
import { renderFreshPanel } from "./freshness";
import { fx } from "./fxtools";
import { decodeMask } from "./map/core";
import { inner, stage } from "./map/elements";
import { roomColours } from "./map/paint";
import { S } from "./state";
import type { Mask } from "./types";

interface Frame {
  day: string; // YYYY-MM-DD
  ts: number; // its midnight
  runs: number;
  mapped: boolean;
  seconds: number;
  area: number; // m² of floor cleaned that day
  rooms: number[]; // rooms it covered at least half of
  image: string | null;
}

interface Timelapse {
  available: boolean;
  map?: string;
  w: number;
  h: number;
  frames: Frame[];
}

const STEP_MS = 720;
let tl: Timelapse | null = null;
let masks: (Mask | null)[] = [];
let loadedFor = { key: "", at: 0 };
let index = 0;
let playing = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let watch: ReturnType<typeof setInterval> | undefined;
let canvases: HTMLCanvasElement[] = [];
let front = 0;
let hud: HTMLElement | null = null;
let loading = false;

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const dayDate = (f: Frame) => new Date(`${f.day}T12:00:00`);
const dayLabel = (f: Frame) => dayDate(f).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });

/* ---- starting and stopping ---- */

export async function toggleReplay(): Promise<void> {
  if (fx.replaying) return stopReplay();
  return startReplay();
}

export async function startReplay(): Promise<void> {
  if (loading || !S.map || !S.mask || !S.duid) return;
  fx.replaying = true;
  renderFreshPanel();
  showHud();
  setHudBusy(true);
  loading = true;
  try {
    const key = `${S.duid}:${S.map.image}`;
    if (!tl || loadedFor.key !== key || Date.now() - loadedFor.at > 5 * 60_000) {
      const data = await api<Timelapse>(devicePath("timelapse?days=30"));
      const decoded = await Promise.all(data.frames.map((f) => (f.image ? decodeMask(f.image).catch(() => null) : Promise.resolve(null))));
      tl = data;
      masks = decoded;
      loadedFor = { key, at: Date.now() };
    }
  } catch (e) {
    toast(`Couldn't load the replay: ${errorMessage(e)}`, true);
    stopReplay();
    return;
  } finally {
    loading = false;
  }
  if (!fx.replaying) return; // closed while it loaded
  const mask = S.mask;
  if (!tl?.available || !mask || !masks.some((m) => m && m.w === mask.w && m.h === mask.h)) {
    toast("Nothing to replay yet: no runs with a map in the last 30 days");
    stopReplay();
    return;
  }
  ensureCanvases(mask);
  inner.classList.add("fx-replaying");
  renderHud();
  setHudBusy(false);
  // Start on the first day with a run, so it gets going straight away.
  index = Math.max(0, tl.frames.findIndex((f) => f.runs > 0));
  show(index, true);
  play();
  watch = setInterval(() => {
    // Leaving the Freshness view, or a new layout, ends it.
    if (S.viewMode !== "fresh" || !S.mask || S.mask.w !== canvases[0]?.width || S.mask.h !== canvases[0]?.height) stopReplay();
  }, 400);
}

export function stopReplay(): void {
  pause();
  clearInterval(watch);
  fx.replaying = false;
  inner.classList.remove("fx-replaying");
  for (const c of canvases) c.classList.remove("on");
  if (hud) {
    const wasFocused = hud.contains(document.activeElement);
    hud.remove();
    hud = null;
    if (wasFocused) document.querySelector<HTMLElement>('[data-fx="replay"]')?.focus();
  }
  renderFreshPanel();
}

function play(): void {
  if (!tl) return;
  if (index >= tl.frames.length - 1) show(0); // play again from the start
  playing = true;
  syncPlay();
  const step = () => {
    if (!playing || !tl) return;
    if (index >= tl.frames.length - 1) {
      pause();
      return;
    }
    show(index + 1);
    timer = setTimeout(step, STEP_MS);
  };
  timer = setTimeout(step, STEP_MS);
}

function pause(): void {
  playing = false;
  clearTimeout(timer);
  syncPlay();
}

/* ---- painting a day ---- */

function ensureCanvases(mask: Mask): void {
  if (!canvases.length) {
    canvases = [0, 1].map(() => {
      const c = document.createElement("canvas");
      c.className = "fx-rp-canvas";
      c.setAttribute("aria-hidden", "true");
      return c;
    });
    $("#map-carpets").after(...canvases);
  }
  for (const c of canvases) {
    c.width = mask.w;
    c.height = mask.h;
  }
}

type RGB = [number, number, number];
const tone = (name: string, fallback: string): RGB => hexRgb(cssVar(name) || fallback);
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Draw a day on the back canvas and cross-fade to it. */
function paint(i: number, instant = false): void {
  const mask = S.mask;
  if (!mask || !tl || canvases.length < 2) return;
  const day = masks[i];
  const cover = day && day.w === mask.w && day.h === mask.h ? day.data : null;
  const { w, h, data } = mask;
  const rooms = roomColours();
  const floor = tone("--fx-rp-floor", "#e8e6ee");
  const wall = tone("--fx-rp-wall", "#4a4d5c");
  const furniture = tone("--fx-rp-furniture", "#d6d3dc");
  const accent = tone("--accent", "#4c7df0");
  const shine = tone("--fx-rp-shine", "#ffffff");
  const lift = Number(cssVar("--fx-rp-edge")) || 0.22;
  const covered = (o: number) => !!cover && cover[o] > 127 && data[o + 3] > 0 && data[o + 1] !== 1 && data[o + 1] !== 2;

  const back = canvases[1 - front];
  const ctx = back.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const out = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (!data[o + 3]) continue;
      const kind = data[o + 1];
      let px: RGB;
      if (kind === 1) px = wall;
      else if (kind === 2) px = furniture;
      else if (covered(o)) {
        px = rooms.get(data[o]) ?? accent;
        // A lighter rim where the cleaned floor ends, like a fresh coat of paint.
        const edge = (x > 0 && !covered(o - 4)) || (x < w - 1 && !covered(o + 4)) || (y > 0 && !covered(o - w * 4)) || (y < h - 1 && !covered(o + w * 4));
        if (edge) px = mix(px, shine, lift);
      } else px = floor;
      out[o] = px[0];
      out[o + 1] = px[1];
      out[o + 2] = px[2];
      out[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const prev = canvases[front];
  back.classList.toggle("instant", instant || reduced());
  prev.classList.toggle("instant", instant || reduced());
  back.classList.add("on");
  prev.classList.remove("on");
  front = 1 - front;
}

function show(i: number, instant = false): void {
  if (!tl) return;
  index = Math.max(0, Math.min(tl.frames.length - 1, i));
  paint(index, instant);
  syncHud();
}

/* ---- the player ---- */

function showHud(): void {
  hud?.remove();
  hud = document.createElement("div");
  hud.className = "fx-rp";
  hud.setAttribute("role", "group");
  hud.setAttribute("aria-label", "Replay of the last 30 days");
  hud.innerHTML = `<div class="fx-rp-loading"><span class="fx-rp-spin"></span>Getting the last 30 days…</div>`;
  // The map pans on drag: keep the player's own clicks and drags to itself.
  for (const ev of ["pointerdown", "mousedown", "wheel", "dblclick"]) hud.addEventListener(ev, (e) => e.stopPropagation());
  hud.addEventListener("click", (e) => {
    e.stopPropagation();
    if (closest(e.target, "[data-rp=close]")) return stopReplay();
    if (closest(e.target, "[data-rp=play]")) return playing ? pause() : play();
    const bar = closest(e.target, "[data-rp-day]");
    if (bar) {
      pause();
      show(Number(bar.dataset.rpDay));
    }
  });
  hud.addEventListener("input", (e) => {
    const r = closest<HTMLInputElement>(e.target, "[data-rp-range]");
    if (!r) return;
    pause();
    show(Number(r.value));
  });
  hud.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      stopReplay();
    }
  });
  stage.append(hud);
}

function setHudBusy(on: boolean): void {
  hud?.classList.toggle("busy", on);
}

function renderHud(): void {
  if (!hud || !tl) return;
  const max = Math.max(...tl.frames.map((f) => f.area), 1);
  const rooms = roomColours();
  const bars = tl.frames
    .map((f, k) => {
      const segs = f.rooms.length
        ? f.rooms.map((id) => {
            const c = rooms.get(id);
            return `<b style="background:${c ? `rgb(${c.join(",")})` : "var(--accent)"}"></b>`;
          }).join("")
        : f.area
          ? `<b style="background:var(--accent)"></b>`
          : "";
      const h = f.area ? Math.max(14, (f.area / max) * 100) : 0;
      const first = new Date(`${f.day}T12:00:00`).getDate() === 1;
      return `<i data-rp-day="${k}" class="${f.area ? "" : "none"}${first ? " month" : ""}" style="--h:${h}%" title="${esc(dayLabel(f))}${f.area ? ` · ${f.area} m²` : ""}"><span>${segs}</span></i>`;
    })
    .join("");
  hud.innerHTML = `
    <button class="fx-rp-btn fx-rp-play" data-rp="play" aria-label="Pause">${icon("pause")}</button>
    <div class="fx-rp-when" aria-live="polite"><b class="fx-rp-date"></b><span class="fx-rp-meta"></span></div>
    <div class="fx-rp-track">
      <div class="fx-rp-bars" aria-hidden="true">${bars}</div>
      <input type="range" data-rp-range min="0" max="${tl.frames.length - 1}" step="1" value="${index}" aria-label="Day">
    </div>
    <button class="fx-rp-btn fx-rp-x" data-rp="close" aria-label="Close the replay" title="Close (Esc)">${icon("x")}</button>`;
  hud.querySelector<HTMLButtonElement>("[data-rp=play]")?.focus({ preventScroll: true });
}

function syncPlay(): void {
  const b = hud?.querySelector<HTMLButtonElement>("[data-rp=play]");
  if (!b || !tl) return;
  const ended = !playing && index >= tl.frames.length - 1;
  b.innerHTML = icon(playing ? "pause" : "play");
  b.setAttribute("aria-label", playing ? "Pause" : ended ? "Play again" : "Play");
  b.title = b.getAttribute("aria-label") ?? "";
  hud?.querySelector(".fx-rp-when")?.setAttribute("aria-live", playing ? "off" : "polite");
}

function syncHud(): void {
  if (!hud || !tl) return;
  const f = tl.frames[index];
  const date = hud.querySelector(".fx-rp-date");
  const meta = hud.querySelector(".fx-rp-meta");
  const range = hud.querySelector<HTMLInputElement>("[data-rp-range]");
  const today = index === tl.frames.length - 1;
  const when = today ? "Today" : index === tl.frames.length - 2 ? "Yesterday" : dayLabel(f);
  const what = f.area
    ? `${f.area.toLocaleString([], { maximumFractionDigits: 1 })} m² · ${f.runs} ${f.runs === 1 ? "run" : "runs"}`
    : f.runs
      ? `${f.runs} ${f.runs === 1 ? "run" : "runs"} · no map`
      : "No clean";
  if (date) date.textContent = when;
  if (meta) meta.textContent = what;
  if (range) {
    range.value = String(index);
    range.setAttribute("aria-valuetext", `${dayLabel(f)}: ${what}`);
  }
  hud.querySelectorAll<HTMLElement>("[data-rp-day]").forEach((b, k) => {
    b.classList.toggle("at", k === index);
    b.classList.toggle("past", k < index);
  });
  hud.style.setProperty("--progress", `${(index / Math.max(1, tl.frames.length - 1)) * 100}%`);
  syncPlay();
}

// Esc ends the replay from anywhere on the page (dialogs keep their own Esc).
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !fx.replaying || document.querySelector(".wr-backdrop:not([hidden]), .fx-tour")) return;
  if (closest(e.target, "input, select, textarea") && !closest(e.target, ".fx-rp")) return;
  stopReplay();
});
