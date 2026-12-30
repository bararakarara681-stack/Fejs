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
