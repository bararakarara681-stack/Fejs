import { chromium, type BrowserContext, type Browser } from "patchright";
import { afterEach, beforeEach, it, expect } from "vitest";
import { publish } from "../lib/facebook";
const url = "https://www.facebook.com/groups/123/permalink/789/";
const text = "Proportio Studio — chętnie pomożemy!";
const name = "Proportio Studio";
let browser: Browser;
let ctx: BrowserContext;
let content: string;
beforeEach(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  ctx = await browser.newContext({ serviceWorkers: "block" });
  content =
    '<main role="main"><div role="textbox" aria-label="Komentujesz jako Proportio Studio" contenteditable="true"></div></main>';
  await ctx.route("**/*", async (r) => {
    if (r.request().url() !== url) return r.abort();
    await r.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        content +
        `<script>
if(localStorage.getItem('saved')&&document.querySelector('main')){
const saved=document.createElement('article')
saved.setAttribute("aria-label","Comment by Proportio Studio")
saved.textContent=localStorage.getItem('saved')
document.querySelector('main').append(saved)
}
document.addEventListener('keydown',e=>{
if(e.key!=='Enter')return
e.preventDefault()
const comment=document.createElement('article')
comment.setAttribute('role','article')
comment.setAttribute('aria-label','Komentarz użytkownika Proportio Studio')
comment.textContent=e.target.textContent
localStorage.setItem('saved',comment.textContent)
e.target.textContent=''
document.querySelector('main').append(comment)
})
</script>`,
    });
  });
});
afterEach(async () => {
  await browser?.close();
});
it("posts exactly one comment on the specified group permalink", async () => {
  const page = await ctx.newPage();
  const result = await publish(page, { url, text, name }, async () => true);
  expect(result).toBe("SENT");
  expect(await page.getByRole("article").allTextContents()).toEqual([text]);
});
it("avoids a second publication when the reply is already visible", async () => {
  content = content.replace(
    "</main>",
    '<article role="article" aria-label="Comment by Proportio Studio">' +
      text +
      "</article></main>",
  );
  const page = await ctx.newPage();
  expect(await publish(page, { url, text, name }, async () => true)).toBe(
    "DUPLICATE_COMMENT",
  );
  expect(await page.getByRole("article").count()).toBe(1);
});
it("stops at a login screen", async () => {
  content = '<input type="password" name="pass">';
  const page = await ctx.newPage();
  expect(await publish(page, { url, text, name }, async () => true)).toBe(
    "SESSION_EXPIRED",
  );
});
it("routes only configured groups and pauses the account at a checkpoint", async () => {
  const { connect } = await import("../lib/db");
  const { settings, ingest, tick } = await import("../lib/queue");
  const { parse } = await import("../lib/core");
  const { execFileSync } = await import("node:child_process");
  const { vi } = await import("vitest");
  const file = "file:/tmp/fejs-groups-" + crypto.randomUUID() + ".db";
  execFileSync("node", ["migrate.mjs"], {
    env: { ...process.env, DATABASE_URL: file },
  });
  const db = connect(file);
  vi.stubEnv("FB_GROUP_IDS", "123");
  vi.stubEnv("FB_PAGE_ID", "88");
  vi.stubEnv("DISCORD_ALERT_WEBHOOK_URL", "");
  try {
    await settings(db);
    await db.settings.update({
      where: { id: 1 },
      data: { dry: false, provider: "local" },
    });
    await db.account.create({
      data: { name, pageId: "88", tokenName: "META_TOKEN_GROUP" },
    });
    const other = await ingest(db, parse(url.replace("123", "333")), "Discord");
    const browser = vi.fn(async () => ctx);
    await tick(db, browser);
    expect(browser).not.toHaveBeenCalled();
    expect(
      (
        await db.task.findFirstOrThrow({
          where: { leadId: other.id, kind: "COMMENT" },
        })
      ).status,
    ).toBe("MANUAL");
    const lead = await ingest(db, parse(url), "Discord");
    content = '<iframe src="about:blank#captcha"></iframe>';
    await tick(db, browser);
    expect(browser).toHaveBeenCalledOnce();
    expect(await db.evidence.count()).toBe(1);
    expect(
      (
        await db.task.findFirstOrThrow({
          where: { leadId: lead.id, kind: "COMMENT" },
        })
      ).reason,
    ).toBe("CHECKPOINT");
    expect(await db.account.findFirst()).toMatchObject({
      active: false,
      health: "CHECKPOINT",
    });
  } finally {
    await db.$disconnect();
    vi.unstubAllEnvs();
  }
}, 15000);
it("does not count an optimistic comment that disappears after reload", async () => {
  const page = await ctx.newPage();
  page.on("load", () => {
    content = '<input type="password">';
  });
  expect(await publish(page, { url, text, name }, async () => true)).toBe(
    "UNKNOWN_DELIVERY",
  );
});
it("stops without leaving a draft when the operator pauses before submission", async () => {
  const page = await ctx.newPage();
  const result = await publish(page, { url, text, name }, async () => false);
  expect(result).toBe("INTERRUPTED");
  expect(await page.getByRole("textbox").textContent()).toBe("");
  expect(await page.getByRole("article").count()).toBe(0);
});
it("refuses to type as a different profile", async () => {
  content = content.replace("Proportio Studio", "Inne konto");
  const page = await ctx.newPage();
  expect(await publish(page, { url, text, name }, async () => true)).toBe(
    "MANUAL",
  );
  expect(await page.getByRole("textbox").textContent()).toBe("");
});
it("skips a private group when Facebook offers to join", async () => {
  content = "<main><button>Dołącz do grupy</button></main>";
  expect(
    await publish(await ctx.newPage(), { url, text, name }, async () => true),
  ).toBe("NOT_A_MEMBER");
});
it("preserves unknown delivery and exposes a session failure after submitting", async () => {
  const { runComment } = await import("../lib/comment-runner");
  ctx.once("page", (p) => {
    p.once("domcontentloaded", () => {
      content = '<input type="password">';
    });
  });
  const state = await runComment(
    async () => ctx,
    "88",
    { url, text, name },
    async () => true,
  );
  expect(state).toMatchObject({
    result: "UNKNOWN_DELIVERY",
    health: "SESSION_EXPIRED",
  });
  expect(state.screenshot?.length).toBeGreaterThan(100);
});
it("does not attribute identical text from another author to the company", async () => {
  content = content.replace(
    "</main>",
    '<article aria-label="Comment by Adam">' + text + "</article></main>",
  );
  const page = await ctx.newPage();
  expect(await publish(page, { url, text, name }, async () => true)).toBe(
    "SENT",
  );
});
