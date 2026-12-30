import { groupIds, configuredPage, discoveryGroups } from "./facebook";
import { sessionStatus } from "./session";
import { db } from "./db";
import { settings, midnight } from "./queue";
import { readFile } from "node:fs/promises";
export async function state() {
  const heartbeat = await readFile("data/worker.json", "utf8")
    .then(JSON.parse)
    .catch(() => null);
  const today = { gte: midnight() };
  const [config, leads, accounts, media, logs, queue, total, sent, errors] =
    await Promise.all([
      settings(db),
      db.lead.findMany({
        take: 150,
        orderBy: { id: "desc" },
        include: { tasks: { orderBy: { id: "asc" } } },
        omit: { recipient: true, inboundAt: true },
      }),
      db.account.findMany({
        include: {
          _count: {
            select: { tasks: { where: { status: "SENT", updatedAt: today } } },
          },
        },
      }),
      db.media.findMany({ orderBy: { id: "desc" } }),
      db.log.findMany({
        include: { evidence: { select: { logId: true } } },
        take: 300,
        orderBy: { id: "desc" },
      }),
      db.task.findMany({
        where: { status: { in: ["QUEUED", "RUNNING", "MANUAL"] } },
        orderBy: { due: "asc" },
        include: { lead: { select: { title: true, url: true, dry: true } } },
      }),
      db.lead.count({ where: { createdAt: today } }),
      db.task.count({ where: { updatedAt: today, status: "SENT" } }),
      db.log.count({ where: { createdAt: today, level: "ERROR" } }),
    ]);
  const missing = queue.filter((t) => !leads.some((l) => l.id === t.leadId));
  if (missing.length || leads.length === 150)
    leads.push(
      ...(await db.lead.findMany({
        where: {
          OR: [
            { id: { in: missing.map((t) => t.leadId) } },
            { status: "REVIEW", id: { lt: leads.at(-1)?.id ?? 0 } },
          ],
        },
        orderBy: { id: "desc" },
        include: { tasks: { orderBy: { id: "asc" } } },
        omit: { recipient: true, inboundAt: true },
      })),
    );
  return {
    facebook: {
      groups: groupIds(),
      discovery: discoveryGroups(),
      pageId: configuredPage(),
    },
    settings: config,
    leads,
    accounts: await Promise.all(
      accounts.map(async (account) => ({
        ...account,
        session: await sessionStatus(account.pageId),
      })),
    ),
    media,
    logs,
    queue,
    total,
    sent,
    errors,
    online: !!heartbeat && Date.now() - heartbeat.time < 30000,
    discord: !!heartbeat?.discord,
  };
}
export type State = Awaited<ReturnType<typeof state>>;
