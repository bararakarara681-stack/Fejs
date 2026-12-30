import { configureSession } from "../../../lib/session";
import { db } from "../../../lib/db";
import { state } from "../../../lib/state";
import { parse } from "../../../lib/core";
import { cancel, ingest, settings, log, reviewLead } from "../../../lib/queue";
import { mkdir, writeFile, readFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
export const dynamic = "force-dynamic";
function local(req: Request) {
  const host = req.headers.get("host") || new URL(req.url).host;
  return (
    /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/i.test(host) &&
    req.headers.get("sec-fetch-site") !== "cross-site"
  );
}
const path = (r: Request) => new URL(r.url).pathname.slice(5);
const error = (message: string, status = 400) =>
  Response.json({ error: message }, { status });
const categories = z.enum([
  "szafy",
  "kuchnie",
  "lazienka",
  "garderoba",
  "inne",
]);
const id = z.number().int().positive();
const number = z.number().int().min(0).max(100000000);
const rules = z
  .object({
    paused: z.boolean(),
    dry: z.boolean(),
    maxKm: number,
    minPrice: number,
    prefix: z.string().max(100),
    hours: id.max(720),
    daily: id.max(10000),
    prompt: z.string().max(4000),
    provider: z.enum(["local", "openai", "gemini"]),
    model: z.string().max(100),
  })
  .partial()
  .strict();
const account = z.object({
  name: z.string().trim().min(1).max(80),
  pageId: z.string().regex(/^\d{1,30}$/),
  tokenName: z.string().regex(/^META_TOKEN_[A-Z0-9_]+$/),
  daily: id.max(10000),
});
const input = z.object({
  url: z
    .string()
    .url()
    .max(2048)
    .regex(/^https:\/\/(?:www\.|m\.)?facebook\.com\//),
  description: z.string().max(5000).optional(),
  category: categories.optional(),
  simulate: z.boolean().optional(),
  contact: z
    .object({
      recipient: z.string().regex(/^\d{1,30}$/),
      accountId: id,
      inboundAt: z.coerce
        .date()
        .refine(
          (d) =>
            d.getTime() <= Date.now() && d.getTime() > Date.now() - 86400000,
        ),
    })
    .optional(),
});
export async function GET(req: Request) {
  if (!local(req)) return error("Tylko dostęp lokalny", 403);
  const route = path(req);
  if (route === "state")
    return Response.json(await state(), {
      headers: { "Cache-Control": "no-store" },
    });
  if (/^screenshots\/\d+$/.test(route)) {
    const evidence = await db.evidence.findUnique({
      where: { logId: Number(route.split("/")[1]) },
    });
    if (!evidence) return error("Brak zrzutu", 404);
    return new Response(new Uint8Array(evidence.image), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }
  if (/^media\/\d+$/.test(route)) {
    const media = await db.media.findUnique({
      where: { id: Number(route.split("/")[1]) },
    });
    if (media)
      return new Response(
        new Uint8Array(await readFile("data/media/" + media.file)),
        {
          headers: {
            "Content-Type": "image/webp",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
  }
  return error("Brak zasobu", 404);
}
export async function POST(req: Request) {
  if (!local(req)) return error("Tylko dostęp lokalny", 403);
  if (
    req.headers.get("origin") !== "http://" + req.headers.get("host") &&
    req.headers.get("origin") !== "https://" + req.headers.get("host")
  )
    return error("Niedozwolone źródło", 403);
  const route = path(req);
  try {
    if (route === "media") {
      if (Number(req.headers.get("content-length") || Infinity) > 8500000)
        return error("Maksymalnie 8 MB");
      const form = await req.formData();
      const category = categories.parse(form.get("category"));
      const image = form.get("photo");
      if (
        !(image instanceof File) ||
        image.size > 8000000 ||
        !["image/jpeg", "image/webp", "image/png"].includes(image.type)
      )
        return error("Wybierz JPG, PNG lub WebP do 8 MB");
      const file = randomUUID() + ".webp";
      const buffer = await sharp(await image.arrayBuffer(), {
        limitInputPixels: 24000000,
      })
        .rotate()
        .resize(1800, 1800, { fit: "inside", withoutEnlargement: true })
        .webp()
        .toBuffer();
      await mkdir("data/media", { recursive: true });
      await writeFile("data/media/" + file, buffer);
      await db.media.create({ data: { category, file } });
    } else {
      if (
        route === "accounts/session" &&
        Number(req.headers.get("content-length") || Infinity) > 524288
      )
        return error("Maksymalny rozmiar importu to 512 KB");
      const body = await req.json();
      switch (route) {
        case "leads": {
          const data = input.parse(body);
          const lead = parse(data.url, { description: data.description });
          if (data.category) lead.category = data.category;
          const result = await ingest(
            db,
            lead,
            "Panel",
            data.simulate,
            data.contact,
          );
          return Response.json({ id: result.id, status: result.status });
        }
        case "leads/review": {
          const data = z
            .union([
              z.object({ id, decision: z.literal("reject") }).strict(),
              z
                .object({
                  id,
                  decision: z.enum(["manual", "publish"]),
                  text: z.string().trim().min(1).max(900),
                })
                .strict(),
            ])
            .parse(body);
          const lead = await reviewLead(db, data.id, data);
          return Response.json({ id: lead.id, status: lead.status });
        }
        case "settings": {
          await settings(db);
          const data = rules.parse(body);
          await db.settings.update({ where: { id: 1 }, data });
          await log(db, "SETTINGS · " + Object.keys(data).join(", "));
          break;
        }
        case "accounts": {
          const data = account.parse(body);
          await db.account.upsert({
            where: { pageId: data.pageId },
            create: data,
            update: data,
          });
          break;
        }
        case "accounts/session": {
          const { id: accountId, ...input } = z
            .object({
              id,
              cookies: z.array(z.unknown()).nullable().optional(),
              proxy: z.string().nullable().optional(),
            })
            .strict()
            .parse(body);
          const profile = await db.account.findUniqueOrThrow({
            where: { id: accountId },
          });
          if (
            profile.active ||
            (await db.task.count({ where: { accountId, status: "RUNNING" } }))
          )
            return error(
              "Wstrzymaj konto i poczekaj na zakończenie trwających zadań.",
            );
          try {
            await configureSession(profile.pageId, input);
          } catch {
            return error(
              "Sprawdź JSON sesji, domenę Facebooka i nazwę zmiennej proxy.",
            );
          }
          await log(db, "SESSION_CONFIGURED", undefined, accountId);
          break;
        }
        case "accounts/toggle": {
          const data = z.object({ id, active: z.boolean() }).parse(body);
          await db.account.update({
            where: { id: data.id },
            data: { active: data.active, health: "UNKNOWN" },
          });
          break;
        }
        case "media/delete": {
          const item = await db.media.delete({
            where: { id: id.parse(body.id) },
          });
          await unlink("data/media/" + item.file);
          break;
        }
        case "tasks/done":
          await cancel(db, id.parse(body.id), true);
          break;
        case "tasks/cancel":
          await cancel(db, id.parse(body.id));
          break;
        default:
          return error("Brak zasobu", 404);
      }
    }
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("Podaj link"))
      return error(e.message);
    return error(
      "Nie udało się zapisać. Sprawdź dane i aktualny stan zadania.",
    );
  }
}
