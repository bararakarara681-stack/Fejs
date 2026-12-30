import type { PrismaClient, Prisma } from "@prisma/client";
import { filter, similar, generate, parse } from "./core";
import { groupPage } from "./facebook";
import { runComment, type BrowserFactory } from "./comment-runner";
import { deliver } from "./meta";
type DB = PrismaClient | Prisma.TransactionClient;
export async function settings(db: DB) {
  const existing = await db.settings.findUnique({ where: { id: 1 } });
  if (existing) return existing;
  return db.settings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      provider: process.env.AI_PROVIDER || "local",
      model: process.env.AI_MODEL || "",
    },
  });
}
export function log(
  db: DB,
  event: string,
  leadId?: number,
  accountId?: number | null,
  level = "INFO",
) {
  return db.log.create({ data: { event, leadId, accountId, level } });
}
type Contact = { recipient: string; inboundAt: Date; accountId: number };
export async function ingest(
  db: PrismaClient,
  input: ReturnType<typeof parse>,
  source: string,
  simulate = false,
  contact?: Contact,
) {
  const review = source === "Facebook";
  const s = await settings(db);
  const reservation = await db.$transaction(async (tx) => {
    // Acquire the SQLite writer lock before checking similar recent messages.
    await tx.$executeRawUnsafe("UPDATE Settings SET id=id WHERE id=1");
    const old = await tx.lead.findUnique({ where: { url: input.url } });
    if (old) {
      if (!review) await log(tx, "DUPLICATE_URL", old.id);
      return { lead: old, skip: true };
    }
    const recent = await tx.lead.findMany({
      where: {
        groupKey: input.groupKey,
        createdAt: { gte: new Date(Date.now() - s.hours * 3600000) },
        status: { notIn: ["SKIPPED", "FAILED"] },
      },
      select: { description: true, fields: true },
    });
    const author = input.fields["ID autora"]?.trim();
    const sameAuthor =
      author &&
      /^\d+$/.test(author) &&
      recent.some(
        (x) =>
          (x.fields as Record<string, string>)["ID autora"]?.trim() === author,
      );
    const reason = sameAuthor
      ? "DUPLICATE_AUTHOR"
      : recent.some((x) => similar(x.description, input.description))
        ? "DUPLICATE"
        : filter(input, s);
    const lead = await tx.lead.create({
      data: {
        ...input,
        source,
        dry: s.dry || simulate,
        recipient: contact?.recipient,
        inboundAt: contact?.inboundAt,
        status: reason ? "SKIPPED" : review ? "REVIEW" : "GENERATING",
        reason,
      },
    });
    await log(tx, reason || (review ? "REVIEW" : "RECEIVED"), lead.id);
    return { lead, skip: !!reason };
  });
  const { lead } = reservation;
  if (reservation.skip || review) return lead;
  try {
    const drafts = await generate(input, s.prompt, s.provider, s.model);
    const media = await db.media.findFirst({
      where: { category: input.category },
      orderBy: { id: "desc" },
    });
    const account = await db.account.findFirst({
      where: {
        active: true,
        pageId: groupPage(input.groupKey) ?? input.groupKey,
      },
    });
    return await db.$transaction(async (tx) => {
      const result = await tx.lead.update({
        where: { id: lead.id, status: "GENERATING" },
        data: {
          status: "QUEUED",
          tasks: {
            create: [
              {
                kind: "COMMENT",
                text: drafts.comment,
                mediaId: media?.id,
                accountId: account?.id,
                due: new Date(),
              },
              {
                kind: "DM",
                text: drafts.dm,
                accountId: contact?.accountId,
                due: new Date(Date.now() + 60000),
              },
            ],
          },
        },
      });
      await log(tx, "QUEUED", lead.id);
      return result;
    });
  } catch (e) {
    const reason =
      e instanceof Error && /^AI_(KEY_MISSING|HTTP_\d+)$/.test(e.message)
        ? e.message
        : "GENERATION_FAILED";
    await log(db, reason, lead.id, null, "ERROR");
    return db.lead.update({
      where: { id: lead.id },
      data: { status: "FAILED", reason },
    });
  }
}
async function reconcile(db: DB, leadId: number) {
  const tasks = await db.task.findMany({ where: { leadId } });
  const states = tasks.map((t) => t.status);
  const status = states.some((s) => ["RUNNING", "QUEUED"].includes(s))
    ? "IN_PROGRESS"
    : states.includes("FAILED")
      ? "FAILED"
      : states.includes("MANUAL")
        ? "MANUAL"
        : states.every((x) => x === "CANCELLED")
          ? "CANCELLED"
          : states.every((x) => ["CANCELLED", "SKIPPED"].includes(x))
            ? "SKIPPED"
            : "COMPLETED";
  await db.lead.update({ where: { id: leadId }, data: { status } });
}
export async function cancel(db: PrismaClient, id: number, done = false) {
  await db.$transaction(async (tx) => {
    const t = await tx.task.update({
      where: { id, status: done ? "MANUAL" : { in: ["QUEUED", "MANUAL"] } },
      data: { status: done ? "COMPLETED" : "CANCELLED", reason: null },
    });
    await log(tx, done ? "MANUAL_DONE" : "CANCELLED", t.leadId, t.accountId);
    await reconcile(tx, t.leadId);
  });
}
export function midnight() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
export async function tick(db: PrismaClient, openBrowser?: BrowserFactory) {
  const s = await settings(db);
  if (s.paused) return;
  const task = await db.task.findFirst({
    where: { status: "QUEUED", due: { lte: new Date() } },
    include: { lead: true, account: true },
    orderBy: [{ due: "asc" }, { id: "asc" }],
  });
  if (!task) return;
  const { id, leadId, accountId, account, lead } = task;
  const claimed = await db.task.updateMany({
    where: { id, status: "QUEUED" },
    data: { status: "RUNNING" },
  });
  if (!claimed.count) return;
  let result: string;
  let session: string | undefined;
  let screenshot: Buffer | undefined;
  async function withinLimit(daily: number, accountDaily: number) {
    const sent = { status: "SENT", updatedAt: { gte: midnight() } };
    return (
      (await db.task.count({ where: sent })) < daily &&
      (await db.task.count({ where: { ...sent, accountId } })) < accountDaily
    );
  }
  try {
    const current = await settings(db);
    if (current.paused) {
      await db.task.update({ where: { id }, data: { status: "QUEUED" } });
      return;
    }

    if (lead.dry || current.dry) result = "SIMULATED";
    else if (
      account &&
      !(await db.account.findFirst({ where: { id: account.id, active: true } }))
    )
      result = "ACCOUNT_PAUSED";
    else if (account && !(await withinLimit(current.daily, account.daily)))
      result = "LIMIT";
    else if (
      lead.recipient &&
      task.kind === "DM" &&
      (await db.task.findFirst({
        where: {
          kind: "DM",
          accountId,
          status: "SENT",
          updatedAt: { gte: new Date(Date.now() - current.hours * 3600000) },
          lead: { recipient: lead.recipient },
        },
      }))
    )
      result = "DUPLICATE_DM";
    else if (
      task.kind === "COMMENT" &&
      account &&
      groupPage(lead.groupKey) === account.pageId &&
      openBrowser
    ) {
      const outcome = await runComment(
        openBrowser,
        account.pageId,
        {
          url: lead.url.replace(
            "https://facebook.com/",
            "https://www.facebook.com/",
          ),
          name: account.name,
          text: task.text,
        },
        async () => {
          const active = await db.account.findFirst({
            where: { id: account.id, active: true, name: account.name },
          });
          const rule = await settings(db);
          return (
            !!active &&
            !rule.paused &&
            !rule.dry &&
            groupPage(lead.groupKey) === active.pageId &&
            (await withinLimit(rule.daily, active.daily))
          );
        },
      );
      result = outcome.result;
      session = outcome.health;
      screenshot = outcome.screenshot;
    } else result = await deliver(task);
  } catch {
    result = "UNKNOWN_DELIVERY";
  }
  if (result === "INTERRUPTED") {
    await db.task.update({ where: { id }, data: { status: "QUEUED" } });
    return;
  }
  const health = session ?? result;
  const expired = ["SESSION_EXPIRED", "TOKEN_MISSING", "CHECKPOINT"].includes(
    health,
  );
  const status = ["SIMULATED", "SENT", "MANUAL"].includes(result)
    ? result
    : [
          "LIMIT",
          "ACCOUNT_PAUSED",
          "DM_BLOCKED",
          "DUPLICATE_DM",
          "DUPLICATE_COMMENT",
          "NOT_A_MEMBER",
        ].includes(result)
      ? "SKIPPED"
      : "FAILED";
  await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id }, data: { status, reason: result } });
    if (accountId && (expired || result === "SENT"))
      await tx.account.update({
        where: { id: accountId },
        data: {
          health: expired ? health : "OK",
          ...(expired ? { active: false } : {}),
        },
      });
    await tx.log.create({
      data: {
        event: [
          task.kind,
          result,
          ...(session && session !== result ? [session] : []),
        ].join(" · "),
        leadId,
        accountId,
        level: status === "FAILED" || expired ? "ERROR" : "INFO",
        ...(screenshot
          ? { evidence: { create: { image: new Uint8Array(screenshot) } } }
          : {}),
      },
    });
    await reconcile(tx, leadId);
  });
  if (expired) await alertAccount(db, accountId, health, leadId);
}

export async function alertAccount(
  db: DB,
  accountId: number | null,
  health: string,
  leadId?: number,
) {
  if (process.env.DISCORD_ALERT_WEBHOOK_URL)
    await fetch(process.env.DISCORD_ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Konto #" + accountId + " · " + health }),
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => {
        if (!r.ok) throw Error();
      })
      .catch(() => log(db, "ALERT_FAILED", leadId, accountId, "ERROR"));
}

type Decision =
  { decision: "reject" } | { decision: "manual" | "publish"; text: string };
export async function reviewLead(
  db: PrismaClient,
  id: number,
  input: Decision,
) {
  return db.$transaction(async (tx) => {
    const lead = await tx.lead.update({
      where: { id, status: "REVIEW", source: "Facebook" },
      data: {
        status:
          input.decision === "reject"
            ? "SKIPPED"
            : input.decision === "manual"
              ? "MANUAL"
              : "QUEUED",
        reason: input.decision === "reject" ? "REJECTED" : null,
      },
    });
    if (input.decision !== "reject") {
      const publish = input.decision === "publish";
      let accountId: number | undefined;
      if (publish) {
        const s = await settings(tx);
        const pageId = groupPage(lead.groupKey);
        if (lead.dry || s.dry || s.paused || !pageId)
          throw Error("PUBLISH_DISABLED");
        const account = await tx.account.findFirstOrThrow({
          where: { pageId, active: true },
        });
        accountId = account.id;
      }
      await tx.task.create({
        data: {
          kind: "COMMENT",
          leadId: id,
          text: input.text,
          accountId,
          status: publish ? "QUEUED" : "MANUAL",
        },
      });
    }
    await log(tx, "REVIEW_" + input.decision.toUpperCase(), id);
    return lead;
  });
}
