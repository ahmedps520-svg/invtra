import { union, type Rect } from "./geometry";
import { elementBounds, fitElement, scaleElements, translateElements } from "./ops";
import { layoutText, textValue, type CanvasRenderContext } from "./render";
import { pageOf, PAGES, type CanvasDoc, type CanvasElement, type PageSize } from "./schema";

/**
 * Moves a design to another page size the way a designer would, instead of leaving a gap at the
 * foot (or cutting it off): decoration keeps to the edge it grew from, frames follow the page, and
 * the wording spreads over the new height, its tight lines staying together while the wider gaps
 * between them take up the difference.
 */

/** Elements that move as one: a group, or a single element. */
interface Unit {
  els: CanvasElement[];
  r: Rect;
}

/** Wording and what's set between it, as against decoration around it. */
function isContent(el: CanvasElement): boolean {
  if (el.type === "image") return Boolean(el.upload) || !el.asset; // photos and photo frames
  if (el.type === "shape") {
    const b = elementBounds(el);
    return b.h < 40 && b.w > b.h * 4; // rules between lines of text
  }
  return true;
}

/** Pieces that run most of the page's height (frames, panels, covering photos). */
const runsDown = (r: Rect, pageH: number) => r.h >= pageH * 0.62;

/** The visible part of a unit (artwork often hangs over the page's edges). */
function clip(r: Rect, page: { w: number; h: number }): Rect {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  return { x: x0, y: y0, w: Math.max(1, Math.min(page.w, r.x + r.w) - x0), h: Math.max(1, Math.min(page.h, r.y + r.h) - y0) };
}

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);
function overlap(a: Rect, b: Rect, pad = 0): number {
  return area({ x: 0, y: 0, w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + pad, h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + pad });
}

/** Where something is actually printed: a line of text is usually much narrower than its box. */
function inkBox(el: CanvasElement, ctx: CanvasRenderContext): Rect {
  const r = elementBounds(el);
  if (el.type !== "text" || el.rot) return r;
  const w = Math.min(r.w, layoutText(el, textValue(el, ctx)).width);
  const x = el.align === "left" ? r.x : el.align === "right" ? r.x + r.w - w : r.x + (r.w - w) / 2;
  return { ...r, x, w };
}

/** Straight lines between known points: where a height on the old page falls on the new one. */
function interpolate(points: [number, number][]): (y: number) => number {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  return (y) => {
    let i = 1;
    while (i < p.length - 1 && y > p[i][0]) i++;
    const [x0, y0] = p[i - 1];
    const [x1, y1] = p[i];
    return x1 === x0 ? y1 : y0 + ((y - x0) * (y1 - y0)) / (x1 - x0);
  };
}

/** Each resized document and the one it was made from. */
const origins = new WeakMap<CanvasDoc, CanvasDoc>();

/** The design on another page size. Going straight back (nothing changed since) gives the very same design. */
export function resizeDoc(doc: CanvasDoc, size: PageSize, ctx: CanvasRenderContext): CanvasDoc {
  if (doc.size === size) return doc;
  const before = origins.get(doc);
  if (before?.size === size) return before;
  const next = relayout(doc, size, ctx);
  origins.set(next, doc);
  return next;
}

function relayout(doc: CanvasDoc, size: PageSize, ctx: CanvasRenderContext): CanvasDoc {
  const from = pageOf(doc);
  const to = PAGES[size];
  const extra = to.h - from.h;
  const ratio = to.h / from.h;
  const mid = from.w / 2;

  const units: Unit[] = [];
  const groups = new Map<string, CanvasElement[]>();
  for (const el of doc.elements) {
    // Frames follow the page one by one, even when grouped (a double line keeps both its margins).
    if (!el.group || runsDown(elementBounds(el), from.h)) units.push({ els: [el], r: elementBounds(el) });
    else if (groups.has(el.group)) groups.get(el.group)!.push(el);
    else groups.set(el.group, [el]);
  }
  for (const els of groups.values()) units.push({ els, r: union(els.map(elementBounds))! });

  const tall = units.filter((u) => u.els.length === 1 && runsDown(u.r, from.h));
  const rest = units.filter((u) => !tall.includes(u));
  const content = rest.filter((u) => u.els.some((e) => isContent(e) && !e.hidden));
  const decor = rest.filter((u) => !content.includes(u));

  // ── The column of wording: rows of units that overlap in height stay side by side. ──
  const rows: { units: Unit[]; y0: number; y1: number }[] = [];
  for (const u of [...content].sort((a, b) => a.r.y - b.r.y)) {
    const row = rows[rows.length - 1];
    // Script type overlaps its neighbours a little without sitting beside them.
    const depth = row ? row.y1 - u.r.y : 0;
    if (row && depth > Math.min(u.r.h, row.y1 - row.y0) * 0.45) {
      row.units.push(u);
      row.y1 = Math.max(row.y1, u.r.y + u.r.h);
    } else rows.push({ units: [u], y0: u.r.y, y1: u.r.y + u.r.h });
  }

  let next = doc;
  const known: [number, number][] = [
    [0, 0],
    [from.h, to.h],
  ];
  if (rows.length) {
    const first = rows[0].y0;
    const last = rows[rows.length - 1].y1;
    const heights = rows.reduce((s, r) => s + (r.y1 - r.y0), 0);
    const gaps = rows.slice(1).map((r, i) => r.y0 - rows[i].y1);
    const gapSum = gaps.reduce((s, g) => s + Math.max(0, g), 0);
    const overlap = gaps.reduce((s, g) => s + Math.min(0, g), 0);
    // Margins above and below take their share of the difference.
    const top = Math.max(0, first + extra * (extra > 0 ? 0.24 : 0.3));
    const foot = Math.max(24, from.h - last + extra * (extra > 0 ? 0.12 : 0.18));
    const room = Math.max(200, to.h - foot - top);
    const reach = Math.max(1, ...content.flatMap((u) => u.els.filter((e) => e.type !== "text")).map((e) => Math.max(mid - e.x, e.x + e.w - mid)));
    let k: number;
    if (extra > 0) {
      // A little larger, as long as nothing leaves the page and there's height for it.
      const widest = Math.max(reach, ...content.flatMap((u) => u.els.filter((e) => e.type === "text")).map((e) => e.w / 2 + Math.abs(e.x + e.w / 2 - mid)));
      k = Math.max(1, Math.min(1.14, (from.w / 2 - 36) / widest, room / Math.max(1, heights + overlap + gapSum)));
    } else k = Math.max(0.45, Math.min(0.9, (room - gapSum * 0.45) / Math.max(1, heights + overlap)));
    const spare = room - (heights + overlap) * k;
    // Wide gaps take the most; lines set close together stay close.
    const weights = gaps.map((g) => (g <= 0 ? 0 : g < 14 ? g * 0.4 : g));
    const weight = weights.reduce((s, w) => s + w, 0);
    let y = weight > 0 || spare < 0 ? top : top + spare / 2;
    rows.forEach((row, i) => {
      const h = (row.y1 - row.y0) * k;
      const c0 = (row.y0 + row.y1) / 2;
      const c1 = y + h / 2;
      const ids = row.units.flatMap((u) => u.els.map((e) => e.id));
      next = scaleElements(next, ids, { x: mid, y: c0 }, k, ctx);
      next = translateElements(next, ids, 0, c1 - c0);
      known.push([c0, c1]);
      const g = gaps[i];
      if (g === undefined) return;
      y += h + (g < 0 ? g * k : weight > 0 ? (weights[i] / weight) * Math.max(0, spare) : 0);
    });
  }
  const mapY = interpolate(known);

  // ── Decoration: held to its edge, or carried along with the wording it sits beside. ──
  type Edge = "top" | "foot" | null;
  const edges = new Map<Unit, Edge>(
    decor.map((u) => {
      const v = clip(u.r, from);
      const above = v.y;
      const below = from.h - (v.y + v.h);
      return [u, above <= from.h * 0.13 && above <= below ? "top" : below <= from.h * 0.13 && below < above ? "foot" : null];
    }),
  );
  // On a shorter page, decoration that would crowd out the wording is made smaller.
  const depth = (edge: Edge) => Math.max(0, ...decor.filter((u) => edges.get(u) === edge).map((u) => (edge === "top" ? u.r.y + u.r.h : from.h - u.r.y)));
  const shrink = extra < 0 ? Math.min(1, Math.max(0.6, (to.h * 0.62) / Math.max(1, depth("top") + depth("foot")))) : 1;
  // What hangs from a piece at an edge (a star on its string, the clouds under a rainbow) goes with it.
  for (let pass = 0; pass < 3; pass++) {
    for (const u of decor) {
      if (edges.get(u)) continue;
      const small = area(u.r) < from.w * from.h * 0.03;
      const touched = new Set<Edge>();
      for (const o of decor) {
        const e = edges.get(o);
        if (o !== u && e && overlap(u.r, o.r, small ? 8 : 0) > area(u.r) * (small ? 0 : 0.3)) touched.add(e);
      }
      if (touched.size === 1) edges.set(u, [...touched][0]);
    }
  }
  const placed = new Map(next.elements.map((e) => [e.id, e]));
  const wordsBefore = content.flatMap((u) => u.els.filter((e) => !e.hidden).map((e) => inkBox(e, ctx)));
  const words = content.flatMap((u) => u.els.filter((e) => !e.hidden).map((e) => inkBox(placed.get(e.id)!, ctx)));
  for (const u of decor) {
    const ids = u.els.map((e) => e.id);
    const edge = edges.get(u);
    const v = clip(u.r, from);
    const cx = u.r.x + u.r.w / 2;
    const cy = u.r.y + u.r.h / 2;
    if (shrink < 1 && v.w < from.w * 0.92) {
      // Scaled towards the edge or corner it belongs to.
      const ax = v.x <= from.w * 0.08 && v.x + v.w < from.w * 0.92 ? 0 : v.x + v.w >= from.w * 0.92 && v.x > from.w * 0.08 ? from.w : cx;
      next = scaleElements(next, ids, { x: ax, y: edge === "top" ? 0 : edge === "foot" ? from.h : cy }, shrink, ctx);
    }
    let dy = edge === "top" ? 0 : edge === "foot" ? extra : mapY(cy) - cy;
    let dx = 0;
    if (!edge) {
      // Beside the wording: the nearest height that doesn't run into it any more than before.
      const byNow = new Map(next.elements.map((e) => [e.id, e]));
      const r = union(ids.map((id) => elementBounds(byNow.get(id)!)))!;
      const hit = (d: number) => words.reduce((sum, w) => sum + overlap({ ...r, y: r.y + d }, w), 0);
      const allowed = wordsBefore.reduce((sum, w) => sum + overlap(u.r, w), 0);
      let best = hit(dy);
      const start = dy;
      for (let step = 20; step <= 240 && best > allowed; step += 20) {
        for (const d of [start - step, start + step]) {
          const h = hit(d);
          if (h < best * 0.7) {
            best = h;
            dy = d;
          }
        }
      }
      // Still touching: a little further off the side it comes from.
      const out = cx < mid ? -10 : 10;
      while (best > allowed && Math.abs(dx) < Math.min(110, u.r.w * 0.3)) {
        dx += out;
        best = words.reduce((sum, w) => sum + overlap({ ...r, x: r.x + dx, y: r.y + dy }, w), 0);
      }
    }
    next = translateElements(next, ids, dx, dy);
  }

  // ── Frames, panels and pictures down the page follow its new height. ──
  const byId = new Map(next.elements.map((e) => [e.id, e]));
  for (const u of tall) {
    const el = byId.get(u.els[0].id)!;
    const covers = u.r.x <= 8 && u.r.y <= 8 && u.r.x + u.r.w >= from.w - 8 && u.r.y + u.r.h >= from.h - 8;
    if (el.type === "image" && !el.rot) {
      if (covers) byId.set(el.id, cover({ ...el }, { x: Math.min(0, el.x), y: Math.min(0, el.y), w: el.w, h: el.h + extra }));
      else {
        // Artwork can't stretch far without looking pulled: a little, and then it's centred on the wording.
        const stretch = Math.max(0.86, Math.min(1.16, ratio));
        const h = el.h * stretch;
        const y = el.y + el.h >= from.h - 60 && el.y > 60 ? to.h - (from.h - (el.y + el.h)) - h : el.y <= 60 ? el.y + Math.max(0, (extra - (h - el.h)) / 2) : mapY(el.y + el.h / 2) - h / 2;
        byId.set(el.id, { ...el, y, h });
      }
    } else if (el.type === "shape" && !el.rot) byId.set(el.id, { ...el, h: Math.max(20, el.h + extra) });
    else byId.set(el.id, { ...el, y: mapY(el.y + el.h / 2) - el.h / 2 });
  }

  return {
    ...next,
    size,
    bg: { ...next.bg, washes: next.bg.washes.map((w) => ({ ...w, y: w.y * ratio, sy: Math.min(10, Math.max(0.1, w.sy * ratio)) })) },
    elements: next.elements.map((e) => fitElement(byId.get(e.id)!, ctx)),
  };
}

/** A picture over a new area without stretching it: as much of it as fits, from its middle. */
function cover(el: Extract<CanvasElement, { type: "image" }>, box: Rect): CanvasElement {
  const [c0, c1, c2, c3] = el.crop ?? [0, 0, 1, 1];
  // Card pixels per whole picture at the current scale.
  const fw = el.w / Math.max(0.01, c2 - c0);
  const fh = el.h / Math.max(0.01, c3 - c1);
  const k = Math.max(box.w / fw, box.h / fh);
  const w = Math.min(1, box.w / (fw * k));
  const h = Math.min(1, box.h / (fh * k));
  const at = (lo: number, hi: number, len: number) => Math.min(1 - len, Math.max(0, (lo + hi) / 2 - len / 2));
  const x = at(c0, c2, w);
  const y = at(c1, c3, h);
  const full = w > 0.999 && h > 0.999;
  return { ...el, ...box, crop: full ? null : [x, y, Math.min(1, x + w), Math.min(1, y + h)] };
}
