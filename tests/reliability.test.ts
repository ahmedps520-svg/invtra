import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { db } from "@/server/db";
import { GET as health } from "@/app/api/health/route";
import { PATCH as saveDesign } from "@/app/api/events/[id]/design/route";
import { createCustomDraft } from "@/server/custom/service";
import { customEventInputSchema } from "@/lib/validation/event";
import { eventDesign } from "@/server/events/design";
import { sampleEvent } from "@/server/invitations/sample";
import { ramadanSampleDay, ramadanSampleDate, sampleDate, sampleDateShort, sampleDay } from "@/lib/card/sample-dates";
import { demoChat, STUDIO_OCCASIONS } from "@/lib/marketing/demo-copy";
import { sampleCardContent } from "@/lib/card/sample";
import { EVENT_TYPES } from "@/lib/events/types";
import { textElement } from "@/lib/canvas/factory";
import { getTheme } from "@/lib/themes/registry";

const signedIn = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/server/auth/session", async (original) => ({ ...(await original<object>()), getSessionUser: async () => signedIn.user }));

const DAY = 86_400_000;

describe("health check", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports a working database", async () => {
    const res = await health();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, database: true });
  });

  it("stays healthy, and answers in time, while the database refuses or hangs", async () => {
    const query = vi.spyOn(db, "$queryRaw");
    query.mockRejectedValueOnce(new Error("Can't reach database server"));
    const refused = await health();
    expect(refused.status).toBe(200);
    expect(await refused.json()).toEqual({ ok: true, database: false });

    let release = () => {};
    query.mockImplementation((() => new Promise<void>((r) => (release = r))) as never);
    query.mockClear();
    const started = Date.now();
    const [a, b] = await Promise.all([health(), health()]);
    expect(Date.now() - started).toBeLessThan(4000); // the host gives up after 5 seconds
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await a.json()).toEqual({ ok: true, database: false });
    expect(query).toHaveBeenCalledTimes(1); // checks don't pile up on a stuck database
    release();
  });
});

describe("sample dates", () => {
  it("are always a Saturday comfortably ahead, whatever the day", () => {
    for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2032, 0, 1); t += 3 * DAY) {
      const day = sampleDay(new Date(t));
      expect(day.getUTCDay()).toBe(6);
      const ahead = (day.getTime() - t) / DAY;
      expect(ahead).toBeGreaterThanOrEqual(45);
      expect(ahead).toBeLessThan(260);
      const ramadan = ramadanSampleDay(new Date(t));
      expect(ramadan.getUTCDay()).toBe(5);
      expect(ramadan.getTime() + DAY).toBeGreaterThan(t);
    }
  });

  it("read naturally in both languages", () => {
    const now = new Date("2026-12-22T10:00:00Z");
    expect(sampleDate(now)).toEqual({ en: "Saturday, 12 June 2027", ar: "السبت، ١٢ يونيو ٢٠٢٧" });
    expect(ramadanSampleDate(now)).toEqual({ en: "Friday, 26 February 2027", ar: "الجمعة، ٢٦ فبراير ٢٠٢٧" });
    expect(ramadanSampleDate(new Date("2027-02-27T10:00:00Z")).en).toBe("Friday, 11 February 2028");
    expect(sampleDateShort("en", now)).toBe("12 · 06 · 2027");
    expect(sampleDateShort("ar", now)).toBe("١٢ · ٠٦ · ٢٠٢٧");
  });

  it("are the same on the sample card and in the demo conversation", () => {
    for (const o of STUDIO_OCCASIONS) {
      expect(demoChat(o, "en").invite).toContain(sampleCardContent(o).date.en);
      const ar = demoChat(o, "ar").invite;
      expect(ar).toContain(sampleCardContent(o).date.ar.replace("،", ""));
      expect(ar).not.toContain("{");
    }
    for (const t of EVENT_TYPES) expect(sampleCardContent(t).date.en).toMatch(/^(Saturday|Friday), \d+ \w+ 20\d\d$/);
  });
});

describe("Arabic design demos", () => {
  it("have no English notes", () => {
    for (const key of ["peony", "taif", "teddy", "stork-balloons-mint"] as const) {
      const ar = sampleEvent(key, "AR");
      for (const text of [ar.parkingInfo, ar.specialInstructions]) if (text) expect(text).not.toMatch(/[A-Za-z]/);
      const en = sampleEvent(key, "EN");
      if (en.parkingInfo) expect(en.parkingInfo).toMatch(/[A-Za-z]/);
    }
  });
});

describe("Studio saves from two places", () => {
  const run = randomBytes(4).toString("hex");
  let adminId = "";
  let hostId = "";
  let eventId = "";

  beforeAll(async () => {
    const admin = await db.user.create({ data: { email: `conflict-${run}@example.test`, name: "Admin", passwordHash: "x", role: "ADMIN", emailVerifiedAt: new Date() } });
    adminId = admin.id;
    signedIn.user = admin;
    const date = new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10);
    const draft = await createCustomDraft(admin.id, customEventInputSchema.parse({ type: "WEDDING", language: "EN", title: `Conflict ${run}`, hostNames: "Sara & Omar", date, time: "20:00", timezone: "Asia/Riyadh", venueName: "Hall", address: "Riyadh" }));
    eventId = draft.id;
    hostId = (await db.event.findUniqueOrThrow({ where: { id: draft.id } })).userId;
  });

  afterAll(async () => {
    await db.event.deleteMany({ where: { id: eventId } });
    await db.user.deleteMany({ where: { id: { in: [adminId, hostId].filter(Boolean) } } });
  });

  const save = async (rev: string, text: string, canvasBase?: string[]) => {
    const canvas = { enabled: true, rev, source: null, bg: { color: "#FBF7F0" }, elements: [{ ...textElement({ text, preset: "body", design: getTheme("peony").defaults, lang: "en" }), id: "line1" }] };
    const req = new Request(`https://invtra.store/api/events/${eventId}/design`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ design: { canvas }, ...(canvasBase ? { canvasBase } : {}) }) });
    const res = await saveDesign(req as unknown as NextRequest, { params: Promise.resolve({ id: eventId }) });
    return { status: res.status, body: (await res.json()) as { error?: { code: string; fields?: { rev: string } } } };
  };
  const stored = async () => {
    const { canvas } = eventDesign(await db.event.findUniqueOrThrow({ where: { id: eventId } }));
    const el = canvas.elements[0];
    return { rev: canvas.rev, text: el?.type === "text" ? el.text : null };
  };

  it("never overwrite each other silently", async () => {
    // Both tabs opened the event before it had a Studio design.
    expect((await save("a1", "first tab", [""])).status).toBe(200);
    const second = await save("b1", "second tab", [""]);
    expect(second.status).toBe(409);
    expect(second.body.error).toMatchObject({ code: "studio_conflict", fields: { rev: "a1" } });
    expect(await stored()).toEqual({ rev: "a1", text: "first tab" });

    // The first tab carries on; the second one chooses to keep its own version.
    expect((await save("a2", "first tab again", ["a1", "a2"])).status).toBe(200);
    expect((await save("b2", "second tab", ["a1", "b2"])).status).toBe(409);
    expect((await save("b3", "second tab", ["a2", "b3"])).status).toBe(200);
    expect(await stored()).toEqual({ rev: "b3", text: "second tab" });
  });

  it("carry on after an answer that got lost on the way", async () => {
    // c1 reached the server but the tab never heard back: it still knows the marker it sent.
    expect((await save("c1", "sent once", ["b3", "c1"])).status).toBe(200);
    expect((await save("c2", "sent again", ["b3", "c1", "c2"])).status).toBe(200);
    expect((await stored()).text).toBe("sent again");
  });

  it("let only one of two simultaneous saves through", async () => {
    const results = await Promise.all([save("d1", "one", ["c2", "d1"]), save("e1", "two", ["c2", "e1"])]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results[0].status === 200 ? "one" : "two";
    expect((await stored()).text).toBe(winner);
  });

  it("don't count a save without a change as a new version of the card", async () => {
    const before = await db.event.findUniqueOrThrow({ where: { id: eventId } });
    const { rev, text } = await stored();
    expect((await save("same", text!, [rev!, "same"])).status).toBe(200);
    expect((await db.event.findUniqueOrThrow({ where: { id: eventId } })).contentVersion).toBe(before.contentVersion);
  });
});
