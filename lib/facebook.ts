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

export async function sessionError(page: Page) {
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
  const prefix =
    "^(?:Komentujesz jako|Skomentuj jako|Dodaj komentarz jako|Napisz komentarz jako|Comment as|Write a comment as)\\s+";
  const join = page.getByRole("button", {
    name: /^(dołącz do grupy|join group)$/i,
  });
  await page
    .getByRole("textbox", { name: new RegExp(prefix, "i") })
    .or(join)
    .first()
    .waitFor({ state: "visible", timeout: 10000 })
    .catch(() => {});
  const surface = page.locator('[role="dialog"]:visible').last();
  const root = (await surface.count()) ? surface : page.getByRole("main");
  const escaped = name.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
  const editor = root.getByRole("textbox", {
    name: new RegExp(prefix + escaped + "[.…]*$", "i"),
  });

  const blocked = await sessionError(page);
  if (blocked) return blocked;
  if (await join.first().isVisible()) return "NOT_A_MEMBER";
  if ((await editor.count()) !== 1 || !(await editor.isEditable()))
    return "MANUAL";
  // Scope evidence to comments attributed to this actor inside the active post.
  const label = new RegExp(
    "^(?:Comment by|Komentarz(?: użytkownika| strony)?|Komentuje)\\s+" +
      escaped +
      "(?:$|[,·])",
    "i",
  );
  const own = root
    .getByRole("article", { name: label })
    .or(
      root
        .getByRole("article")
        .filter({ has: page.getByRole("link", { name, exact: true }) }),
    );
  const posted = own
    .getByText(text, { exact: true })
    .or(root.getByText(text, { exact: true }).and(own));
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
  const id = configuredPage();
  return id && groups.some((g) => key === "groups/" + g) ? id : null;
}
export function groupIds() {
  return (process.env.FB_GROUP_IDS || "")
    .split(",")
    .map((g) => g.trim().toLowerCase())
    .filter((g) => /^[\w.-]+$/.test(g));
}

export function configuredPage() {
  const id = process.env.FB_PAGE_ID;
  return id && /^\d{1,30}$/.test(id) ? id : null;
}

// Reading a feed and publishing a comment are independent permissions.
export function discoveryGroups() {
  return [
    ...new Set(
      (process.env.FB_DISCOVERY_GROUP_IDS || "")
        .split(",")
        .map((g) => g.trim().toLowerCase())
        .filter((g) => /^[\w-]+(?:\.[\w-]+)*$/.test(g)),
    ),
  ];
}
