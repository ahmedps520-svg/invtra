import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import jsQR from "jsqr";
import type { Event } from "@prisma/client";
import { db } from "@/server/db";
import { createCustomDraft } from "@/server/custom/service";
import { customEventInputSchema } from "@/lib/validation/event";
import { buildEventCardSvg } from "@/server/invitations/render";
import { cardView, eventCardPage } from "@/server/events/preview";
import { renderSvgToPng } from "@/server/render/card";
import { inlineStudioAssets } from "@/server/render/studio-assets";
import { eventDesign } from "@/server/events/design";
import { ACTIVE_THEME_LIST, getTheme } from "@/lib/themes/registry";
import { SAMPLE_GUEST, themeSampleContent } from "@/lib/card/sample";
import { ASSETS, searchAssets } from "@/lib/canvas/assets";
import { CRYSTAL_ROWS } from "@/lib/canvas/crystals-data";
import { assetElement, detailsRow, frameElements, hangingElement, iconElement, linkQrElement, qrElement, textElement } from "@/lib/canvas/factory";
import { initialState, studioReducer } from "@/lib/canvas/history";
import { ICONS, searchIcons } from "@/lib/canvas/icons";
import { alignElements, elementBounds, fitElement, scaleElements, withPaper } from "@/lib/canvas/ops";
import { buildCanvasSvg, isGuestQr, qrLink, type CanvasRenderContext } from "@/lib/canvas/render";
import { resizeDoc } from "@/lib/canvas/resize";
import { EMPTY_CANVAS, PAGES, parseCanvas, type CanvasDoc, type CanvasElement, type QrElement } from "@/lib/canvas/schema";
import { templateToCanvas, type TemplateJson } from "@/lib/canvas/templates";
import { contrastRatio } from "@/lib/qr";
import { cardPage } from "@/lib/canvas/doc";

const content = themeSampleContent("peony");
const design = getTheme("peony").defaults;
const ctx: CanvasRenderContext = { content, guest: SAMPLE_GUEST.en, qrPlaceholder: true, language: "en" };
const MAPS = "https://maps.app.goo.gl/C1aRT6qYxU9pTcLB7?g_st=iw";

function doc(elements: CanvasElement[], size: CanvasDoc["size"] = "card"): CanvasDoc {
  return { ...EMPTY_CANVAS, enabled: true, size, elements };
}
function fromTemplate(key: string, language: "EN" | "AR" | "BILINGUAL" = "EN"): { doc: CanvasDoc; ctx: CanvasRenderContext } {
  const theme = getTheme(key);
  const file = path.join(process.cwd(), "public", "studio", "templates", `${key}.json`);
  const tpl = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as TemplateJson) : null;
  const c = themeSampleContent(key);
  const lang = language === "AR" ? "ar" : "en";
  const cx: CanvasRenderContext = { content: c, guest: SAMPLE_GUEST[lang], qrPlaceholder: true, language: lang, digits: theme.defaults.digits };
  const d = templateToCanvas(tpl, { key, theme, design: theme.defaults, language, content: c });
  return { doc: { ...d, elements: d.elements.map((e) => fitElement(e, cx)) }, ctx: cx };
}
async function decodeQr(png: Buffer): Promise<string | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data ?? null;
}
const png = async (d: CanvasDoc, c: CanvasRenderContext = ctx, width?: number) => renderSvgToPng(await inlineStudioAssets(buildCanvasSvg(d, c)), width);

describe("page sizes", () => {
  it("designs saved before sizes existed stay on the 4:5 card", () => {
    const { size, ...old } = doc([textElement({ text: "Hi", preset: "body", design, lang: "en" })]);
    expect(size).toBe("card");
    const parsed = parseCanvas(old);
    expect(parsed.size).toBe("card");
    expect(parsed.elements).toHaveLength(1);
    expect(buildCanvasSvg(parsed, ctx)).toContain('viewBox="0 0 1080 1350"');
    expect(parseCanvas({ ...old, size: "poster" })).toMatchObject({ size: "card" });
  });

  it("a tall card prints at 1080 × 1920, and twice that in high resolution", async () => {
    const d = doc([textElement({ text: "Hi", preset: "body", design, lang: "en" })], "tall");
    expect(await sharp(await png(d)).metadata()).toMatchObject({ width: 1080, height: 1920 });
    expect(await sharp(await png(d, ctx, 2160)).metadata()).toMatchObject({ width: 2160, height: 3840 });
  });

  it("the paper covers the whole tall page", async () => {
    const d: CanvasDoc = { ...doc([], "tall"), bg: { ...EMPTY_CANVAS.bg, color: "#1B2A41", color2: "#13202F", texture: 0.5 } };
    const { data, info } = await sharp(await png(d)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => data[(y * info.width + x) * 3];
    for (const [x, y] of [[2, 2], [1077, 1400], [2, 1917], [1077, 1917]]) expect(at(x, y)).toBeLessThan(90);
  });

  it("aligns and frames to the page the design is on", () => {
    const el = { ...iconElement("clock", "#000000"), y: 0 };
    const d = alignElements(doc([el], "tall"), [el.id], "bottom");
    expect(d.elements[0].y + d.elements[0].h).toBeCloseTo(1920);
    expect(frameElements("rect", { foil: null, color: "#000000" }, PAGES.tall)[0].h).toBeGreaterThan(1750);
  });
});

describe("moving a design to another size", () => {
  const KEYS = ACTIVE_THEME_LIST.map((t) => t.key).filter((_, i) => i % 9 === 0);

  it.each(["EN", "AR", "BILINGUAL"] as const)("keeps every design whole and its text on the page (%s)", (language) => {
    for (const key of KEYS) {
      const { doc: card, ctx: c } = fromTemplate(key, language);
      const tall = resizeDoc(card, "tall", c);
      expect(tall.size).toBe("tall");
      expect(tall.elements.map((e) => e.id)).toEqual(card.elements.map((e) => e.id));
      const text = tall.elements.filter((e) => e.type === "text" || e.type === "qr" || e.type === "divider");
      for (const e of text) {
        const r = elementBounds(e);
        expect(r.y, `${key} ${e.id}`).toBeGreaterThanOrEqual(0);
        expect(r.y + r.h, `${key} ${e.id}`).toBeLessThanOrEqual(1920);
      }
      // The same reading order, spread over more height.
      const order = (d: CanvasDoc) => d.elements.filter((e) => e.type === "text").sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2).map((e) => e.id);
      expect(order(tall), key).toEqual(order(card));
      const span = (d: CanvasDoc) => Math.max(...d.elements.filter((e) => e.type === "text").map((e) => e.y + e.h));
      expect(span(tall), key).toBeGreaterThan(span(card) + 300);
      // The schema takes it exactly as it is (nothing out of range is dropped).
      expect(parseCanvas(JSON.parse(JSON.stringify(tall))).elements).toHaveLength(card.elements.length);
    }
  });

  it("holds decoration to its edge and stretches frames, not flowers", () => {
    const top = { ...assetElement(ASSETS.get("anemone-soft")!), x: -40, y: -30, w: 400, h: 400 };
    const foot = { ...assetElement(ASSETS.get("anemone-soft")!), x: 700, y: 1000, w: 400, h: 400 };
    const frame = frameElements("rect", { foil: "gold", color: "#000000" })[0];
    const words = textElement({ text: "Hello", preset: "heading", design, lang: "en" });
    const d = resizeDoc(doc([frame, top, foot, words]), "tall", ctx);
    const by = (id: string) => d.elements.find((e) => e.id === id)!;
    expect(by(top.id)).toMatchObject({ y: -30, w: 400, h: 400 });
    expect(by(foot.id)).toMatchObject({ y: 1570, w: 400, h: 400 });
    expect(by(frame.id)).toMatchObject({ y: frame.y, h: frame.h + 570 });
  });

  it("a photo over the whole card covers the tall one without stretching", () => {
    const photo = { ...assetElement(ASSETS.get("anemone-soft")!), asset: null, upload: "x/y.jpg", x: 0, y: 0, w: 1080, h: 1350, crop: null };
    const d = resizeDoc(doc([photo as CanvasElement]), "tall", ctx);
    const el = d.elements[0] as Extract<CanvasElement, { type: "image" }>;
    expect(el).toMatchObject({ x: 0, y: 0, w: 1080, h: 1920 });
    const [x0, y0, x1, y1] = el.crop!;
    // Card pixels per picture stay equal across and down (the picture was 1080 × 1350 there).
    expect(el.w / ((x1 - x0) * 1080)).toBeCloseTo(el.h / ((y1 - y0) * 1350), 2);
  });

  it("is one step to undo, and going back gives the same design", () => {
    const { doc: card, ctx: c } = fromTemplate("peony");
    const s0 = initialState(card);
    const s1 = studioReducer(s0, { type: "apply", at: 1, fn: (d) => ({ doc: resizeDoc(d, "tall", c) }) });
    expect(s1.doc.size).toBe("tall");
    expect(studioReducer(s1, { type: "undo" }).doc).toEqual(card);
    expect(resizeDoc(s1.doc, "card", c)).toBe(card);
    // Edited in between, it's laid out afresh for the smaller page.
    const back = resizeDoc({ ...s1.doc }, "card", c);
    for (const e of back.elements.filter((x) => x.type === "text" || x.type === "qr")) expect(e.y + e.h).toBeLessThanOrEqual(1350);
  });
});

describe("icons", () => {
  it("are found in English and Arabic, by name or a related word", () => {
    const keys = (q: string) => searchIcons(q).map((i) => i.key);
    expect(keys("calendar")).toContain("calendar");
    expect(keys("date")).toContain("calendar");
    expect(keys("map")).toEqual(expect.arrayContaining(["map", "pin"]));
    expect(keys("الموقع")).toContain("pin");
    expect(keys("ساعة")).toContain("clock");
    expect(keys("الزفة")).toContain("rings");
    expect(keys("children")).toContain("no-children");
    expect(keys("zzz")).toEqual([]);
  });

  it("draw in their colour or foil, survive saving and scale with their line", async () => {
    for (const k of ICONS.keys()) {
      const el = iconElement(k, "#8A2B3C", { x: 540, y: 600 }, 300);
      const d = parseCanvas(doc([el]));
      expect(d.elements, k).toHaveLength(1);
      expect(buildCanvasSvg(d, ctx)).toContain('stroke="#8A2B3C"');
    }
    const el = { ...iconElement("rings", "#8A2B3C", { x: 540, y: 600 }, 400), foil: "gold" as const };
    const flat: CanvasDoc = { ...doc([el]), bg: { ...EMPTY_CANVAS.bg, color: "#FFFFFF", texture: 0 } };
    const { data } = await sharp(await png(flat)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let painted = 0;
    for (let i = 0; i < data.length; i += 3) if (data[i + 2] < 180) painted++;
    expect(painted).toBeGreaterThan(5000);
    const big = scaleElements(flat, [el.id], { x: 540, y: 600 }, 1.5, ctx).elements[0];
    expect(big).toMatchObject({ w: 600, h: 600, stroke: el.stroke });
  });

  it("stay readable when the paper turns dark, like the text", () => {
    const el = iconElement("pin", "#2C2520");
    expect(withPaper(doc([el]), "#121110", null).doc.elements[0]).toMatchObject({ color: "#F3EADB" });
  });

  it("the details row follows the event and reads from the right in Arabic", () => {
    const xs = (lang: "en" | "ar") => detailsRow(design, lang).flatMap((e) => (e.type === "icon" ? [[e.icon, e.x] as const] : [])).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
    expect(xs("en")).toEqual(["calendar", "pin", "clock"]);
    expect(xs("ar")).toEqual(["clock", "pin", "calendar"]);
    const row = detailsRow(design, "en");
    expect(new Set(row.map((e) => e.group)).size).toBe(1);
    const svg = buildCanvasSvg(doc(row.map((e) => fitElement(e, ctx))), ctx).replace(/<[^>]+>/g, " ");
    expect(svg).toContain(content.time.en);
    expect(parseCanvas(doc(row)).elements).toHaveLength(row.length);
  });
});

describe("crystals and pearls", () => {
  it("are in the library, with both their files, in both languages", async () => {
    expect(searchAssets("", "crystals")).toHaveLength(CRYSTAL_ROWS.length);
    expect(searchAssets("chandelier").length).toBeGreaterThan(0);
    expect(searchAssets("ثريا").length).toBeGreaterThan(0);
    expect(searchAssets("لؤلؤ").length).toBeGreaterThan(0);
    for (const [id, w, h] of CRYSTAL_ROWS) {
      const dir = path.join(process.cwd(), "public", "studio");
      expect(await sharp(path.join(dir, "a", `${id}.webp`)).metadata()).toMatchObject({ width: w, height: h, hasAlpha: true });
      expect(existsSync(path.join(dir, "t", `${id}.webp`)), id).toBe(true);
      expect(ASSETS.get(id)!.painted).toBe(false);
    }
  });

  it("that hang start at the top edge; curtains run the whole width of either size", () => {
    const hang = (id: string, page = PAGES.tall) => hangingElement(ASSETS.get(id)!, page)!;
    expect(hang("g-crystal-curtain-waves")).toMatchObject({ x: 0, y: 0, w: 1080 });
    const c = hang("g-chandelier");
    expect(c.y).toBe(0);
    expect(c.x + c.w / 2).toBeCloseTo(540);
    expect(hangingElement(ASSETS.get("g-pearl-ring")!)).toBeNull();
    expect(hangingElement(ASSETS.get("anemone-soft")!)).toBeNull();
  });

  it("print on the card", async () => {
    const el = { ...assetElement(ASSETS.get("g-chandelier")!), x: 40, y: 0, w: 1000, h: 860 };
    const d: CanvasDoc = { ...doc([el], "tall"), bg: { ...EMPTY_CANVAS.bg, color: "#5A2A38", texture: 0 } };
    const { data } = await sharp(await png(d)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let bright = 0;
    for (let i = 0; i < data.length; i += 3) if (data[i] > 200 && data[i + 1] > 180) bright++;
    expect(bright).toBeGreaterThan(20000);
  });
});

describe("a QR code for a link", () => {
  const link = (over: Partial<QrElement> = {}) => fitElement({ ...linkQrElement(design, "ar", MAPS, { x: 540, y: 1200 }, 300), ...over }, ctx);

  it("opens the address on every card, the shared image included", async () => {
    const d = doc([link()], "tall");
    expect(await decodeQr(await png(d, { ...ctx, qrText: "HTTPS://INVTRA.STORE/Q/ABC" }))).toBe(MAPS);
    // The shared image, and events whose guest codes are off.
    expect(await decodeQr(await png(d, { ...ctx, guest: null, qrPlaceholder: false, qrText: null }))).toBe(MAPS);
  });

  it("is never printed half-typed, and never lost for it", () => {
    for (const bad of ["https://", "maps.app.goo.gl/x", "javascript:alert(1)", "https://nowhere", "ftp://a.com/x"]) {
      const el = link({ link: bad });
      expect(qrLink(el), bad).toBeNull();
      expect(parseCanvas(doc([el])).elements, bad).toHaveLength(1);
      expect(buildCanvasSvg(doc([el]), ctx), bad).not.toContain("موقع القاعة");
      expect(buildCanvasSvg(doc([el]), { ...ctx, editor: true }), bad).toContain("موقع القاعة");
    }
  });

  it("stays readable on its white card when the design's wording is light", () => {
    const light = { ...design, palette: { ...design.palette, text: "#FFF7F2", muted: "#F3DCD6" } };
    const el = linkQrElement(light, "en", MAPS);
    expect(contrastRatio(el.fg, el.plate!)).toBeGreaterThan(4.5);
    expect(contrastRatio(el.captionColor, el.plate!)).toBeGreaterThan(3);
  });

  it("isn't mistaken for the guest's own code", () => {
    expect(isGuestQr(link())).toBe(false);
    expect(isGuestQr(qrElement(design))).toBe(true);
    // Codes saved before links existed are the guest's.
    const old: Partial<QrElement> = { ...qrElement(design) };
    delete old.link;
    expect(isGuestQr(parseCanvas({ ...doc([]), elements: [old] }).elements[0])).toBe(true);
  });
});

describe("a tall design on an event", () => {
  const run = randomBytes(4).toString("hex");
  let adminId = "";
  let event: Event;

  beforeAll(async () => {
    const admin = await db.user.create({ data: { email: `tall-admin-${run}@example.test`, name: "Admin", passwordHash: "x", role: "ADMIN" } });
    adminId = admin.id;
    const input = customEventInputSchema.parse({
      type: "WEDDING",
      language: "AR",
      title: `زفاف ${run}`,
      hostNames: "احمد و ابرار",
      hostNamesAr: "احمد و ابرار",
      date: new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10),
      time: "21:00",
      timezone: "Asia/Riyadh",
      venueName: "قاعة",
      address: "جدة",
    });
    const draft = await createCustomDraft(adminId, input);
    event = await db.event.findUniqueOrThrow({ where: { id: draft.id } });
  });
  afterAll(async () => {
    await db.event.deleteMany({ where: { id: event?.id } });
    await db.user.deleteMany({ where: { id: { in: [adminId, event?.userId].filter(Boolean) } } });
  });

  it("prints each guest's card tall, with their code and the venue's", async () => {
    const d = eventDesign(event);
    const guestQr = fitElement(qrElement(d, { x: 300, y: 1600 }, 300), ctx);
    const mapQr = fitElement(linkQrElement(d, "ar", MAPS, { x: 780, y: 1600 }, 300), ctx);
    const canvas = doc([textElement({ text: "حضرة {guest}", preset: "heading", design: d, lang: "ar", at: { x: 540, y: 500 } }), guestQr, mapQr], "tall");
    const tall = { ...event, design: { ...(event.design as object), canvas } } as unknown as Event;
    expect(cardPage(eventDesign(tall))).toEqual(PAGES.tall);
    expect(eventCardPage(tall)).toEqual(PAGES.tall);
    const view = await cardView(tall);
    if (view.locked) expect(view).toMatchObject({ width: 540, height: 960 });
    const card = renderSvgToPng(await buildEventCardSvg(tall, { guest: { name: "خالد", allowedCount: 2 } as never, qrText: "HTTPS://INVTRA.STORE/Q/TALL000001" }));
    expect(await sharp(card).metadata()).toMatchObject({ width: 1080, height: 1920 });
    const half = (left: number) => sharp(card).extract({ left, top: 1300, width: 540, height: 620 }).png().toBuffer();
    expect(await decodeQr(await half(0))).toBe("HTTPS://INVTRA.STORE/Q/TALL000001");
    expect(await decodeQr(await half(540))).toBe(MAPS);
  });

  it("an event without a Studio design keeps its 4:5 card", () => {
    expect(eventCardPage(event)).toEqual(PAGES.card);
  });
});
