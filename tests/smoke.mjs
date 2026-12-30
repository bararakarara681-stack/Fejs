import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(6000);
  page.on("pageerror", console.error);
  await page.goto(process.env.SMOKE_URL || "http://127.0.0.1:3100");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await page.getByText("Kolejka zadań").first().waitFor();
  await page.screenshot({ path: "/tmp/fejs-home.png" });
  await click("Dodaj lead");
  await page
    .locator("[name=url]")
    .fill("https://facebook.com/groups/" + Date.now() + "/permalink/123/");
  await page
    .locator("textarea[name=description]")
    .fill("Duże szafy z zaobleniami do domu w Mrokowie");
  await page.locator("form button[type=submit]").first().click();
  await page
    .getByText(/Chętnie omówimy/)
    .first()
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of [
    "Konta",
    "Galeria",
    "Reguły i AI",
    "Logi",
    "Przegląd",
    "Leady",
  ]) {
    await click(name);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name,
    );
  }
  await page.screenshot({ path: "/tmp/fejs-mobile.png" });
  // Synthetic review only. Never send a publication request to the server.
  const snapshot = await (
    await page.request.get(new URL("/api/state", page.url()).href)
  ).json();
  const review = {
    ...snapshot.leads[0],
    source: "Facebook",
    groupKey: "groups/123",
    dry: false,
    status: "REVIEW",
    tasks: [],
    id: 999,
    fields: { Priorytet: "pilnie" },
  };
  snapshot.leads = [review];
  snapshot.settings.dry = false;
  snapshot.facebook = { groups: ["123"], discovery: ["123"], pageId: "88" };
  snapshot.accounts = [{ pageId: "88", name: "Firma", active: true }];
  await page.route("**/api/state", (r) => r.fulfill({ json: snapshot }));
  await page.route("**/api/leads/review", (r) =>
    r.fulfill({ json: { ok: true } }),
  );
  await page.reload();
  await click("Do oceny (1)");
  await page.locator("summary").filter({ hasText: "#999" }).click();
  await page.getByLabel("Treść komentarza").fill("Czy mają Państwo wymiary?");
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  page.once("dialog", (dialog) => dialog.accept());
  const pending = page.waitForRequest("**/api/leads/review");
  await click("Zatwierdź publikację");
  assert.deepEqual((await pending).postDataJSON(), {
    id: 999,
    decision: "publish",
    text: "Czy mają Państwo wymiary?",
  });
  console.log("Smoke passed");
} finally {
  await browser.close();
}
