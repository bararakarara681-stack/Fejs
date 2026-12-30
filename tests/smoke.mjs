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
    .fill("https://facebook.com/groups/123/permalink/" + Date.now() + "/");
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
  console.log("Smoke passed");
} finally {
  await browser.close();
}
