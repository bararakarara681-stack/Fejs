import { it, expect, vi } from "vitest";
import { GET, POST } from "../app/api/[...path]/route";
import { connect } from "../lib/db";
import { execFileSync } from "node:child_process";
import { receive } from "../lib/discord";
const file = "file:/tmp/api-test-" + process.pid + ".db";
const db = connect(file);
vi.mock("../lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/db")>();
  return {
    ...real,
    db: real.connect("file:/tmp/api-test-" + process.pid + ".db"),
  };
});
it("protects writes, ingests a Discord embed and serves state", async () => {
  execFileSync("node", ["migrate.mjs"], {
    env: { ...process.env, DATABASE_URL: file },
  });
  const call = (path: string, body: object, origin = "http://localhost") =>
    POST(
      new Request("http://localhost/api/" + path, {
        method: "POST",
        headers: {
          host: "localhost",
          origin,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  expect(
    (await call("settings", { dry: false }, "https://evil.example")).status,
  ).toBe(403);
  expect((await call("settings", { maxKm: 200 })).ok).toBe(true);
  expect((await call("leads", { url: "file:///etc" })).status).toBe(400);
  await receive(
    db,
    {
      channelId: "a",
      content: "https://facebook.com/groups/123/posts/555",
      embeds: [
        {
          title: "Pewny lead: Mroków",
          fields: [{ name: "Odległość", value: "175 km" }],
        },
      ],
    },
    "a",
  );
  const state = await (
    await GET(new Request("http://localhost/api/state"))
  ).json();
  expect(state.leads[0].tasks).toHaveLength(2);
  expect(state.settings.maxKm).toBe(200);
  expect(state.facebook).toMatchObject({ groups: [], pageId: null });
  await db.$disconnect();
});
it("rejects foreign hosts and cross-origin access", async () => {
  expect(
    (
      await GET(
        new Request("http://bad.example/api/state", {
          headers: { host: "bad.example" },
        }),
      )
    ).status,
  ).toBe(403);
});
it("serves local screenshots without embedding images in the public state", async () => {
  const entry = await db.log.create({
    data: {
      event: "COMMENT",
      evidence: { create: { image: new Uint8Array([255, 216, 255, 217]) } },
    },
  });
  const image = await GET(
    new Request("http://localhost/api/screenshots/" + entry.id),
  );
  expect(image.headers.get("content-type")).toBe("image/jpeg");
  expect(image.headers.get("cache-control")).toContain("no-store");
  expect((await image.arrayBuffer()).byteLength).toBe(4);
  const s = await (await GET(new Request("http://localhost/api/state"))).json();
  expect(s.logs[0].evidence).toEqual({ logId: entry.id });
  expect(
    (await GET(new Request("http://other.example/api/screenshots/" + entry.id)))
      .status,
  ).toBe(403);
});

it("requires explicit approval for one reviewed comment, without a DM or implicit publication", async () => {
  const { ingest } = await import("../lib/queue");
  const { parse } = await import("../lib/core");
  const review = (id: number, decision: string, text?: string) =>
    POST(
      new Request("http://localhost/api/leads/review", {
        method: "POST",
        headers: {
          host: "localhost",
          origin: "http://localhost",
          "content-type": "application/json",
        },
        body: JSON.stringify({ id, decision, text }),
      }),
    );
  vi.stubEnv("FB_PAGE_ID", "88");
  vi.stubEnv("FB_GROUP_IDS", "123");
  try {
    await db.settings.update({ where: { id: 1 }, data: { dry: false } });
    const profile = await db.account.create({
      data: { pageId: "88", name: "Firma", tokenName: "META_TOKEN_GROUP" },
    });
    const post = parse("https://facebook.com/groups/123/posts/998", {
      description: "Zlecę wykonanie szafy",
    });
    const lead = await ingest(db, post, "Facebook");
    expect((await ingest(db, post, "Discord")).status).toBe("REVIEW");
    expect((await review(lead.id, "publish", " ")).status).toBe(400);
    const text = "Czy ma Pan już projekt szafy?";
    expect((await review(lead.id, "publish", text)).ok).toBe(true);
    expect((await review(lead.id, "reject")).ok).toBe(false);
    expect(
      await db.task.findMany({ where: { leadId: lead.id } }),
    ).toMatchObject([
      { kind: "COMMENT", text, accountId: profile.id, status: "QUEUED" },
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps older pending reviews accessible and separates reading from publishing", async () => {
  const { ingest } = await import("../lib/queue");
  const { parse } = await import("../lib/core");
  vi.stubEnv("FB_DISCOVERY_GROUP_IDS", "456");
  vi.stubEnv("FB_GROUP_IDS", "");
  const review = (id: number, decision: string) =>
    POST(
      new Request("http://localhost/api/leads/review", {
        method: "POST",
        headers: {
          host: "localhost",
          origin: "http://localhost",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          id,
          decision,
          ...(decision === "reject" ? {} : { text: "Propozycja" }),
        }),
      }),
    );
  try {
    const post = parse("https://facebook.com/groups/456/posts/1", {
      description: "Potrzebuję kuchni",
    });
    const lead = await ingest(db, post, "Facebook");
    await db.lead.createMany({
      data: Array.from({ length: 151 }, (_, i) => ({
        ...post,
        url: "https://facebook.com/groups/456/permalink/" + (100 + i) + "/",
        status: "SKIPPED",
        source: "Panel",
        dry: true,
      })),
    });
    const state = await (
      await GET(new Request("http://localhost/api/state"))
    ).json();
    expect(state.facebook.discovery).toEqual(["456"]);
    expect(state.leads.some((l: { id: number }) => l.id === lead.id)).toBe(
      true,
    );
    expect((await review(lead.id, "publish")).ok).toBe(false);
    expect((await review(lead.id, "manual")).ok).toBe(true);
    expect(
      await db.task.findMany({ where: { leadId: lead.id } }),
    ).toMatchObject([{ status: "MANUAL", accountId: null }]);
    const other = await ingest(
      db,
      parse("https://facebook.com/groups/456/posts/2", {
        description: "Zlecę szafę na wymiar",
      }),
      "Facebook",
    );
    expect((await review(other.id, "reject")).ok).toBe(true);
    expect((await ingest(db, parse(other.url), "Facebook")).status).toBe(
      "SKIPPED",
    );
    expect(await db.task.count({ where: { leadId: other.id } })).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
