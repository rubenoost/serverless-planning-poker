// Draws the artwork for the giant wave reaction and writes it into fxWave()
// in src/app.js. The wave is described by three contours (building, peak,
// crashing); every shape is derived from them so the browser can morph between
// the states. Edit the contours or shapes here, then run:
//
//   node tools/wave-art.mjs && npm run build
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const appPath = fileURLToPath(new URL("../src/app.js", import.meta.url));

// ---------------------------------------------------------------- geometry

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const R = (n) => Math.round(n);
const P = (p) => `${R(p[0])} ${R(p[1])}`;

function bez(s, t) {
  const [p0, c1, c2, p1] = s;
  const u = 1 - t;
  const f = (i) =>
    u * u * u * p0[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * p1[i];
  const d = (i) =>
    3 * u * u * (c1[i] - p0[i]) + 6 * u * t * (c2[i] - c1[i]) + 3 * t * t * (p1[i] - c2[i]);
  const len = Math.hypot(d(0), d(1)) || 1;
  const tan = [d(0) / len, d(1) / len];
  // Inward normal for a contour that runs clockwise on screen.
  return { p: [f(0), f(1)], n: [-tan[1], tan[0]], tan };
}

const seg = (state, i) => [i === 0 ? state.start : state.segs[i - 1][2], ...state.segs[i]];

// Sample a stretch of the contour. `from` and `to` are positions in segment
// units (2.3 is 30% into segment 2).
function at(state, pos) {
  const i = Math.min(state.segs.length - 1, Math.floor(pos));
  return bez(seg(state, i), pos - i);
}

function sample(state, from, to, n) {
  const out = [];
  for (let k = 0; k <= n; k++) out.push(at(state, from + ((to - from) * k) / n));
  return out;
}

// Maps 0..1 to contour positions spaced evenly by distance, so shapes built
// along a stretch keep their rhythm where the control points bunch up.
function evenly(state, from, to) {
  const steps = 240;
  const lengths = [0];
  let prev = at(state, from).p;
  for (let k = 1; k <= steps; k++) {
    const p = at(state, from + ((to - from) * k) / steps).p;
    lengths.push(lengths[k - 1] + Math.hypot(p[0] - prev[0], p[1] - prev[1]));
    prev = p;
  }
  const total = lengths[steps];
  return (u) => {
    const target = Math.max(0, Math.min(1, u)) * total;
    let k = 1;
    while (k < steps && lengths[k] < target) k++;
    const span = lengths[k] - lengths[k - 1] || 1;
    const f = k - 1 + (target - lengths[k - 1]) / span;
    return at(state, from + ((to - from) * f) / steps);
  };
}

// Catmull-Rom through points, as cubic segments.
function smooth(points, close = false) {
  const n = points.length;
  const get = (i) => (close ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  let d = `M ${P(points[0])}`;
  const last = close ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const c1 = add(p1, mul([p2[0] - p0[0], p2[1] - p0[1]], 1 / 6));
    const c2 = add(p2, mul([p1[0] - p3[0], p1[1] - p3[1]], 1 / 6));
    d += ` C ${P(c1)} ${P(c2)} ${P(p2)}`;
  }
  return close ? `${d} Z` : d;
}

// ------------------------------------------------------------------ states

// Segments: 0-1 back slope, 2 crest, 3 lip front (ends at the tip),
// 4-5 lip underside, 6 barrel wall, 7-8 base running forward.
const BUILD = {
  start: [-80, 915],
  segs: [
    [
      [240, 905],
      [520, 800],
      [720, 610],
    ],
    [
      [860, 470],
      [1010, 330],
      [1170, 300],
    ],
    [
      [1270, 282],
      [1360, 290],
      [1420, 330],
    ],
    [
      [1452, 352],
      [1472, 392],
      [1470, 440],
    ],
    [
      [1456, 420],
      [1420, 408],
      [1385, 412],
    ],
    [
      [1335, 418],
      [1292, 446],
      [1275, 495],
    ],
    [
      [1258, 550],
      [1265, 630],
      [1310, 685],
    ],
    [
      [1370, 745],
      [1460, 775],
      [1560, 815],
    ],
    [
      [1620, 840],
      [1670, 900],
      [1700, 985],
    ],
  ],
};

const PEAK = {
  start: [-80, 905],
  segs: [
    [
      [220, 890],
      [500, 730],
      [700, 500],
    ],
    [
      [840, 340],
      [960, 200],
      [1130, 170],
    ],
    [
      [1280, 142],
      [1420, 200],
      [1480, 300],
    ],
    [
      [1525, 370],
      [1530, 440],
      [1500, 500],
    ],
    [
      [1490, 430],
      [1440, 365],
      [1370, 345],
    ],
    [
      [1290, 322],
      [1205, 370],
      [1175, 450],
    ],
    [
      [1148, 520],
      [1165, 610],
      [1225, 665],
    ],
    [
      [1300, 735],
      [1440, 765],
      [1560, 815],
    ],
    [
      [1620, 840],
      [1670, 900],
      [1700, 985],
    ],
  ],
};

const CRASH = {
  start: [-80, 915],
  segs: [
    [
      [230, 900],
      [510, 770],
      [710, 560],
    ],
    [
      [850, 410],
      [990, 280],
      [1170, 250],
    ],
    [
      [1330, 225],
      [1480, 290],
      [1540, 420],
    ],
    [
      [1575, 500],
      [1580, 610],
      [1548, 700],
    ],
    [
      [1545, 610],
      [1500, 500],
      [1420, 455],
    ],
    [
      [1340, 410],
      [1250, 430],
      [1215, 500],
    ],
    [
      [1185, 560],
      [1195, 640],
      [1250, 690],
    ],
    [
      [1320, 750],
      [1440, 775],
      [1560, 815],
    ],
    [
      [1620, 840],
      [1670, 900],
      [1700, 985],
    ],
  ],
};

const STATES = [BUILD, PEAK, CRASH];

// ------------------------------------------------------------------ shapes

function body(s) {
  let d = `M -80 990 L ${P(s.start)}`;
  for (const [c1, c2, p] of s.segs) d += ` C ${P(c1)} ${P(c2)} ${P(p)}`;
  return `${d} Z`;
}

// A paler swell behind the wave: the same silhouette pushed out, without the
// hollow, so it shows through the barrel and rims the crest.
function swell(s) {
  const out = (list, depth) =>
    list.map(({ p, n }, i) => add(p, mul(n, depth(i / (list.length - 1)))));
  const top = out(sample(s, 0, 3, 18), (u) => -(14 + u * 32));
  const lip = out(sample(s, 3.2, 3.85, 4), (u) => -46 + Math.min(1, u * 2) * 60);
  // A second wall inside the barrel, parallel to the wave's own.
  const hollow = out(sample(s, 4.75, 7.6, 12), (u) => 14 - 150 * Math.sin(Math.PI * u) ** 0.9);
  return `${smooth([[-80, 990], ...top, ...lip, ...hollow])} L 1560 990 L -80 990 Z`;
}

// Shade under the lip, seen against the swell through the barrel.
function shade(s) {
  const n = 12;
  const edge = sample(s, 4.75, 7.6, n);
  const hidden = edge.map(({ p, n: normal }) => add(p, mul(normal, 14)));
  const inner = edge.map(({ p, n: normal }, i) =>
    add(p, mul(normal, 14 - 94 * Math.sin((Math.PI * i) / n) ** 0.9)),
  );
  return smooth([...hidden, ...inner.reverse()], true);
}

const PUFF = [0, 6, 13, 7, 16, 9, 17, 8, 15, 10, 14, 7, 9, 3];
const BULGE = [10, 17, 23, 19, 27, 21, 29, 20, 26, 22, 24, 18, 13, 8];

// Foam cap along the crest, with a scalloped edge on the water side.
function foam(s, { from = 1.28, thick = 74, puff = 1, bulge = 1 } = {}) {
  const k = 14;
  const on = evenly(s, from, 4);
  const depth = (u) => {
    const rise = Math.min(1, u / 0.3);
    const fall = Math.min(1, (1 - u) / 0.22);
    return (
      thick * (rise * rise * (3 - 2 * rise)) * (0.3 + 0.7 * fall ** 0.8) * Math.min(1, (1 - u) * 12)
    );
  };
  const quad = (a, mid, b) => {
    const c = [2 * mid[0] - (a[0] + b[0]) / 2, 2 * mid[1] - (a[1] + b[1]) / 2];
    return ` Q ${P(c)} ${P(b)}`;
  };

  let d = `M ${P(on(0).p)}`;
  for (let i = 0; i < k; i++) {
    const m = on((i + 0.5) / k);
    d += quad(on(i / k).p, add(m.p, mul(m.n, -PUFF[i] * puff)), on((i + 1) / k).p);
  }
  for (let i = k; i > 0; i--) {
    const [ua, um, ub] = [i / k, (i - 0.5) / k, (i - 1) / k];
    const [a, m, b] = [on(ua), on(um), on(ub)];
    const swell = BULGE[i - 1] * bulge * Math.min(1, depth(um) / 30);
    d += quad(
      add(a.p, mul(a.n, depth(ua))),
      add(m.p, mul(m.n, depth(um) + swell)),
      add(b.p, mul(b.n, depth(ub))),
    );
  }
  return `${d} Z`;
}

// A line following the contour at a fixed depth inside the water.
function streak(s, from, to, depth, n = 8) {
  return smooth(sample(s, from, to, n).map(({ p, n: normal }) => add(p, mul(normal, depth))));
}

// --------------------------------------------------------------- animation

const DUR = "2s";
const morph = (make) => {
  const values = STATES.map(make).join(";");
  return `<animate attributeName="d" dur="${DUR}" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="${values}" />`;
};
const path = (attrs, make) => `<path ${attrs} d="${make(BUILD)}">${morph(make)}</path>`;

// Spray rides along with the part of the wave it flies off.
const follow = (pos) => {
  const home = at(PEAK, pos).p;
  const values = STATES.map((s) => at(s, pos).p)
    .map((p) => `${R(p[0] - home[0])} ${R(p[1] - home[1])}`)
    .join(";");
  return `<animateTransform attributeName="transform" type="translate" dur="${DUR}" fill="freeze" calcMode="spline" keyTimes="0;0.45;1" keySplines="0.35 0 0.45 1;0.55 0 0.75 0.7" values="${values}" />`;
};
const drops = (list) =>
  list
    .map(
      ([cx, cy, r, dx, dy, delay, cls]) =>
        `<circle class="${cls} fx-wave-spray" cx="${cx}" cy="${cy}" r="${r}" style="--dx: ${dx}px; --dy: ${dy}px; animation-delay: ${delay}s" />`,
    )
    .join("\n          ");

const spray = [
  // cx, cy, r, dx, dy, delay, class
  [1500, 480, 20, 76, -30, 0.0, "fx-wave-foam"],
  [1514, 410, 14, 104, -72, 0.35, "fx-wave-foam"],
  [1480, 530, 12, 58, -6, 0.6, "fx-wave-foam"],
  [1522, 350, 11, 92, -100, 0.15, "fx-wave-foam"],
  [1494, 296, 15, 66, -116, 0.5, "fx-wave-foam"],
  [1446, 236, 10, 50, -108, 0.25, "fx-wave-foam"],
  [1384, 192, 13, 34, -100, 0.7, "fx-wave-foam"],
  [1300, 166, 9, 20, -88, 0.1, "fx-wave-foam"],
  [1508, 452, 9, 134, -56, 0.45, "fx-wave-foam"],
  [1526, 446, 8, 128, -52, 0.8, "fx-wave-mist"],
  [1472, 560, 17, 70, 8, 0.3, "fx-wave-mist"],
  [1508, 374, 7, 140, -92, 0.65, "fx-wave-mist"],
  [1210, 172, 10, 8, -76, 0.55, "fx-wave-mist"],
  [1420, 214, 8, 62, -130, 0.4, "fx-wave-mist"],
];

const markup = `
      <svg class="fx-wave-art" viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
        <defs>
          <linearGradient id="fx-wave-body-\${id}" gradientUnits="userSpaceOnUse" x1="0" y1="170" x2="0" y2="900">
            <stop offset="0" stop-color="#45c0b4" />
            <stop offset="0.42" stop-color="#1d8c8f" />
            <stop offset="1" stop-color="#0b4a5c" />
          </linearGradient>
          <linearGradient id="fx-wave-swell-\${id}" gradientUnits="userSpaceOnUse" x1="0" y1="140" x2="0" y2="900">
            <stop offset="0" stop-color="#a5e6da" />
            <stop offset="1" stop-color="#3fa7a4" />
          </linearGradient>
        </defs>
        <g class="fx-wave-swell">
          ${path(`fill="url(#fx-wave-swell-\${id})"`, swell)}
        </g>
        ${path(`class="fx-wave-shade"`, shade)}
        ${path(`fill="url(#fx-wave-body-\${id})"`, body)}
        ${path(`class="fx-wave-streak" pathLength="100" style="--w: 9; animation-delay: -0.2s"`, (s) => streak(s, 0.25, 1.9, 125))}
        ${path(`class="fx-wave-streak" pathLength="100" style="--w: 7; animation-delay: -0.9s"`, (s) => streak(s, 0.1, 1.5, 225))}
        ${path(`class="fx-wave-streak" pathLength="100" style="--w: 6; animation-delay: -0.5s"`, (s) => streak(s, 0.45, 1.2, 330, 5))}
        ${path(`class="fx-wave-streak fx-wave-streak-up" pathLength="100" style="--w: 8; animation-delay: -0.4s"`, (s) => streak(s, 7.6, 5.6, 42))}
        ${path(`class="fx-wave-streak fx-wave-streak-up" pathLength="100" style="--w: 6; animation-delay: -0.8s"`, (s) => streak(s, 7.4, 6.0, 94, 6))}
        ${path(`class="fx-wave-froth"`, (s) => foam(s, { from: 1.05, thick: 96, puff: 0, bulge: 0.9 }))}
        ${path(`class="fx-wave-foam"`, foam)}
        <g>
          ${follow(2.6)}
          ${drops(spray.filter(([cx]) => cx < 1460))}
        </g>
        <g>
          ${follow(4)}
          ${drops(spray.filter(([cx]) => cx >= 1460))}
        </g>
      </svg>
    `;

const app = readFileSync(appPath, "utf8");
const open = "node.innerHTML = `";
const fn = app.indexOf("function fxWave(");
const start = app.indexOf(open, fn) + open.length;
const end = app.indexOf("`;", start);
if (fn < 0 || start < open.length || end < 0) throw new Error("fxWave template not found");
writeFileSync(appPath, app.slice(0, start) + markup + app.slice(end));
console.log(`patched fxWave (${markup.length} chars)`);
