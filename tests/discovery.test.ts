import { expect, it, vi, afterEach } from "vitest";
import { qualify, readGroup, scanNext } from "../lib/discovery";
import { chromium } from "patchright";
import { connect } from "../lib/db";
import { execFileSync } from "node:child_process";
import { settings } from "../lib/queue";

it("requires a furniture request, explains priority and excludes sellers", () => {
  expect(qualify("Pilnie SZUKAM stolarza do szafy na wymiar!")).toMatchObject({
    intent: "szukam",
    priority: "pilnie",
  });
  expect(qualify("Kogo polecacie do kuchni?")).toBeTruthy();
  for (const text of [
    "Szukam pracy jako stolarz",
    "Wykonam meble, szukam klientów",
    "Kuchnia już gotowa",
    "Potrzebuję hydraulika",
    "Nie szukam stolarza",
    "Zlecę wykonanie szafy. Nieaktualne",
    "Szukam kucharza",
  ])
    expect(qualify(text)).toBeNull();
});

async function fixture(html: string) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  await ctx.route("**/*", (route) =>
    route.request().url() === "https://www.facebook.com/groups/123/"
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
      : route.abort(),
  );
  return { browser, ctx };
}

it("reads only visible group posts with unambiguous canonical links, never comments", async () => {
  const { browser, ctx } = await fixture(`<main><div role="feed">
    <article><a href="/groups/123/posts/45/?ref=x">1 h</a>
      <div data-ad-preview="message">Szukam stolarza do szafy</div>
      <div role="article"><a href="/groups/123/posts/44/">Komentarz</a>
      <div data-ad-preview="message">Zlecę meble</div></div>
    </article>
    <article><a href="/groups/123/permalink/45/">Kopia</a><div data-ad-preview="message">Kopia</div></article>
    <article><a href="/groups/555/posts/1/">Inna grupa</a><div data-ad-preview="message">Inny post</div></article>
    <article><a href="https://evil.example/?url=https://facebook.com/groups/123/posts/3/">Link</a><div data-ad-preview="message">Obcy</div></article>
    <article hidden><a href="/groups/123/posts/55/">Link</a><div data-ad-preview="message">Ukryty</div></article>
    <article><a href="/groups/123/posts/1/">A</a><a href="/groups/123/posts/2/">B</a><div data-ad-preview="message">Niejednoznaczny</div></article>
    <div><a href="/groups/123/posts/46/">A</a><div data-ad-comet-preview="message">Zlecę wykonanie kuchni</div>
      <div role="article" aria-label="Comment by A"><a href="/groups/123/posts/46/?comment_id=1">B</a>
      <div data-ad-preview="message">Szukam stolarza</div></div></div>
    <div><article aria-label="Komentarz strony ABC"><a href="/groups/123/posts/49/?comment_id=2">C</a>
      <div data-ad-preview="message">Zlecę szafę</div></article></div>
  </div></main>`);
  try {
    expect(await readGroup(await ctx.newPage(), "123")).toEqual({
      posts: [
        {
          url: "https://facebook.com/groups/123/permalink/45/",
          description: "Szukam stolarza do szafy",
        },
        {
          url: "https://facebook.com/groups/123/permalink/46/",
          description: "Zlecę wykonanie kuchni",
        },
      ],
    });
  } finally {
    await browser.close();
  }
});

afterEach(() => vi.unstubAllEnvs());
async function setup() {
  const file = "file:/tmp/discovery-" + crypto.randomUUID() + ".db";
  execFileSync("node", ["migrate.mjs"], {
    env: { ...process.env, DATABASE_URL: file },
  });
  const db = connect(file);
  vi.stubEnv("FB_PAGE_ID", "88");
  vi.stubEnv("FB_GROUP_IDS", "999");
  vi.stubEnv("FB_DISCOVERY_GROUP_IDS", "123");
  vi.stubEnv("DISCORD_ALERT_WEBHOOK_URL", "");
  await settings(db);
  await db.settings.update({
    where: { id: 1 },
    data: { dry: false, provider: "openai" },
  });
  await db.account.create({
    data: { pageId: "88", name: "Firma", tokenName: "META_TOKEN_GROUP" },
  });
  return db;
}

it("saves qualified posts for review with no draft, repeats or delivery before approval", async () => {
  const db = await setup();
  const { browser, ctx } = await fixture(`<div role="feed">
    <article><a href="/groups/123/posts/1/">A</a><div data-ad-preview="message">Pilnie szukam szafy. Kontakt 500 123 456 lub a@example.test</div></article>
    <article><a href="/groups/123/posts/2/">B</a><div data-ad-preview="message">Wykonam kuchnię</div></article>
  </div>`);
  const open = vi.fn(async () => ctx);
  try {
    await scanNext(db, open);
    await scanNext(db, open);
    expect(open).toHaveBeenCalledOnce();
    expect(ctx.pages()).toHaveLength(0);
    expect(await db.lead.findMany({ include: { tasks: true } })).toMatchObject([
      {
        source: "Facebook",
        status: "REVIEW",
        category: "szafy",
        description: "Pilnie szukam szafy. Kontakt [telefon] lub [email]",
        fields: { Priorytet: "pilnie" },
        tasks: [],
      },
    ]);
  } finally {
    await browser.close();
    await db.$disconnect();
  }
}, 15000);

it("stays offline by default, during simulation and pause, and stops the account on a challenge", async () => {
  const db = await setup();
  const { browser, ctx } = await fixture(
    '<iframe src="about:blank#captcha"></iframe>',
  );
  const open = vi.fn(async () => ctx);
  try {
    vi.stubEnv("FB_DISCOVERY_GROUP_IDS", "");
    await scanNext(db, open);
    vi.stubEnv("FB_DISCOVERY_GROUP_IDS", "123");
    for (const flags of [
      { dry: true, paused: false },
      { dry: false, paused: true },
    ]) {
      await db.settings.update({ where: { id: 1 }, data: flags });
      await scanNext(db, open);
    }
    expect(open).not.toHaveBeenCalled();
    await db.settings.update({ where: { id: 1 }, data: { paused: false } });
    await scanNext(db, open);
    expect(await db.account.findFirst()).toMatchObject({
      active: false,
      health: "CHECKPOINT",
    });
    expect(await db.lead.count()).toBe(0);
  } finally {
    await browser.close();
    await db.$disconnect();
  }
}, 15000);
