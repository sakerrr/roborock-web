// Wires up the extras: Cleaning Wrapped, the Freshness replay, the What's new tour and the
// room-naming card. Buttons anywhere in the app open them with a data-fx attribute:
//   data-fx="wrapped" (data-days="7|30|0"), data-fx="replay", data-fx="tour".

import { closest } from "./dom";
import { syncNamesHint } from "./roomnames";
import { toggleReplay } from "./replay";
import { maybeAutoTour, startTour } from "./tour";
import { openWrapped } from "./wrapped";

document.addEventListener("click", (e) => {
  const t = closest<HTMLElement>(e.target, "[data-fx]");
  if (!t) return;
  switch (t.dataset.fx) {
    case "wrapped":
      return openWrapped(Number(t.dataset.days ?? 30));
    case "replay":
      return void toggleReplay();
    case "tour":
      return void startTour();
  }
});

// Light watchers instead of hooks into the map code: the naming card follows the map's room
// names, and the tour waits until the map is up before it shows itself, once.
let ticks = 0;
setInterval(() => {
  if (document.hidden) return;
  syncNamesHint();
  if (++ticks >= 3) maybeAutoTour(); // give the page a couple of seconds to settle first
}, 1000);
