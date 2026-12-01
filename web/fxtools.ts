// Small shared bits of the extras (Cleaning Wrapped, the Freshness replay, the What's new tour
// and room naming) that other modules show, kept free of imports so nothing loops back.

import { icon } from "./dom";

/** Whether the Freshness replay is playing on the map (web/replay.ts keeps it up to date). */
export const fx = { replaying: false };

/** The two tiles under the Freshness panel's title: replay the month, and Cleaning Wrapped. */
export function freshTools(): string {
  return `<div class="fx-fresh-tools"><div class="fx-ft">
    <button class="fx-tile${fx.replaying ? " on" : ""}" data-fx="replay" aria-pressed="${fx.replaying}" title="Play the last 30 days on the map">
      <span class="fx-tile-ic">${icon(fx.replaying ? "stop" : "play")}</span>
      <span class="fx-tile-tx"><b>${fx.replaying ? "Stop" : "Replay"}</b><span>30 days</span></span>
    </button>
    <button class="fx-tile fx-tile-wrapped" data-fx="wrapped" data-days="30" title="Cleaning Wrapped: your month in numbers">
      <span class="fx-tile-ic">${icon("spark")}</span>
      <span class="fx-tile-tx"><b>Your month</b><span>Wrapped</span></span>
    </button>
  </div></div>`;
}
