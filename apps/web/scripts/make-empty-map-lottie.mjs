#!/usr/bin/env node

/**
 * Draws src/assets/empty-map.json: a folded map on which a pin looks for a
 * region with data. Shapes with gradient fills only, in the colours of
 * living-surface.css. After a change: node scripts/make-empty-map-lottie.mjs
 */

import { writeFileSync } from "node:fs";

const [WIDTH, HEIGHT, RATE, END] = [260, 200, 30, 132];
const rgb = (hex) => [1, 3, 5].map((at) => +(parseInt(hex.slice(at, at + 2), 16) / 255).toFixed(3));

/** Stops as [offset, colour, opacity]; type 1 is linear, 2 radial. */
const gradient = (type, from, to, stops) => ({
  ty: "gf", o: { a: 0, k: 100 }, r: 1, t: type, s: { a: 0, k: from }, e: { a: 0, k: to },
  g: { p: stops.length, k: { a: 0, k: [...stops.flatMap(([at, color]) => [at, ...rgb(color)]), ...(stops.some((stop) => stop[2] !== undefined) ? stops.flatMap(([at, , alpha = 1]) => [at, alpha]) : [])] } }
});
/** Corners as [x, y] or [x, y, inX, inY, outX, outY], the handles relative to the corner. */
const path = (...points) => ({
  ty: "sh", ks: { a: 0, k: { c: true, v: points.map(([x, y]) => [x, y]), i: points.map((point) => [point[2] ?? 0, point[3] ?? 0]), o: points.map((point) => [point[4] ?? 0, point[5] ?? 0]) } }
});
const ellipse = (x, y, width, height) => ({ ty: "el", d: 1, p: { a: 0, k: [x, y] }, s: { a: 0, k: [width, height] } });
/** `at` and `flat` turn a round, soft spot into one that lies on the ground. */
const group = (shape, fill, at = [0, 0], flat = 100) => ({ ty: "gr", it: [shape, fill, { ty: "tr", p: { a: 0, k: at }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, flat] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }] });

/** Keyframes as [frame, value, extra]; every step starts and ends gently. */
const keys = (...frames) => ({ a: 1, k: frames.map(([t, s, extra = {}]) => ({ t, s, i: { x: [0.4], y: [1] }, o: { x: [0.4], y: [0] }, ...extra })) });
const still = (k) => ({ a: 0, k });
let index = 0;
const layer = (name, shapes, { p = still([0, 0, 0]), a = still([0, 0, 0]), s = still([100, 100, 100]), r = still(0), o = still(100) } = {}) =>
  ({ ddd: 0, ind: (index += 1), ty: 4, nm: name, sr: 1, ks: { o, r, p, a, s }, ao: 0, shapes, ip: 0, op: END, st: 0, bm: 0 });

// Where the pin stands, one place on each panel, and when it jumps.
const [A, B, C] = [[72, 122], [130, 116], [190, 122]];
const HOPS = [[16, 34, A, B], [54, 72, B, C]];
const arc = ([from, to, [x1, y1], [x2, y2]]) => [[from, [x1, y1, 0], { to: [(x2 - x1) / 3, -46, 0], ti: [(x1 - x2) / 3, -46, 0] }], [to, [x2, y2, 0]]];
/** Down before the jump, long in the air, flat on landing. */
const stretch = ([from, to]) => [[from - 6, [100, 100, 100]], [from, [108, 90, 100]], [from + 7, [95, 106, 100]], [to, [109, 89, 100]], [to + 7, [98, 103, 100]], [to + 13, [100, 100, 100]]];

const pin = layer("pin", [
  group(ellipse(-7, -46, 11, 6), gradient(1, [-12, -50], [0, -42], [[0, "#ffffff", 0.95], [1, "#ffffff", 0.35]])),
  group(ellipse(0, -36, 19, 19), gradient(1, [-8, -45], [8, -27], [[0, "#fffbd0"], [0.5, "#ffd95a"], [1, "#e79a1c"]])),
  group(ellipse(0, -35, 24, 24), gradient(1, [-10, -46], [10, -24], [[0, "#04503f"], [1, "#0f9a72"]])),
  group(path([0, 0, -4, -11, 4, -11], [23, -36, 0, 13, 0, -13], [0, -59, 13, 0, -13, 0], [-23, -36, 0, -13, 0, 13]), gradient(1, [-18, -58], [16, -8], [[0, "#c9ffe6"], [0.32, "#3fd39b"], [0.68, "#0f9a72"], [1, "#04503f"]]))
], {
  p: keys(...arc(HOPS[0]), ...arc(HOPS[1])),
  s: keys(...stretch(HOPS[0]), ...stretch(HOPS[1])),
  // Then it looks to both sides, and stays.
  r: keys([88, [0]], [96, [-13]], [108, [11]], [118, [-4]], [126, [0]])
});
const shade = layer("pin shadow", [group(ellipse(0, 0, 42, 42), gradient(2, [0, 0], [21, 0], [[0, "#0a4650", 0.6], [1, "#0a4650", 0]]), [0, 0], 34)], {
  p: keys(...HOPS.flatMap(([from, to, start, end]) => [[from, [...start, 0]], [to, [...end, 0]]])),
  s: keys(...HOPS.flatMap(([from, to]) => [[from, [100, 100, 100]], [(from + to) / 2, [55, 55, 100]], [to, [112, 112, 100]], [to + 8, [100, 100, 100]]]))
});
const ripple = ([, to, , end], at) => layer(`ripple ${at + 1}`, [group(ellipse(0, 0, 60, 60), gradient(2, [0, 0], [30, 0], [[0, "#ffffff", 0], [0.62, "#ffffff", 0], [0.82, "#ffffff", 0.9], [1, "#ffffff", 0]]), [0, 0], 36)], {
  p: still([...end, 0]), s: keys([to - 1, [30, 30, 100]], [to + 20, [125, 125, 100]]), o: keys([to - 2, [0]], [to, [100]], [to + 20, [0]])
});

// Pale islands: places on the map without a figure.
const land = (...points) => group(path(...points), gradient(1, [40, 80], [220, 170], [[0, "#ffffff", 0.85], [1, "#ffffff", 0.45]]));
const islands = layer("islands", [
  land([44, 112, -3, 6, 5, -9], [66, 101, -9, -2, 10, 2], [84, 110, -2, -6, 2, 7], [72, 126, 8, -3, -9, 4], [50, 128, 6, 5, -6, -5]),
  land([108, 104, -4, 5, 4, -6], [126, 101, -7, -4, 8, 4], [150, 112, -5, -7, 5, 7], [140, 126, 7, 2, -8, -2], [116, 120, 7, 6, -7, -6]),
  land([178, 116, -3, 6, 4, -8], [198, 102, -8, 0, 9, 0], [217, 104, -5, -4, 5, 5], [208, 122, 6, -7, -6, 7], [186, 130, 6, 3, -6, -3])
]);
const panel = (corners, from, to, stops) => group(path(...corners), gradient(1, from, to, stops));
const map = layer("map", [
  // The light upper edge of each fold, then the panels, then their thickness.
  panel([[26, 92], [95, 72], [95, 75], [26, 95]], [26, 0], [95, 0], [[0, "#ffffff", 0.95], [1, "#ffffff", 0.5]]),
  panel([[95, 72], [165, 92], [165, 95], [95, 75]], [95, 0], [165, 0], [[0, "#ffffff", 0.5], [1, "#ffffff", 0.8]]),
  panel([[165, 92], [234, 72], [234, 75], [165, 95]], [165, 0], [234, 0], [[0, "#ffffff", 0.95], [1, "#ffffff", 0.5]]),
  panel([[26, 92], [95, 72], [95, 142], [26, 162]], [30, 90], [95, 150], [[0, "#ecfaa8"], [1, "#8fe08a"]]),
  panel([[95, 72], [165, 92], [165, 162], [95, 142]], [95, 80], [165, 160], [[0, "#2fb98a"], [0.35, "#4fd6a0"], [1, "#5fd3b8"]]),
  panel([[165, 92], [234, 72], [234, 142], [165, 162]], [168, 95], [234, 150], [[0, "#8ddcf5"], [1, "#4aaee0"]]),
  panel([[26, 162], [95, 142], [165, 162], [234, 142], [234, 149], [165, 169], [95, 149], [26, 169]], [26, 0], [234, 0], [[0, "#5da94e"], [0.33, "#4c9c5c"], [0.34, "#1a8a68"], [0.66, "#23967b"], [0.67, "#3a90ba"], [1, "#266f9e"]])
]);
const floor = layer("shadow", [group(ellipse(0, 0, 244, 244), gradient(2, [0, 0], [122, 0], [[0, "#0a4650", 0.5], [0.55, "#0a4650", 0.2], [1, "#0a4650", 0]]), [130, 166], 17)]);

const animation = { v: "5.7.0", fr: RATE, ip: 0, op: END, w: WIDTH, h: HEIGHT, nm: "Peta tanpa data", ddd: 0, assets: [], layers: [pin, shade, ...HOPS.map(ripple), islands, map, floor] };
const text = JSON.stringify(animation);
if (text.length > 15_000) throw new Error(`${text.length} bytes; the limit is 15 kB`);
writeFileSync(new URL("../src/assets/empty-map.json", import.meta.url), `${text}\n`);
console.log(`src/assets/empty-map.json: ${text.length} bytes`);
