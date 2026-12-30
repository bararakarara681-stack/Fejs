import type { Page } from "patchright";

type Comment = { url: string; text: string; name: string };

function samePost(page: Page, url: string) {
  const actual = new URL(page.url());
  const normalized = (u: URL) =>
    u.pathname.replace("/posts/", "/permalink/").replace(/\/$/, "");
  return (
    ["https://facebook.com", "https://www.facebook.com"].includes(
      actual.origin,
    ) && normalized(actual) === normalized(new URL(url))
  );
}

async function sessionError(page: Page) {
  const path = new URL(page.url()).pathname;
  if (
    /^\/(checkpoint|two_step_verification|auth_platform)\b/.test(path) ||
    (await page.locator('iframe[src*="captcha"]:visible').count())
  )
    return "CHECKPOINT";
  if (
    /^\/login\b/.test(path) ||
    (await page.locator('input[type="password"]:visible').count())
  )
    return "SESSION_EXPIRED";
}

export async function publish(
  page: Page,
  { url, text, name }: Comment,
  canSend: () => Promise<boolean>,
) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
  const stopped = await sessionError(page);
  if (stopped) return stopped;
  if (!samePost(page, url)) return "MANUAL";
  await page
    .getByRole("textbox", {
      name: /^(Komentujesz jako|Skomentuj jako|Dodaj komentarz jako|Napisz komentarz jako|Comment as|Write a comment as)\s/i,
    })
    .first()
    .waitFor({ state: "visible", timeout: 10000 })
    .catch(() => {});
  const surface = page.locator('[role="dialog"]:visible').last();
  const root = (await surface.count()) ? surface : page.getByRole("main");
  const escaped = name.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
  const editor = root.getByRole("textbox", {
    name: new RegExp(
      "^(?:Komentujesz jako|Skomentuj jako|Dodaj komentarz jako|Napisz komentarz jako|Comment as|Write a comment as)\\s+" +
        escaped +
        "[.…]*$",
      "i",
    ),
  });

  const blocked = await sessionError(page);
  if (blocked) return blocked;
  if ((await editor.count()) !== 1 || !(await editor.isEditable()))
    return "MANUAL";
  const posted = page
    .getByText(text, { exact: true })
    .and(
      page.locator(
        ":not([contenteditable=true]):not([contenteditable=true] *)",
      ),
    );
  if (await posted.count()) return "DUPLICATE_COMMENT";
  await editor.fill(text);
  if (!samePost(page, url)) return "MANUAL";
  if (!(await canSend())) {
    await editor.clear();
    return "INTERRUPTED";
  }
  if (!samePost(page, url) || (await posted.count())) return "MANUAL";
  await editor.press("Enter");
  await posted.first().waitFor({ state: "visible", timeout: 12000 });
  // An optimistic DOM update is not evidence that the site persisted the reply.
  await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
  if (!samePost(page, url) || (await sessionError(page)))
    return "UNKNOWN_DELIVERY";
  return await posted
    .first()
    .waitFor({ state: "visible", timeout: 10000 })
    .then(
      () => "SENT",
      () => "UNKNOWN_DELIVERY",
    );
}

export function groupPage(key: string) {
  const groups = groupIds();
  const id = process.env.FB_PAGE_ID;
  return id && /^\d+$/.test(id) && groups.some((g) => key === "groups/" + g)
    ? id
    : null;
}
export function groupIds() {
  return (process.env.FB_GROUP_IDS || "")
    .split(",")
    .map((g) => g.trim().toLowerCase())
    .filter((g) => /^[\w.-]+$/.test(g));
}
