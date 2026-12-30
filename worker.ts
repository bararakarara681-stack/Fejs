import "dotenv/config";
import { scanNext } from "./lib/discovery";
import { openProfile } from "./lib/browser";
import { Client, GatewayIntentBits as Intent } from "discord.js";
import { setTimeout as delay } from "node:timers/promises";
import { db } from "./lib/db";
import { tick, log, settings } from "./lib/queue";
import { receive } from "./lib/discord";
import { mkdir, writeFile } from "node:fs/promises";
const { DISCORD_BOT_TOKEN: token, DISCORD_LEADS_CHANNEL_ID: channel } =
  process.env;
let stop = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stop = true;
  });
async function run() {
  await mkdir("data", { recursive: true });
  await settings(db);
  const client = new Client({
    intents: [Intent.Guilds, Intent.GuildMessages, Intent.MessageContent],
  });
  if (token && channel) {
    client.on("messageCreate", (m) => {
      if (m.author.id !== client.user?.id)
        receive(db, m, channel).catch(() =>
          log(db, "DISCORD_INPUT_FAILED", undefined, null, "ERROR"),
        );
    });
    client.on("error", () => console.error("Discord connection error"));
    void client
      .login(token)
      .catch(() => log(db, "DISCORD_LOGIN_FAILED", undefined, null, "ERROR"));
  }
  // Single worker. An interrupted send has an unknown outcome and must never be replayed automatically.
  for (const t of await db.task.findMany({ where: { status: "RUNNING" } })) {
    await db.task.update({
      where: { id: t.id },
      data: { status: "FAILED", reason: "UNKNOWN_DELIVERY" },
    });
    await db.lead.update({
      where: { id: t.leadId },
      data: { status: "FAILED" },
    });
    await log(db, "UNKNOWN_DELIVERY", t.leadId, t.accountId, "ERROR");
  }
  console.log("Fejs worker ready");
  const heartbeat = () =>
    writeFile(
      "data/worker.json",
      JSON.stringify({ time: Date.now(), discord: client.isReady() }),
    ).catch(() => console.error("Worker heartbeat failed"));
  await heartbeat();
  const timer = setInterval(heartbeat, 5000);
  let nextCheck = 0;
  while (!stop) {
    try {
      await db.lead.updateMany({
        where: {
          status: "GENERATING",
          createdAt: { lt: new Date(Date.now() - 120000) },
        },
        data: { status: "FAILED", reason: "INTERRUPTED" },
      });
      await tick(db, openProfile);
      if (!stop && Date.now() >= nextCheck) {
        nextCheck = Date.now() + 60000;
        await scanNext(db, openProfile);
      }
    } catch (e) {
      console.error(
        "Worker cycle failed",
        e instanceof Error ? [e.name, "code" in e ? e.code : ""] : "unknown",
      );
    }
    await delay(2000);
  }
  clearInterval(timer);
  await client.destroy();
  await db.$disconnect();
}
run().catch(() => {
  console.error("Worker startup failed");
  process.exit(1);
});
