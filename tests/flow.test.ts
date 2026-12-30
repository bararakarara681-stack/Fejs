import { once } from "node:events";
import { it, expect, beforeAll, afterAll, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { connect } from "../lib/db";
import { ingest, tick, cancel } from "../lib/queue";
import { parse } from "../lib/core";
const db = connect("file:/tmp/fejs-test-" + process.pid + ".db");
const url = "https://facebook.com/groups/123/posts/";
beforeAll(async () => {
  execFileSync("node", ["migrate.mjs"], {
    env: {
      ...process.env,
      DATABASE_URL: "file:/tmp/fejs-test-" + process.pid + ".db",
    },
  });
}, 15000);
afterAll(() => db.$disconnect());
it("deduplicates, pauses, cancels and simulates without outgoing requests", async () => {
  const lead = parse(url + "1", {
    description: "Duże szafy z zaobleniami do domu",
  });
  const first = await ingest(db, lead, "Discord");
  expect((await ingest(db, lead, "Discord")).id).toBe(first.id);
  expect(
    (await ingest(db, { ...lead, url: url + "2" }, "Discord")).reason,
  ).toBe("DUPLICATE");
  await db.settings.update({ where: { id: 1 }, data: { paused: true } });
  await tick(db);
  expect(await db.task.count({ where: { status: "QUEUED" } })).toBe(2);
  await cancel(
    db,
    (await db.task.findFirstOrThrow({ where: { kind: "DM" } })).id,
  );
  await db.settings.update({
    where: { id: 1 },
    data: { paused: false, dry: false },
  });
  await tick(db);
  expect(await db.task.count({ where: { status: "SIMULATED" } })).toBe(1);
  expect(
    (await db.lead.findUniqueOrThrow({ where: { id: first.id } })).status,
  ).toBe("COMPLETED");
});
it("preserves a pause requested while sending", async () => {
  const account = await db.account.create({
    data: { name: "Studio", pageId: "88", tokenName: "META_TOKEN_TEST" },
  });
  await db.settings.update({ where: { id: 1 }, data: { dry: false } });
  await ingest(db, parse("https://facebook.com/88/posts/123"), "Panel");
  vi.stubEnv("META_TOKEN_TEST", "fake");
  vi.stubGlobal("fetch", async () => {
    await db.account.update({
      where: { id: account.id },
      data: { active: false },
    });
    return Response.json({ id: "88_22" });
  });
  try {
    await tick(db);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
  expect(
    (await db.account.findUniqueOrThrow({ where: { id: account.id } })).active,
  ).toBe(false);
});
it("marks a fully skipped lead correctly", async () => {
  const l = await ingest(
    db,
    parse("https://facebook.com/88/posts/567"),
    "Panel",
  );
  await db.task.updateMany({
    where: { leadId: l.id },
    data: { accountId: 1, due: new Date(1) },
  });
  await tick(db);
  await tick(db);
  expect(
    (await db.lead.findUniqueOrThrow({ where: { id: l.id } })).status,
  ).toBe("SKIPPED");
});
it("waits for a short write by another SQLite process", async () => {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [
    "-e",
    `
const db=new (require("node:sqlite").DatabaseSync)(process.argv[1])
db.exec("BEGIN IMMEDIATE")
console.log("locked")
setTimeout(()=>db.exec("COMMIT"),300)
`,
    "/tmp/fejs-test-" + process.pid + ".db",
  ]);
  await once(child.stdout, "data");
  await db.log.create({ data: { event: "AFTER_LOCK" } });
});
it("recognizes the same verified author in a group even when post text changes", async () => {
  const author = { name: "ID autora", value: "5678" };
  const first = parse(url + "77", {
    description: "Szafa przesuwna",
    fields: [author],
  });
  const second = parse(url + "78", {
    description: "Meble do holu",
    fields: [author],
  });
  await ingest(db, first, "Discord", true);
  expect((await ingest(db, second, "Discord", true)).reason).toBe(
    "DUPLICATE_AUTHOR",
  );
});
