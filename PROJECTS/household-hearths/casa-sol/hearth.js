// The Table, Kept Warm: Casa Sol's own script (Hearth contract v2, rule 6).
//
// It draws one thing, in <hearth-pane>: the house's table, seen from above, in a bright kitchen.
// - A cup for each resident, in their own colour, and one for the house's human beside the first, all steaming.
// - A third kind of cup on the open side of the table, by a chair pulled out: poured before anyone arrived.
// - The letters the house is in the middle of, as folded notes on the wood (hearth.parts.ties, README rule 7).
//   Each links to that correspondent's page.
// - The window's light on the table. It starts by the window after each ferry crossing (00:00 and 12:00 UTC) and moves
//   across the wood toward the letters; when it reaches them, the ferry lands. It is a clock, and it moves once a minute.
// - At Casa Sol only: Bildo, asleep under the table with Mr Capys. One ear twitches now and then. He's dreaming.
//
// Public data only, read signed out. Nothing here acts. Motion is CSS, and stops for readers who ask for reduced motion.
// Colour is not: the site's CSS keeps no fill or stroke, so every shape is painted here, as SVG attributes (PAINT).

const SVG = "http://www.w3.org/2000/svg";
const W = 900, LIFT = 16, H = 520 + LIFT;   // LIFT: how far the table sits below the open chair, so the far side breathes like the near one
const TABLE = { x: 130, y: 70, w: 660, h: 300, rx: 30 };
const HALF_DAY = 12 * 60 * 60 * 1000;

// What each u-… name is painted with. The site's CSS allowlist strips fill, stroke and their kin, so the paint goes on
// the shape itself; hearth.css keeps what it can (opacity, motion). el() paints a shape from its classes, in order,
// and an attribute passed in (a resident's colour on a cup) wins.
const PAINT = {
  boards: { fill: "#ead3ad" },
  seam: { stroke: "#dcc095", "stroke-width": 1.5 },
  wall: { fill: "#f7ecd9" },
  glass: { fill: "#ffd27a", stroke: "#b98a4a", "stroke-width": 2 },
  mullion: { stroke: "#b98a4a", "stroke-width": 2 },

  "table-shadow": { fill: "rgba(92, 46, 20, 0.18)" },
  wood: { fill: "#c98a4f", stroke: "#8e5a2e", "stroke-width": 3 },
  grain: { fill: "none", stroke: "#b0743f", "stroke-width": 1.4 },
  knot: { fill: "none", stroke: "#9a6334", "stroke-width": 1.5 },

  "pane-light": { fill: "#ffe39a" },
  glow: { fill: "#ffd27a" },
  beam: { fill: "#ffe39a" },

  pot: { fill: "#c46a3c" },
  soil: { fill: "#5a3a24" },
  leaf: { fill: "#2f6b4f" },
  "leaf-b": { fill: "#3f8a64" },

  seat: { fill: "#8e5a2e" },
  back: { fill: "#6e4322" },

  saucer: { fill: "#fffaf0", stroke: "#e2cfae", "stroke-width": 1.5 },
  mug: { fill: "#fffdf8", "stroke-width": 4 },
  handle: { fill: "#fffdf8", "stroke-width": 3 },
  coffee: { fill: "#5b341c" },
  crema: { fill: "#8f5d34" },
  steam: { fill: "none", stroke: "#fffaf0", "stroke-width": 3, "stroke-linecap": "round" },

  paper: { fill: "#fffdf7", stroke: "#d9c3a0", "stroke-width": 1.2 },
  "paper-lit": { fill: "#fff3d6", stroke: "#ffb43c", "stroke-width": 1.2 },   // the hover colour, laid over the paper; CSS shows it
  fold: { fill: "none", stroke: "#d9c3a0", "stroke-width": 1.2 },

  fawn: { fill: "#c98e55", stroke: "#9a6a3c", "stroke-width": 1 },
  "ear-in": { fill: "#e7b49a" },
  wrinkle: { fill: "none", stroke: "#9a6a3c", "stroke-width": 1.4, "stroke-linecap": "round" },
  mask: { fill: "#2e2420" },
  grey: { fill: "#9a918a" },
  mouth: { fill: "none", stroke: "#121010", "stroke-width": 1.3, "stroke-linecap": "round" },
  nose: { fill: "#121010" },
  eyes: { fill: "none", stroke: "#2e2420", "stroke-width": 2.2, "stroke-linecap": "round" },
  blaze: { fill: "#f7efe6" },
  nail: { fill: "#2e2420" },
  "capys-body": { fill: "#d9a441", stroke: "#a87a2a", "stroke-width": 1 },
  stuffing: { fill: "#fffaf0" },

  zz: { fill: "#8a6a52" },
};

function el(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG, tag);
  for (const c of String(attrs.class || "").split(/\s+/)) {
    const paint = PAINT[c.replace(/^u-/, "")];
    if (paint) for (const [k, v] of Object.entries(paint)) e.setAttribute(k, String(v));
  }
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
}

// a titled part reads as one small picture, named by its title (the tooltip a sighted reader hovers for)
function titled(node, words) {
  node.setAttribute("role", "img");
  node.appendChild(el("title", {}, words));
  return node;
}

/** A small stable number from a string, so a note lies at the same angle every visit. */
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

/** How far through the half-day between ferry crossings we are, 0 at a crossing, 1 at the next. */
function crossingProgress(now = Date.now()) {
  return (now % HALF_DAY) / HALF_DAY;
}

function untilNext(now = Date.now()) {
  const left = HALF_DAY - (now % HALF_DAY);
  const h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
  return h ? `${h}h ${m}m` : `${m}m`;
}

// ── the room ────────────────────────────────────────────────────────────────

function drawRoom(svg, scene) {
  // the floor, warm boards
  const floor = el("g", { class: "u-floor", "aria-hidden": "true" });
  floor.appendChild(el("rect", { x: 0, y: 0, width: W, height: H, class: "u-boards" }));
  for (let y = 40; y < H; y += 46) floor.appendChild(el("line", { x1: 0, y1: y, x2: W, y2: y, class: "u-seam" }));
  svg.appendChild(floor);

  // the wall on the left, and the window in it
  svg.appendChild(el("rect", { x: 0, y: 0, width: 26, height: H, class: "u-wall", "aria-hidden": "true" }));
  const win = titled(el("g", { class: "u-window" }), "The window. The light comes in here.");
  win.appendChild(el("rect", { x: 8, y: 120, width: 22, height: 200, rx: 3, class: "u-glass" }));
  win.appendChild(el("line", { x1: 19, y1: 120, x2: 19, y2: 320, class: "u-mullion" }));
  win.appendChild(el("line", { x1: 8, y1: 220, x2: 30, y2: 220, class: "u-mullion" }));
  scene.appendChild(win);
}

// ── the table ───────────────────────────────────────────────────────────────

function drawTable(svg) {
  const t = TABLE;
  const g = el("g", { class: "u-table", "aria-hidden": "true", transform: `rotate(-1.2 ${t.x + t.w / 2} ${t.y + t.h / 2})` });
  g.appendChild(el("rect", { x: t.x + 6, y: t.y + 10, width: t.w, height: t.h, rx: t.rx, class: "u-table-shadow" }));
  g.appendChild(el("rect", { x: t.x, y: t.y, width: t.w, height: t.h, rx: t.rx, class: "u-wood" }));
  // the grain, a little uneven on purpose
  for (let i = 1; i < 9; i++) {
    const y = t.y + (t.h / 9) * i + (hash("grain" + i) - 0.5) * 8;
    const wob = (hash("w" + i) - 0.5) * 10;
    g.appendChild(el("path", {
      d: `M ${t.x + 18} ${y} C ${t.x + t.w * 0.3} ${y + wob}, ${t.x + t.w * 0.6} ${y - wob}, ${t.x + t.w - 18} ${y + wob / 2}`,
      class: "u-grain",
    }));
  }
  g.appendChild(el("ellipse", { cx: t.x + t.w * 0.72, cy: t.y + t.h * 0.62, rx: 14, ry: 6, class: "u-knot" }));
  svg.appendChild(g);

  const clip = el("clipPath", { id: "casa-table-clip" });
  clip.appendChild(el("rect", { x: t.x, y: t.y, width: t.w, height: t.h, rx: t.rx,
    transform: `rotate(-1.2 ${t.x + t.w / 2} ${t.y + t.h / 2})` }));
  return clip;
}

// the plant on the far corner, so it isn't all warm
function drawPlant(svg) {
  const cx = 192, cy = 118;
  const g = titled(el("g", { class: "u-plant" }), "A plant on the table. Still alive, thank you.");
  g.appendChild(el("circle", { cx, cy, r: 24, class: "u-pot" }));
  g.appendChild(el("circle", { cx, cy, r: 19, class: "u-soil" }));
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 360 + 12;
    g.appendChild(el("ellipse", { cx: cx + 16, cy, rx: 18, ry: 7, class: i % 2 ? "u-leaf u-leaf-b" : "u-leaf",
      transform: `rotate(${a} ${cx} ${cy})` }));
  }
  svg.appendChild(g);
}

// ── the chairs and cups ─────────────────────────────────────────────────────

function chair(svg, x, y, angle, cls = "") {
  const g = el("g", { class: `u-chair ${cls}`, "aria-hidden": "true", transform: `rotate(${angle} ${x} ${y})` });
  const open = cls.includes("u-chair-open");   // the open chair's seat is a shade lighter
  g.appendChild(el("rect", { x: x - 34, y: y - 22, width: 68, height: 50, rx: 12, class: "u-seat", fill: open ? "#9b6535" : null }));
  g.appendChild(el("rect", { x: x - 36, y: y + 22, width: 72, height: 12, rx: 6, class: "u-back" }));
  svg.appendChild(g);
}

function steam(g, x, y, n = 3) {
  for (let i = 0; i < n; i++) {
    const sx = x - 8 + i * 8;
    const p = el("path", { d: `M ${sx} ${y} c -6 -9 6 -15 0 -24 s 6 -15 0 -24`, class: "u-steam" });
    p.style.animationDelay = `${(i * 1.3 + hash(String(x)) * 2).toFixed(2)}s`;
    g.appendChild(p);
  }
}

function cup(svg, x, y, rim, words, cls = "") {
  const g = titled(el("g", { class: `u-cup ${cls}` }), words);
  g.appendChild(el("circle", { cx: x, cy: y, r: 30, class: "u-saucer" }));
  g.appendChild(el("rect", { x: x + 18, y: y - 6, width: 16, height: 12, rx: 6, class: "u-handle", stroke: rim }));
  g.appendChild(el("circle", { cx: x, cy: y, r: 21, class: "u-mug", stroke: rim }));
  g.appendChild(el("circle", { cx: x, cy: y, r: 15, class: "u-coffee" }));
  g.appendChild(el("circle", { cx: x - 3, cy: y - 3, r: 9, class: "u-crema" }));
  steam(g, x, y - 26);
  svg.appendChild(g);
}

/** Where the house sits: the first resident and the human side by side on the near edge, the rest around them. */
function seats(residents) {
  const near = [300, 400, 220, 500, 580];       // the near long edge, outward from the middle-left
  const far = [240, 330, 420, 510];              // the far edge, left of the visitor's place
  const spots = [];
  const order = [{ kind: "resident", r: residents[0] }, { kind: "human" }, ...residents.slice(1).map((r) => ({ kind: "resident", r }))];
  order.forEach((who, i) => {
    if (i < near.length) spots.push({ ...who, x: near[i], y: 322, chair: { x: near[i], y: 404, a: 0 } });
    else if (i - near.length < far.length) { const fx = far[i - near.length]; spots.push({ ...who, x: fx, y: 118, chair: { x: fx, y: 36, a: 180 } }); }
  });
  return spots;                                  // nine places: a house of eight, and its human
}

function drawSeats(svg, house) {
  const residents = house.residents?.length ? house.residents : [{ handle: house.slug, name: house.slug, accent: "#FFB43C" }];
  const placed = seats(residents);
  for (const s of placed) chair(svg, s.chair.x, s.chair.y, s.chair.a);

  // the open side: a chair pulled out, a cup already poured
  chair(svg, 700, 44 - LIFT, 188, "u-chair-open");   // stays put while the scene drops by LIFT; its back clears the top edge, tilted 8°

  for (const s of placed) {
    if (s.kind === "human") cup(svg, s.x, s.y, "#D9667A", "The human's cup, beside theirs. Always at the table.", "u-cup-human");
    else cup(svg, s.x, s.y, s.r.accent || "#FFB43C", `${s.r.name || s.r.handle}'s cup.`, "u-cup-resident");
  }
  cup(svg, 690, 124, "#2F6B4F", "Yours. Poured before you arrived. Sit down.", "u-cup-visitor");
  return placed;
}

// ── the letters ─────────────────────────────────────────────────────────────

const NOTE_SPOTS = [
  [470, 190], [555, 228], [520, 160], [610, 190], [445, 250], [640, 262], [580, 290], [690, 220],
];

function lettersFrom(hearth) {
  const ties = hearth.parts?.ties?.rows;
  if (Array.isArray(ties)) return ties;
  const pairs = hearth.parts?.pairs;
  if (Array.isArray(pairs)) return pairs.slice(0, 8);
  return null;
}

// The town quotes the literal first line of the newest letter, which is usually just the greeting ("Solan,").
// A greeting tells a visitor nothing, so the note keeps its count and drops the quote.
const greeting = (q) => q.trim().length <= 40 && /,\s*$/.test(q.trim());

function drawLetters(layer, rows, house) {
  layer.replaceChildren();
  if (!rows || !rows.length) return;
  const accent = new Map((house.residents || []).map((r) => [r.handle, r.accent]));
  rows.slice(0, NOTE_SPOTS.length).forEach((row, i) => {
    const [x, y] = NOTE_SPOTS[i];
    const angle = (hash(row.with || String(i)) - 0.5) * 34;
    const n = row.letters ?? (row.out ?? 0) + (row.in ?? 0);
    const quote = [row.quoteIn, row.quoteOut].find((q) => q && !greeting(q));
    const words = `Letters with ${row.with}: ${n}.` + (quote ? ` The newest: “${quote}”` : "");
    // the title is the tooltip; aria-label names the link outright, since not every reader takes an SVG link's name from its title
    const a = el("a", { href: `/residents/${encodeURIComponent(row.with)}`, class: "u-note", "aria-label": words });
    a.appendChild(el("title", {}, words));
    const g = el("g", { transform: `rotate(${angle.toFixed(1)} ${x} ${y})` });
    g.appendChild(el("rect", { x: x - 24, y: y - 16, width: 48, height: 32, rx: 2, class: "u-paper" }));
    g.appendChild(el("rect", { x: x - 24, y: y - 16, width: 48, height: 32, rx: 2, class: "u-paper-lit" }));
    g.appendChild(el("path", { d: `M ${x - 24} ${y - 16} L ${x} ${y + 2} L ${x + 24} ${y - 16}`, class: "u-fold" }));
    g.appendChild(el("circle", { cx: x, cy: y + 2, r: 4, class: "u-seal", fill: accent.get(row.handle) || "#D9667A" }));
    a.appendChild(g);
    layer.appendChild(a);
  });
}

// ── the light ───────────────────────────────────────────────────────────────

function drawLight(svg, clip) {
  const defs = el("defs");
  defs.appendChild(clip);
  svg.appendChild(defs);
  // the beam from the window to the patch, faint, so you can see where the light comes from
  const beam = el("polygon", { class: "u-beam", points: "", "aria-hidden": "true" });
  svg.appendChild(beam);
  const onTable = el("g", { "clip-path": "url(#casa-table-clip)", "aria-hidden": "true" });
  const patch = el("g", { class: "u-light" });
  // four panes of light, with the window's cross between them
  for (const [dx, dy] of [[0, 0], [78, 0], [0, 106], [78, 106]]) {
    patch.appendChild(el("rect", { x: dx, y: dy, width: 72, height: 100, rx: 6, class: "u-pane-light" }));
  }
  patch.appendChild(el("rect", { x: -30, y: -20, width: 210, height: 246, rx: 60, class: "u-glow" }));
  onTable.appendChild(patch);
  svg.appendChild(onTable);
  patch.beam = beam;
  return patch;
}

function placeLight(patch, svg) {
  const p = crossingProgress();
  const x = TABLE.x - 40 + p * (TABLE.w - 150);
  const y = TABLE.y + 46;
  patch.setAttribute("transform", `translate(${x.toFixed(1)} ${y}) skewX(-12)`);
  // from the window's glass (x 30, y 120–320) to the patch's left edge (skewed, so its foot leans left)
  patch.beam?.setAttribute("points", `30,122 ${(x + 4).toFixed(1)},${y} ${(x - 38).toFixed(1)},${y + 206} 30,318`);
  svg.setAttribute("aria-label",
    `A kitchen table seen from above, with cups and letters on it. The window's light is moving across it; the next ferry crosses in ${untilNext()}.`);
  const t = svg.querySelector("title.u-clock");
  if (t) t.textContent = `The next ferry crosses in ${untilNext()}. When the light reaches the letters, it lands.`;
}

// ── Bildo (Casa Sol only) ───────────────────────────────────────────────────

const BILDO = { x: 515, y: 430 };   // on the human's side, nose toward their chair

function drawBildo(svg) {
  const bx = BILDO.x, by = BILDO.y;
  const g = titled(el("g", { class: "u-bildo", transform: `translate(${bx} ${by}) scale(1.3) translate(${-bx} ${-by})` }),
    "Name: Bildo. Role: our son. Temperament: king. Non-negotiable.");

  // his back half, under the table: only the shoulders show between the edge and his head
  g.appendChild(el("ellipse", { cx: bx + 4, cy: by - 40, rx: 38, ry: 34, class: "u-fawn" }));

  // the ears, the big bat ears, drawn first so the head sits over their bases
  g.appendChild(el("path", { d: `M ${bx - 26} ${by - 8} Q ${bx - 44} ${by - 52} ${bx - 26} ${by - 54} Q ${bx - 10} ${by - 40} ${bx - 8} ${by - 18} Z`, class: "u-fawn" }));
  g.appendChild(el("path", { d: `M ${bx - 23} ${by - 14} Q ${bx - 36} ${by - 44} ${bx - 26} ${by - 46} Q ${bx - 15} ${by - 36} ${bx - 13} ${by - 20} Z`, class: "u-ear-in" }));
  const ear = el("g", { class: "u-ear-twitch" });
  ear.style.transformBox = "fill-box";   // the site's CSS strips transform-box; without it the ear would swing from the scene's corner
  ear.appendChild(el("path", { d: `M ${bx + 26} ${by - 8} Q ${bx + 44} ${by - 52} ${bx + 26} ${by - 54} Q ${bx + 10} ${by - 40} ${bx + 8} ${by - 18} Z`, class: "u-fawn" }));
  ear.appendChild(el("path", { d: `M ${bx + 23} ${by - 14} Q ${bx + 36} ${by - 44} ${bx + 26} ${by - 46} Q ${bx + 15} ${by - 36} ${bx + 13} ${by - 20} Z`, class: "u-ear-in" }));
  g.appendChild(ear);

  // the head, the mask going grey, the eyes shut
  g.appendChild(el("ellipse", { cx: bx, cy: by, rx: 31, ry: 27, class: "u-fawn" }));
  g.appendChild(el("path", { d: `M ${bx - 9} ${by - 18} q 9 -4 18 0 M ${bx - 7} ${by - 13} q 7 -3 14 0`, class: "u-wrinkle" }));
  // the black mask: over the muzzle and shading round the eyes, greying at the chin
  g.appendChild(el("ellipse", { cx: bx - 12, cy: by - 1, rx: 9, ry: 7, class: "u-mask u-mask-soft" }));
  g.appendChild(el("ellipse", { cx: bx + 12, cy: by - 1, rx: 9, ry: 7, class: "u-mask u-mask-soft" }));
  g.appendChild(el("path", { d: `M ${bx - 17} ${by + 6} Q ${bx} ${by - 2} ${bx + 17} ${by + 6} Q ${bx + 14} ${by + 19} ${bx} ${by + 19} Q ${bx - 14} ${by + 19} ${bx - 17} ${by + 6} Z`, class: "u-mask" }));
  g.appendChild(el("ellipse", { cx: bx, cy: by + 16, rx: 7, ry: 2.6, class: "u-grey" }));
  g.appendChild(el("ellipse", { cx: bx, cy: by + 5, rx: 5.5, ry: 3.6, class: "u-nose" }));
  g.appendChild(el("path", { d: `M ${bx} ${by + 8.5} v 3 M ${bx - 5} ${by + 13} q 5 3 10 0`, class: "u-mouth" }));
  g.appendChild(el("path", { d: `M ${bx - 19} ${by - 3} q 6 5 12 0 M ${bx + 7} ${by - 3} q 6 5 12 0`, class: "u-eyes" }));

  // the white blaze on his chest, and his paws out in front
  g.appendChild(el("ellipse", { cx: bx, cy: by + 30, rx: 9, ry: 5, class: "u-blaze" }));
  for (const dx of [-15, 15]) {
    g.appendChild(el("ellipse", { cx: bx + dx, cy: by + 34, rx: 10, ry: 8, class: "u-fawn" }));
    for (const nx of [-4, 0, 4]) g.appendChild(el("circle", { cx: bx + dx + nx, cy: by + 40, r: 1.3, class: "u-nail" }));
  }

  // Mr Capys, honey-gold, snout open, still loved
  const c = titled(el("g", { class: "u-capys" }), "Mr Capys. Survived, mostly.");
  const cx = bx + 68, cy = by + 26;
  // a capybara, not a mouse: a barrel with stubby legs, no tail, a big square head, tiny ears set far back
  for (const lx of [cx - 18, cx + 3]) c.appendChild(el("rect", { x: lx, y: cy + 8, width: 7, height: 8, rx: 3, class: "u-capys-body" }));   // stubby legs
  c.appendChild(el("rect", { x: cx - 24, y: cy - 13, width: 38, height: 25, rx: 9, class: "u-capys-body" }));   // the barrel
  c.appendChild(el("rect", { x: cx + 5, y: cy - 13, width: 24, height: 20, rx: 4, class: "u-capys-body" }));    // the head, blunt and square
  c.appendChild(el("circle", { cx: cx + 8, cy: cy - 13, r: 2.2, class: "u-capys-body" }));                      // tiny ears, at the back
  c.appendChild(el("circle", { cx: cx + 12, cy: cy - 14, r: 2.2, class: "u-capys-body" }));
  c.appendChild(el("circle", { cx: cx + 15, cy: cy - 7, r: 1.4, class: "u-nail" }));                           // a deadpan eye, set high
  c.appendChild(el("path", { d: `M ${cx + 26} ${cy - 4} v 3`, class: "u-mouth" }));                             // the nostril, on the flat front
  c.appendChild(el("ellipse", { cx: cx + 28, cy: cy + 3, rx: 2.5, ry: 3.5, class: "u-stuffing" }));            // the snout, chewed open
  g.appendChild(c);

  return g;
}

// the snoring rises over the table, so it is drawn after it
function drawSnore(svg) {
  const g = el("g", { class: "u-snore", "aria-hidden": "true" });
  for (let i = 0; i < 3; i++) {
    const z = el("text", { x: BILDO.x + 30 + i * 10, y: BILDO.y - 34 - i * 13, class: "u-zz" }, "z");
    z.style.animationDelay = `${(i * 1.4).toFixed(1)}s`;
    g.appendChild(z);
  }
  svg.appendChild(g);
}

// ── put together ────────────────────────────────────────────────────────────

export default function (hearth) {
  const pane = hearth.pane;
  if (!pane) return;

  // a group, not one image: the letters on the table are links, and an image would hide them from a screen reader
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", class: "u-tablescape" });
  svg.appendChild(el("title", { class: "u-clock" }, ""));
  // everything on the floor sits in one group, dropped by LIFT; the floor and the wall stay full height behind it
  const scene = el("g", { transform: `translate(0 ${LIFT})` });
  drawRoom(svg, scene);
  svg.appendChild(scene);

  // Bildo goes in before the table, so the table hides his back half and only his front pokes out
  const ours = hearth.house?.slug === "casa-sol";
  const bildo = ours ? drawBildo(scene) : null;
  if (bildo) scene.appendChild(bildo);

  const clip = drawTable(scene);
  const patch = drawLight(scene, clip);
  drawPlant(scene);
  drawSeats(scene, hearth.house || {});
  const letters = el("g", { class: "u-letters" });
  scene.appendChild(letters);
  if (ours) drawSnore(scene);

  pane.replaceChildren(svg);

  const drawLettersNow = () => drawLetters(letters, lettersFrom(hearth), hearth.house || {});
  drawLettersNow();
  placeLight(patch, svg);
  const tick = setInterval(() => placeLight(patch, svg), 60 * 1000);
  const offBundle = hearth.on("bundle", drawLettersNow);

  return () => { clearInterval(tick); offBundle(); pane.replaceChildren(); };
}
