import { chromium } from "patchright";
import { resolve } from "node:path";
import { existsSync } from "node:fs";

export async function openProfile(pageId: string, login = false) {
  if (!/^\d+$/.test(pageId) || pageId !== process.env.FB_PAGE_ID)
    throw Error("Ustaw FB_PAGE_ID na numeryczne ID strony.");
  const executablePath =
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  const context = await chromium.launchPersistentContext(
    resolve("data/facebook", pageId),
    {
      ...(executablePath ? { executablePath } : { channel: "chrome" }),
      viewport: null,
      headless: !login && process.env.FB_HEADLESS === "true",
      acceptDownloads: false,
    },
  );
  context.setDefaultTimeout(10000);
  return context;
}
