import type { BrowserContext } from "patchright";
import { publish, sessionError } from "./facebook";
export type BrowserFactory = (pageId: string) => Promise<BrowserContext>;
type Outcome = { result: string; health?: string; screenshot?: Buffer };
export async function runComment(
  open: BrowserFactory,
  pageId: string,
  comment: Parameters<typeof publish>[1],
  canSend: () => Promise<boolean>,
): Promise<Outcome> {
  const ctx = await open(pageId).catch(() => null);
  if (!ctx) return { result: "BROWSER_UNAVAILABLE" };
  try {
    const page = await ctx.newPage();
    const result = await publish(page, comment, canSend).catch(
      () => "UNKNOWN_DELIVERY",
    );
    const health = await sessionError(page).catch(() => undefined);
    // Do not capture credentials, verification challenges or unrelated destinations.
    const screenshot = await page
      .screenshot({
        type: "jpeg",
        quality: 72,
        timeout: 4000,
        mask:
          health ||
          !["www.facebook.com", "facebook.com"].includes(
            new URL(page.url()).hostname,
          )
            ? [page.locator("body")]
            : [
                page.locator(
                  'input,textarea,iframe,[role="navigation"],[role="complementary"],[contenteditable]',
                ),
              ],
      })
      .catch(() => undefined);
    return { result, health, screenshot };
  } finally {
    await ctx.close().catch(() => {});
  }
}
