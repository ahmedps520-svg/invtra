/**
 * Draws Studio's crystals and pearls (chandeliers, curtains of beads, swags, strands, drops) and
 * writes them to public/studio/{a,t} with their table, src/lib/canvas/crystals-data.ts.
 * usage: npx tsx scripts/stationery/crystals.ts [--sheet out.jpg]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";

type Metal = "gold" | "silver" | "rose";
const METAL: Record<Metal, { light: string; mid: string; deep: string; line: string }> = {
  gold: { light: "#FBEFC8", mid: "#D9B566", deep: "#8F6A2A", line: "#B8924A" },
  silver: { light: "#FFFFFF", mid: "#C3C8CF", deep: "#6E757F", line: "#959CA6" },
  rose: { light: "#FCE6DC", mid: "#DDA48F", deep: "#96604E", line: "#BE8672" },
};
const NAMES: Record<Metal, [string, string]> = { gold: ["gold", "ذهبي"], silver: ["silver", "فضي"], rose: ["rose gold", "ذهبي وردي"] };

let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const f = (v: number) => (Math.round(v * 100) / 100).toString();

function defs(m: Metal): string {
  const c = METAL[m];
  const ball = (id: string, stops: [number, string][]) =>
    `<radialGradient id="${id}" cx="0.36" cy="0.3" r="0.78">${stops.map(([o, s]) => `<stop offset="${o}" stop-color="${s}"/>`).join("")}</radialGradient>`;
  return `<defs>
    ${ball("cr", [[0, "#FFFFFF"], [0.3, "#F6F4F8"], [0.62, "#CFCBD6"], [0.86, "#9A94A6"], [1, "#B9B3C2"]])}
    ${ball("cb", [[0, "#FFFFFF"], [0.3, "#EAF3FB"], [0.62, "#B8CADB"], [0.86, "#8397AD"], [1, "#A9BACB"]])}
    ${ball("cp", [[0, "#FFFFFF"], [0.3, "#FCEFF0"], [0.62, "#E0C2C8"], [0.86, "#AE8A94"], [1, "#CBAAB2"]])}
    ${ball("mb", [[0, "#FFFFFF"], [0.22, c.light], [0.6, c.mid], [1, c.deep]])}
    ${ball("pe", [[0, "#FFFFFF"], [0.35, "#FBF6F0"], [0.68, "#E6DACF"], [0.9, "#BFAFA3"], [1, "#D9CCC0"]])}
    <linearGradient id="ml" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${c.deep}"/><stop offset="0.35" stop-color="${c.light}"/><stop offset="0.6" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.deep}"/></linearGradient>
    <linearGradient id="mv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.light}"/><stop offset="0.45" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.deep}"/></linearGradient>
    <linearGradient id="wax" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#E9DDC8"/><stop offset="0.4" stop-color="#FFFDF6"/><stop offset="1" stop-color="#D8C8AE"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="#FFE9A8" stop-opacity="0.75"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></radialGradient>
    <linearGradient id="fl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB547"/><stop offset="0.55" stop-color="#FFE39A"/><stop offset="1" stop-color="#FFF8DE"/></linearGradient>
  </defs>`;
}

/** A round crystal bead (mostly clear, a few with a breath of colour), with its glint. */
function bead(x: number, y: number, r: number, fill?: string): string {
  const k = rnd();
  const g = fill ?? (k < 0.72 ? "cr" : k < 0.87 ? "cb" : "cp");
  return (
    `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="url(#${g})"/>` +
    (r > 2.2 ? `<circle cx="${f(x - r * 0.32)}" cy="${f(y - r * 0.36)}" r="${f(r * 0.24)}" fill="#fff" fill-opacity="0.95"/>` : "")
  );
}

/** A cut crystal drop: its facets catch the light differently. (x, y) is where it hangs from. */
function drop(x: number, y: number, h: number, w = h * 0.56): string {
  const hw = w / 2;
  const P = {
    t: [0, 0],
    l1: [-hw * 0.46, h * 0.3],
    r1: [hw * 0.46, h * 0.3],
    l2: [-hw, h * 0.64],
    r2: [hw, h * 0.64],
    l3: [-hw * 0.62, h * 0.88],
    r3: [hw * 0.62, h * 0.88],
    b: [0, h],
    c: [0, h * 0.62],
    ci: [0, h * 0.24],
  } as const;
  const poly = (ks: (keyof typeof P)[], c: string, o = 1) =>
    `<polygon points="${ks.map((k) => `${f(x + P[k][0])},${f(y + P[k][1])}`).join(" ")}" fill="${c}"${o < 1 ? ` fill-opacity="${o}"` : ""}/>`;
  const tint = rnd();
  const a = tint < 0.5 ? "#DAD6E2" : tint < 0.75 ? "#CBDBEA" : "#EBD3D8";
  const outline = (["t", "r1", "r2", "r3", "b", "l3", "l2", "l1"] as const).map((k) => `${f(x + P[k][0])},${f(y + P[k][1])}`).join(" ");
  return (
    `<polygon points="${outline}" fill="#F7F5FA"/>` +
    poly(["t", "ci", "l1"], "#C6C1CF") +
    poly(["t", "ci", "r1"], "#FFFFFF") +
    poly(["l1", "ci", "c", "l2"], "#FFFFFF") +
    poly(["r1", "ci", "c", "r2"], a) +
    poly(["l2", "c", "l3"], "#B3ADBF") +
    poly(["r2", "c", "r3"], "#F3F0F6") +
    poly(["l3", "c", "b"], "#EDEAF2") +
    poly(["r3", "c", "b"], "#A29BB0") +
    `<polygon points="${outline}" fill="none" stroke="#8D8599" stroke-width="${f(Math.max(0.6, h * 0.014))}" stroke-linejoin="round" stroke-opacity="0.75"/>` +
    `<path d="M${f(x - hw * 0.5)} ${f(y + h * 0.62)}L${f(x - hw * 0.2)} ${f(y + h * 0.36)}" stroke="#fff" stroke-width="${f(h * 0.045)}" stroke-linecap="round"/>`
  );
}

/** A four-pointed glint of light. */
function glint(x: number, y: number, r: number, o = 0.95): string {
  const q = r * 0.13;
  return `<path d="M${f(x)} ${f(y - r)}L${f(x + q)} ${f(y - q)}L${f(x + r)} ${f(y)}L${f(x + q)} ${f(y + q)}L${f(x)} ${f(y + r)}L${f(x - q)} ${f(y + q)}L${f(x - r)} ${f(y)}L${f(x - q)} ${f(y - q)}Z" fill="#fff" fill-opacity="${o}"/>`;
}

/** A hanging strand of beads ending in a drop. */
function strand(x: number, y0: number, len: number, r: number, m: { every?: number; end?: number } = {}): string {
  const end = m.end ?? r * 7;
  let out = `<line x1="${f(x)}" y1="${f(y0)}" x2="${f(x)}" y2="${f(y0 + len - end)}" stroke="#A8A2B0" stroke-width="${f(Math.max(0.6, r * 0.22))}" stroke-opacity="0.8"/>`;
  let y = y0 + r;
  let i = 0;
  while (y < y0 + len - end - r) {
    const metal = m.every && i % m.every === m.every - 1;
    const rr = metal ? r * 1.28 : r * (0.86 + rnd() * 0.22);
    out += bead(x, y, rr, metal ? "mb" : undefined);
    y += rr * 2 + r * 0.5;
    i++;
  }
  return out + bead(x, y0 + len - end - r * 0.2, r * 1.15, "mb") + drop(x, y0 + len - end + r * 0.6, end);
}

/** Beads along a hanging curve between two points. */
function swag(x0: number, y0: number, x1: number, y1: number, sag: number, r: number, opt: { fill?: string; big?: number; drop?: number } = {}): string {
  const pt = (t: number): [number, number] => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + 4 * sag * t * (1 - t)];
  let len = 0;
  const N = 400;
  const cum = [0];
  for (let i = 1; i <= N; i++) {
    const [ax, ay] = pt((i - 1) / N);
    const [bx, by] = pt(i / N);
    len += Math.hypot(bx - ax, by - ay);
    cum.push(len);
  }
  const count = Math.max(2, Math.round(len / (r * 2.12)));
  let out = "";
  let j = 0;
  for (let i = 0; i <= count; i++) {
    const s = (i / count) * len;
    while (j < N && cum[j + 1] < s) j++;
    const [x, y] = pt(Math.min(1, j / N + (cum[j + 1] ? (s - cum[j]) / Math.max(0.001, cum[Math.min(N, j + 1)] - cum[j]) / N : 0)));
    // Pearls graded towards the middle of the swag.
    const g = opt.big ? 1 + opt.big * Math.sin((Math.PI * i) / count) : 1;
    out += bead(x, y, r * g, opt.fill);
  }
  if (opt.drop) {
    const [x, y] = pt(0.5);
    out += bead(x, y + r * 2.4, r * 1.3, "mb") + drop(x, y + r * 3.4, opt.drop);
  }
  return out;
}

/** The beaded rail curtains hang from. */
function rail(w: number, y: number, r: number): string {
  let out = `<rect x="0" y="${f(y - r * 1.5)}" width="${f(w)}" height="${f(r * 0.7)}" rx="${f(r * 0.35)}" fill="url(#mv)"/>`;
  for (let x = r; x <= w - r + 0.1; x += (w - 2 * r) / Math.round((w - 2 * r) / (r * 2.05))) out += bead(x, y, r, "mb");
  return out;
}

interface Piece {
  id: string;
  w: number;
  h: number;
  en: string;
  ar: string;
  body: string;
  metal: Metal;
}
const pieces: Piece[] = [];
const add = (p: Piece) => pieces.push(p);
const variants = (metals: Metal[], fn: (m: Metal, sfx: string, en: string, ar: string) => void) =>
  metals.forEach((m) => {
    seed = 7;
    fn(m, m === "gold" ? "" : `-${m}`, m === "gold" ? "" : ` · ${NAMES[m][0]}`, m === "gold" ? "" : ` · ${NAMES[m][1]}`);
  });

// ── curtains: a full-width fall of strands, scalloped like a chandelier's skirt ──
variants(["gold", "silver", "rose"], (metal, sfx, en, ar) => {
  const W = 1200;
  const curtain = (H: number, len: (t: number) => number, r: number, step: number) => {
    let back = "";
    let front = "";
    const n = Math.round((W - 2 * r - 8) / step);
    for (let i = 0; i <= n; i++) {
      const x = r + 4 + ((W - 2 * r - 8) * i) / n;
      const L = Math.min(H - 26, len(i / n));
      if (i % 2) back += strand(x, 22, L * 0.86, r * 0.82, { every: 9, end: r * 6 });
      else front += strand(x, 22, L, r, { every: 7, end: r * 8.5 });
    }
    let shine = "";
    for (let i = 0; i < 26; i++) {
      const t = rnd();
      shine += glint(20 + t * (W - 40), 40 + rnd() * (len(t) - 60), 5 + rnd() * 8, 0.9);
    }
    return `<g opacity="0.78">${back}</g>${front}${shine}${rail(W, 13, 8)}`;
  };
  add({ id: `g-crystal-curtain${sfx}`, w: W, h: 520, en: `Crystal curtain${en}`, ar: `ستارة كريستال${ar}`, metal, body: curtain(520, (t) => 190 + 290 * Math.abs(Math.cos(Math.PI * t)) ** 1.35, 3.6, 13) });
  add({ id: `g-crystal-curtain-waves${sfx}`, w: W, h: 400, en: `Crystal curtain, waves${en}`, ar: `ستارة كريستال متموجة${ar}`, metal, body: curtain(400, (t) => 150 + 215 * Math.abs(Math.sin(3 * Math.PI * t)), 3.4, 13) });
  add({ id: `g-crystal-fringe${sfx}`, w: W, h: 170, en: `Crystal fringe${en}`, ar: `شراشيب كريستال${ar}`, metal, body: curtain(170, (t) => 118 + 24 * Math.abs(Math.sin(12 * Math.PI * t)), 3.2, 15) });
});

// ── a corner drape: strands shortening away from the corner ──
variants(["gold", "silver"], (metal, sfx, en, ar) => {
  const W = 620;
  const H = 820;
  let body = "";
  for (let i = 0; i < 42; i++) {
    const t = i / 41;
    const L = 60 + 730 * (1 - t) ** 1.9;
    body += strand(8 + t * (W - 20), 20, L, 3.8, { every: i % 2 ? 9 : 6, end: 30 });
  }
  for (let i = 0; i < 16; i++) {
    const t = rnd() ** 1.6;
    body += glint(14 + t * W * 0.9, 50 + rnd() * 600 * (1 - t) ** 1.9, 6 + rnd() * 8);
  }
  add({ id: `g-crystal-corner${sfx}`, w: W, h: H, en: `Crystal corner${en}`, ar: `زاوية كريستال${ar}`, metal, body: body + rail(W, 12, 7.5) });
});

// ── swags ──
variants(["gold", "silver"], (metal, sfx, en, ar) => {
  const W = 1200;
  const H = 330;
  let body = "";
  for (let i = 0; i < 3; i++) {
    const a = 26 + (i * (W - 52)) / 3;
    const b = 26 + ((i + 1) * (W - 52)) / 3;
    body += swag(a, 24, b, 24, 92, 5) + swag(a, 24, b, 24, 138, 5.6) + swag(a, 24, b, 24, 188, 6.6, { drop: 78 });
  }
  for (let i = 0; i <= 3; i++) {
    const x = 26 + (i * (W - 52)) / 3;
    body += strand(x, 30, i === 0 || i === 3 ? 170 : 210, 5.4, { every: 5, end: 52 }) + bead(x, 24, 15, "mb") + bead(x, 24, 8);
  }
  for (let i = 0; i < 12; i++) body += glint(40 + rnd() * (W - 80), 40 + rnd() * 170, 7 + rnd() * 8);
  add({ id: `g-crystal-swag${sfx}`, w: W, h: H, en: `Crystal swags${en}`, ar: `أقواس كريستال${ar}`, metal, body });
});

// ── single strands and drops ──
variants(["gold", "silver"], (metal, sfx, en, ar) => {
  add({ id: `g-crystal-strand${sfx}`, w: 70, h: 760, en: `Crystal strand${en}`, ar: `سلسلة كريستال${ar}`, metal, body: bead(35, 14, 11, "mb") + strand(35, 24, 726, 8.4, { every: 5, end: 92 }) + glint(24, 210, 18) + glint(46, 470, 15) });
  add({ id: `g-crystal-drop${sfx}`, w: 200, h: 380, en: `Crystal drop${en}`, ar: `قطرة كريستال${ar}`, metal, body: bead(100, 16, 13, "mb") + bead(100, 44, 14) + bead(100, 74, 11, "mb") + drop(100, 86, 286, 168) + glint(66, 236, 34) });
});

// ── pearls ──
{
  const M: Metal = "gold";
  seed = 11;
  add({
    id: "g-pearl-swag",
    w: 1200,
    h: 300,
    en: "Pearl swag",
    ar: "عقد لؤلؤ متدلٍ",
    metal: M,
    body: swag(24, 26, 1176, 26, 150, 9, { fill: "pe", big: 0.35 }) + swag(24, 26, 1176, 26, 238, 11, { fill: "pe", big: 0.7 }) + bead(24, 26, 18, "mb") + bead(1176, 26, 18, "mb"),
  });
  let line = "";
  for (let i = 0; i < 45; i++) line += bead(18 + (i * 1164) / 44, 22, i % 11 === 0 ? 15 : 11.4, i % 11 === 0 ? "mb" : "pe");
  add({ id: "g-pearl-line", w: 1200, h: 44, en: "Line of pearls", ar: "صف لؤلؤ", metal: M, body: line });
  const ring = (rx: number, ry: number, r: number) => {
    const W = (rx + r) * 2 + 8;
    const H = (ry + r) * 2 + 8;
    // Evenly spaced along the outline.
    const N = 2000;
    const L = [0];
    for (let i = 1; i <= N; i++) {
      const a0 = (2 * Math.PI * (i - 1)) / N;
      const a1 = (2 * Math.PI * i) / N;
      L.push(L[i - 1] + Math.hypot(rx * (Math.cos(a1) - Math.cos(a0)), ry * (Math.sin(a1) - Math.sin(a0))));
    }
    const count = Math.round(L[N] / (r * 2.08));
    let out = "";
    let j = 0;
    for (let i = 0; i < count; i++) {
      const s = (i * L[N]) / count;
      while (L[j + 1] < s) j++;
      const a = (2 * Math.PI * j) / N - Math.PI / 2;
      out += bead(W / 2 + rx * Math.cos(a), H / 2 + ry * Math.sin(a), r, "pe");
    }
    return { w: Math.round(W), h: Math.round(H), body: out };
  };
  add({ id: "g-pearl-ring", en: "Pearl ring", ar: "إطار لؤلؤ دائري", metal: M, ...ring(440, 440, 10) });
  add({ id: "g-pearl-oval", en: "Pearl oval", ar: "إطار لؤلؤ بيضاوي", metal: M, ...ring(400, 540, 9.5) });
  let heap = "";
  for (const [x, y, r] of [[92, 190, 46], [196, 206, 54], [300, 186, 44], [146, 120, 38], [240, 112, 42], [196, 52, 30], [50, 128, 20], [348, 120, 22], [36, 226, 16], [368, 224, 17]]) heap += bead(x, y, r, "pe");
  add({ id: "g-pearl-cluster", w: 400, h: 264, en: "Pearl cluster", ar: "حبات لؤلؤ", metal: M, body: heap });
}

// ── chandeliers ──
function chandelier(o: { W: number; H: number; tiers: { y: number; R: number; arms: number; from: number }[]; crown: number; finial: number }): string {
  const cx = o.W / 2;
  const flat = 0.2; // how much of a circle's depth we see
  let back = "";
  let front = "";
  let lights = "";
  const arm = (ex: number, ey: number, y0: number, depth: number, sw: number) => {
    const dx = ex - cx;
    const d = `M${f(cx)} ${f(y0)}C${f(cx + dx * 0.32)} ${f(y0 + 74)} ${f(cx + dx * 0.72)} ${f(ey + 72)} ${f(ex)} ${f(ey)}`;
    const curl = `M${f(cx + dx * 0.36)} ${f(y0 + 42)}c${f(dx * 0.1)} -34 ${f(dx * 0.24)} -22 ${f(dx * 0.18)} 4`;
    return (
      `<path d="${d}" fill="none" stroke="url(#mv)" stroke-width="${f(sw)}" stroke-linecap="round"/>` +
      `<path d="${d}" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-width="${f(sw * 0.24)}" stroke-linecap="round"/>` +
      (Math.abs(dx) > 40 ? `<path d="${curl}" fill="none" stroke="url(#mv)" stroke-width="${f(sw * 0.6)}" stroke-linecap="round"/>` : "")
    );
  };
  const candle = (x: number, y: number, k: number) =>
    drop(x, y + 24 * k, 58 * k) +
    bead(x, y + 18 * k, 6 * k, "mb") +
    `<path d="M${f(x - 25 * k)} ${f(y - 6 * k)}q${f(25 * k)} ${f(28 * k)} ${f(50 * k)} 0z" fill="url(#ml)"/><ellipse cx="${f(x)}" cy="${f(y - 6 * k)}" rx="${f(25 * k)}" ry="${f(5 * k)}" fill="url(#mv)"/>` +
    `<rect x="${f(x - 6.5 * k)}" y="${f(y - 66 * k)}" width="${f(13 * k)}" height="${f(60 * k)}" rx="${f(2 * k)}" fill="url(#wax)"/>`;
  const flame = (x: number, y: number, k: number) =>
    `<circle cx="${f(x)}" cy="${f(y - 82 * k)}" r="${f(40 * k)}" fill="url(#glow)"/><path d="M${f(x)} ${f(y - 104 * k)}c${f(9 * k)} ${f(14 * k)} ${f(9 * k)} ${f(26 * k)} 0 ${f(37 * k)}c${f(-9 * k)} ${f(-11 * k)} ${f(-9 * k)} ${f(-23 * k)} 0 ${f(-37 * k)}z" fill="url(#fl)"/>`;
  for (const t of o.tiers) {
    const ends = Array.from({ length: t.arms }, (_, i) => {
      const a = (2 * Math.PI * (i + 0.5)) / t.arms - Math.PI / 2;
      return { x: cx + t.R * Math.cos(a), y: t.y + t.R * flat * Math.sin(a), z: Math.sin(a) };
    });
    const k = t.R > 330 ? 1 : 0.8;
    ends.forEach((e, i) => {
      const nx = ends[(i + 1) % ends.length];
      const s = swag(e.x, e.y + 12, nx.x, nx.y + 12, 62 * k + Math.abs(e.x - nx.x) * 0.12, 4.6 * k, { drop: 34 * k });
      const rope = swag(cx + (e.x - cx) * 0.1, o.crown, e.x, e.y - 2, 46, 3.6 * k);
      const g = arm(e.x, e.y, t.from, e.z, 9 * k) + candle(e.x, e.y, k);
      if (e.z + nx.z < 0) back += s;
      else front += s;
      if (e.z < 0) back += rope + g;
      else front += g + rope;
      lights += flame(e.x, e.y, k);
    });
  }
  // The stem: a chain, a crown, turned metal and glass, and a final drop.
  let stem = "";
  for (let y = 10; y < o.crown - 40; y += 21) stem += `<ellipse cx="${f(cx)}" cy="${f(y)}" rx="${(y / 21) % 2 < 1 ? 7 : 3.4}" ry="13" fill="none" stroke="url(#ml)" stroke-width="4"/>`;
  stem += `<path d="M${f(cx - 48)} ${f(o.crown)}q48 -58 96 0q-48 22 -96 0z" fill="url(#ml)"/><ellipse cx="${f(cx)}" cy="${f(o.crown)}" rx="48" ry="9" fill="url(#mv)"/>`;
  for (let i = 0; i <= 8; i++) stem += strand(cx - 44 + i * 11, o.crown + 4, 46 + 14 * Math.sin((Math.PI * i) / 8), 3.2, { end: 18 });
  const y0 = o.crown + 8;
  const y1 = o.finial;
  stem += `<rect x="${f(cx - 6)}" y="${f(y0)}" width="12" height="${f(y1 - y0)}" fill="url(#ml)"/>`;
  const vase = (y: number, w: number, h: number) => `<path d="M${f(cx - w * 0.24)} ${f(y)}C${f(cx - w * 0.9)} ${f(y + h * 0.3)} ${f(cx - w * 0.5)} ${f(y + h * 0.75)} ${f(cx - w * 0.2)} ${f(y + h)}H${f(cx + w * 0.2)}C${f(cx + w * 0.5)} ${f(y + h * 0.75)} ${f(cx + w * 0.9)} ${f(y + h * 0.3)} ${f(cx + w * 0.24)} ${f(y)}Z" fill="url(#ml)"/>`;
  for (const t of o.tiers) stem += vase(t.from - 66, 50, 78) + bead(cx, t.from + 22, 15, "mb") + bead(cx, t.from - 76, 12);
  const last = o.tiers[o.tiers.length - 1];
  let bowl = "";
  for (let i = 0; i <= 14; i++) {
    const u = i / 14;
    bowl += strand(cx - 76 + 152 * u, last.from + 40, 56 + 66 * Math.sin(Math.PI * u), 4, { every: 5, end: 28 });
  }
  stem += `<ellipse cx="${f(cx)}" cy="${f(last.from + 38)}" rx="82" ry="12" fill="url(#mv)"/>${bowl}` + bead(cx, y1 + 8, 12, "mb") + drop(cx, y1 + 18, 96);
  let shine = "";
  for (let i = 0; i < 18; i++) shine += glint(cx + (rnd() - 0.5) * o.W * 0.76, o.crown + 60 + rnd() * (o.finial - o.crown - 60), 6 + rnd() * 9);
  return back + stem + front + lights + shine;
}
variants(["gold", "silver", "rose"], (metal, sfx, en, ar) => {
  add({ id: `g-chandelier${sfx}`, w: 1000, h: 860, en: `Chandelier${en}`, ar: `ثريا كريستال${ar}`, metal, body: chandelier({ W: 1000, H: 860, crown: 176, finial: 730, tiers: [{ y: 360, R: 250, arms: 6, from: 322 }, { y: 520, R: 440, arms: 10, from: 520 }] }) });
});
variants(["gold", "silver"], (metal, sfx, en, ar) => {
  add({ id: `g-chandelier-small${sfx}`, w: 640, h: 640, en: `Small chandelier${en}`, ar: `ثريا كريستال صغيرة${ar}`, metal, body: chandelier({ W: 640, H: 640, crown: 130, finial: 512, tiers: [{ y: 316, R: 268, arms: 6, from: 318 }] }) });
});

async function main() {
  for (const d of ["a", "t"]) mkdirSync(`public/studio/${d}`, { recursive: true });
  const rows: string[] = [];
  const tiles: { input: Buffer; w: number; h: number; id: string }[] = [];
  let total = 0;
  for (const p of pieces) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${p.w} ${p.h}" width="${p.w}" height="${p.h}">${defs(p.metal)}${p.body}</svg>`;
    // Drawn at twice the size, then reduced, so tiny beads stay round.
    const png = new Resvg(svg, { fitTo: { mode: "width", value: p.w * 2 } }).render().asPng();
    const full = await sharp(png).resize({ width: p.w }).webp({ quality: 84, alphaQuality: 92, effort: 6 }).toBuffer();
    const thumb = await sharp(png).resize({ width: 220, height: 220, fit: "inside" }).webp({ quality: 80, effort: 6 }).toBuffer();
    writeFileSync(`public/studio/a/${p.id}.webp`, full);
    writeFileSync(`public/studio/t/${p.id}.webp`, thumb);
    total += full.length;
    rows.push(`  [${JSON.stringify(p.id)}, ${p.w}, ${p.h}, "crystals", ${JSON.stringify(p.en)}, ${JSON.stringify(p.ar)}, 1],`);
    tiles.push({ input: full, w: p.w, h: p.h, id: p.id });
  }
  writeFileSync(
    "src/lib/canvas/crystals-data.ts",
    `// Generated by scripts/stationery/crystals.ts — do not edit by hand.
import type { AssetRow } from "./assets";

/** Crystals and pearls, in the same form as ASSET_ROWS. */
export const CRYSTAL_ROWS: AssetRow[] = [
${rows.join("\n")}
];
`,
  );
  console.log(`${pieces.length} pieces, ${(total / 1024).toFixed(0)} KB`);
  const at = process.argv.indexOf("--sheet");
  if (at > 0) {
    const cell = 300;
    const cols = 6;
    const n = Math.ceil(tiles.length / cols);
    const comp = await Promise.all(
      tiles.flatMap((t, i) =>
        [0, 1].map(async (half) => ({
          input: await sharp(t.input).resize({ width: cell - 30, height: cell - 30, fit: "inside" }).toBuffer(),
          left: (i % cols) * cell + 15,
          top: Math.floor(i / cols) * cell + 15 + half * n * cell,
        })),
      ),
    );
    const bg = `<svg width="${cols * cell}" height="${2 * n * cell}"><rect width="100%" height="100%" fill="#FBF7F0"/><rect y="${n * cell}" width="100%" height="${n * cell}" fill="#5A2A38"/></svg>`;
    await sharp(Buffer.from(bg)).composite(comp).jpeg({ quality: 88 }).toFile(process.argv[at + 1]);
  }
}
void main();
