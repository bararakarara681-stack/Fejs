import { applyImport, proxyFor } from "./session";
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
      proxy: await proxyFor(pageId),
      viewport: null,
      headless: !login && process.env.FB_HEADLESS === "true",
      acceptDownloads: false,
    },
  );
  context.setDefaultTimeout(10000);
  try {
    await applyImport(pageId, async (list) => {
      await context.clearCookies({ domain: /^\.?(www\.)?facebook\.com$/ });
      await context.addCookies(list);
    });
    return context;
  } catch {
    await context.close();
    throw Error(
      "Nie udało się zastosować sesji. Sprawdź daty ważności i ponów import.",
    );
  }
}
