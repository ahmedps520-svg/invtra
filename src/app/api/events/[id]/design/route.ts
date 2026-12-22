import type { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { badRequest, conflict, HttpError, ok, parseJson, requireApiUser, route } from "@/server/http";
import { getEditableEvent } from "@/server/events/access";
import { eventDesign } from "@/server/events/design";
import { assertEventUpload } from "@/server/uploads";
import { staleAcceptedCount } from "@/server/sending/service";
import { canUseStudio, guardCanvas } from "@/server/studio/access";
import { deepMerge, designPatchSchema, designSchema, type InvitationDesign } from "@/lib/design/schema";
import { getTheme, isThemeKey } from "@/lib/themes/registry";
import { designSourcesFor } from "@/lib/products";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  themeKey: z.string().optional(),
  /** When switching theme: keep the customer's texts/sections but adopt the theme's palette & fonts. */
  resetStyle: z.boolean().optional(),
  design: designPatchSchema.optional(),
  imageMode: z.enum(["GENERATED", "CUSTOM"]).optional(),
  customImageKey: z.string().max(400).nullable().optional(),
  coverImageKey: z.string().max(400).nullable().optional(),
  logoKey: z.string().max(400).nullable().optional(),
  musicKey: z.string().max(400).nullable().optional(),
  /** Turn the Studio design on or off (staff, custom events), keeping the document itself. */
  canvasEnabled: z.boolean().optional(),
  /**
   * Studio saves: the saves (`canvas.rev`) this editor knows of. When the stored design comes from
   * any other save — a second tab, a colleague — nothing is overwritten and the answer is
   * 409 studio_conflict. "" stands for a design never saved in Studio.
   */
  canvasBase: z.array(z.string().max(40)).max(50).optional(),
});

/** The design without its save marker, which doesn't change the card. */
const printed = (d: InvitationDesign) => JSON.stringify({ ...d, canvas: { ...d.canvas, rev: undefined } });

/** Save the design editor. Anything that changes the printed card bumps contentVersion. */
export const PATCH = route<Ctx>("events.design", async (req: NextRequest, ctx) => {
  const user = await requireApiUser();
  const { id } = await ctx.params;
  const event = await getEditableEvent(user, id);
  const body = await parseJson(req, bodySchema);

  let themeKey = event.themeKey;
  if (body.themeKey !== undefined) {
    if (!isThemeKey(body.themeKey)) throw badRequest("invalid_theme", "Unknown theme.");
    const row = await db.invitationTheme.findUnique({ where: { key: body.themeKey } });
    if (row && !row.isActive) throw badRequest("theme_unavailable", "This design is not available.");
    themeKey = body.themeKey;
  }
  const saved = eventDesign(event);
  const studioSave = body.canvasBase !== undefined && canUseStudio(user, event);
  const savedRev = saved.canvas.rev ?? "";
  if (studioSave && !body.canvasBase!.includes(savedRev)) {
    throw new HttpError(409, "studio_conflict", "This design was changed in another tab or by someone else.", { rev: savedRev });
  }
  let design = saved;
  if (themeKey !== event.themeKey && body.resetStyle !== false) {
    const t = getTheme(themeKey).defaults;
    design = { ...design, palette: t.palette, fonts: t.fonts, names: { ...t.names, size: design.names.size }, animation: t.animation, card: { ...design.card, qr: { ...design.card.qr, style: t.card.qr.style } } };
  }
  if (body.design) design = designSchema.parse(deepMerge(design, body.design));
  if (body.canvasEnabled !== undefined && canUseStudio(user, event)) design = { ...design, canvas: { ...design.canvas, enabled: body.canvasEnabled } };
  // A Studio design is staff-only (custom events) and may only place this event's own files.
  design = await guardCanvas(user, event, design, saved);
  if (design.background.imageKey) await assertEventUpload(event.id, design.background.imageKey, ["BACKGROUND", "COVER"]);

  const custom = body.customImageKey !== undefined ? await assertEventUpload(event.id, body.customImageKey, ["CUSTOM_INVITATION"]) : undefined;
  if (body.coverImageKey) await assertEventUpload(event.id, body.coverImageKey, ["COVER", "BACKGROUND"]);
  if (body.logoKey) await assertEventUpload(event.id, body.logoKey, ["LOGO"]);
  if (body.musicKey) await assertEventUpload(event.id, body.musicKey, ["MUSIC"]);
  const imageMode = body.imageMode ?? event.imageMode;

  const data: Prisma.EventUpdateInput = {
    themeKey,
    design: design as unknown as Prisma.InputJsonValue,
    imageMode,
    ...(custom !== undefined ? { customImageKey: custom?.key ?? null, customImageWidth: custom?.width ?? null, customImageHeight: custom?.height ?? null } : {}),
    ...(body.coverImageKey !== undefined ? { coverImageKey: body.coverImageKey } : {}),
    ...(body.logoKey !== undefined ? { logoKey: body.logoKey } : {}),
    ...(body.musicKey !== undefined ? { musicKey: body.musicKey } : {}),
  };
  const cardChanged =
    themeKey !== event.themeKey ||
    imageMode !== event.imageMode ||
    (custom !== undefined && (custom?.key ?? null) !== event.customImageKey) ||
    printed(design) !== printed(saved);
  if (cardChanged) data.contentVersion = { increment: 1 };
  // Keep the wizard's design choice in step with the editor: an uploaded design or one of ours.
  if (imageMode !== event.imageMode && event.designSource !== "REQUEST") {
    const source = imageMode === "CUSTOM" ? "UPLOAD" : "TEMPLATE";
    if (designSourcesFor(event.product).includes(source)) data.designSource = source;
  }
  // A Studio save only lands on the version it was checked against (two saves at the same moment).
  const where = { id: event.id, ...(studioSave ? { contentVersion: event.contentVersion } : {}) };
  const updated = await db.event.update({ where, data }).catch((e: unknown) => {
    if (studioSave && e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") throw conflict("busy", "Another change was being saved. Try again.");
    throw e;
  });
  return ok({ design, themeKey, imageMode: updated.imageMode, cardChanged, staleAccepted: await staleAcceptedCount(updated) });
});
