import type { Page } from "patchright";
import { parse } from "./core";
import type { PrismaClient } from "@prisma/client";
import type { BrowserFactory } from "./comment-runner";
import { settings, ingest, log, alertAccount } from "./queue";
import { configuredPage, discoveryGroups, sessionError } from "./facebook";

// Match whole Polish words, including common spellings without diacritics.
export function qualify(description: string) {
  const text =
    " " +
    description
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/ł/g, "l")
      .replace(/[^a-z0-9]+/g, " ") +
    " ";
  if (
    / (?:nie szukam|szukam pracy|szukam klientow|wykonam|oferuje|polecam|nieaktualne|sprzedam|zatrudnie) /.test(
      text,
    )
  )
    return null;
  const topic = text.match(
    / (mebl[a-z]*|stolarz[a-z]*|szaf[a-z]*|kuchni[a-z]*|garderob[a-z]*|zabudow[a-z]*) /,
  )?.[1];
  const intent = text.match(
    / (szukam[y]?|poszukuje(?:my)?|potrzebuje(?:my)?|zlece|kogo polecacie|kto (?:zrobi|wykona|poleci)|poprosze o wycene|prosze o wycene) /,
  )?.[1];
  if (!topic || !intent) return null;
  const priority = text.match(/ (pilnie|na juz|budzet|jak najszybciej) /)?.[1];
  return { topic, intent, priority };
}

type Post = { url: string; description: string };
type Feed = { posts: Post[] } | { error: string };
export async function readGroup(page: Page, group: string): Promise<Feed> {
  if (!/^[\w-]+(?:\.[\w-]+)*$/.test(group)) return { error: "INVALID_GROUP" };
  const url = "https://www.facebook.com/groups/" + group + "/";
  const response = await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 25000,
  });
  const message =
    '[data-ad-preview="message"], [data-ad-comet-preview="message"]';
  const feed = page.getByRole("feed");
  const join = page.getByRole("button", {
    name: /^(dołącz do grupy|join group)$/i,
  });
  const blocked = await sessionError(page);
  if (blocked) return { error: blocked };
  if (!response?.ok()) return { error: "HTTP_" + response?.status() };
  await feed
    .locator(message)
    .or(join)
    .or(page.locator('input[type="password"],iframe[src*="captcha"]'))
    .first()
    .waitFor({ state: "visible", timeout: 8000 })
    .catch(() => {});
  const stopped = await sessionError(page);
  if (stopped) return { error: stopped };
  const actual = new URL(page.url());
  if (
    !["https://www.facebook.com", "https://facebook.com"].includes(
      actual.origin,
    ) ||
    actual.pathname.toLowerCase().replace(/\/$/, "") !== "/groups/" + group
  )
    return { error: "REDIRECT" };
  if (await join.first().isVisible()) return { error: "NOT_A_MEMBER" };
  if ((await feed.count()) !== 1) return { error: "FEED_UNAVAILABLE" };

  const cards = await feed.locator(":scope > *:visible").evaluateAll(
    (nodes, selector) =>
      nodes.slice(0, 20).flatMap((node) => {
        const articles = "article,[role=article]";
        // Feed items can be unlabelled containers with nested comment articles.
        const hasBody = Array.from(node.querySelectorAll(selector)).some(
          (el) => !el.closest(articles),
        );
        const root =
          node.matches(articles) || hasBody
            ? node
            : (node.querySelector(articles) ?? node);
        if (
          /^(comment|komentarz|reply|odpowiedź)/i.test(
            root.getAttribute("aria-label") ?? "",
          )
        )
          return [];
        const messages = Array.from(
          root.querySelectorAll<HTMLElement>(selector),
        ).filter(
          (el) =>
            (el.closest(articles) ?? node) === root &&
            el.checkVisibility({ visibilityProperty: true }),
        );
        if (messages.length !== 1) return [];
        const links = Array.from(
          root.querySelectorAll<HTMLAnchorElement>("a[href]"),
        )
          .filter(
            (a) =>
              (a.closest(articles) ?? node) === root &&
              !messages[0].contains(a) &&
              a.checkVisibility({ visibilityProperty: true }),
          )
          .map((a) => a.href);
        return [
          { links, description: messages[0].innerText.trim().slice(0, 5000) },
        ];
      }),
    message,
  );
  const posts = new Map<string, Post>();
  for (const { links, description } of cards) {
    const urls = new Set<string>();
    for (const href of links) {
      if (
        !/^https:\/\/(?:(?:www|m)\.)?facebook\.com\/groups\/[\w.-]+\/(?:posts|permalink)\/\d+\/?(?:[?#].*)?$/i.test(
          href,
        )
      )
        continue;
      const params = new URL(href).searchParams;
      if (params.has("comment_id") || params.has("reply_comment_id")) continue;
      const post = parse(href);
      if (post.groupKey === "groups/" + group) urls.add(post.url);
    }
    const [url] = urls;
    if (description && urls.size === 1 && !posts.has(url))
      posts.set(url, { url, description });
  }
  return posts.size
    ? { posts: [...posts.values()] }
    : { error: "FEED_UNAVAILABLE" };
}

// Reduce incidental contact data before persistence. This is not anonymisation.
function redact(description: string) {
  return description
    .replace(/[\w.%+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,63}\b/gi, "[email]")
    .replace(/(?<!\d)(?:\+?48[ .-]?)?(?:\d[ .-]?){8}\d(?!\d)/g, "[telefon]");
}

export async function scanNext(db: PrismaClient, open: BrowserFactory) {
  const pageId = configuredPage(),
    groups = discoveryGroups();
  if (!pageId || !groups.length) return;
  const enabled = async () => {
    const s = await settings(db);
    if (s.paused || s.dry) return null;
    return db.account.findFirst({ where: { pageId, active: true } });
  };
  const account = await enabled();
  if (!account) return;
  // A single worker owns this profile. Keep the rotation across restarts.
  const prefix = "DISCOVERY_START · ";
  const last = await db.log.findFirst({
    where: { accountId: account.id, event: { startsWith: prefix } },
    orderBy: { id: "desc" },
  });
  if (last && Date.now() - last.createdAt.getTime() < 900000) return;
  const previous = last?.event.slice(prefix.length) ?? "";
  const group = groups[(groups.indexOf(previous) + 1) % groups.length];
  await log(db, prefix + group, undefined, account.id);
  const ctx = await open(pageId).catch(() => null);
  if (!ctx)
    return log(
      db,
      "DISCOVERY_BROWSER_UNAVAILABLE",
      undefined,
      account.id,
      "ERROR",
    );
  let feed: Feed;
  try {
    feed = await readGroup(await ctx.newPage(), group);
  } catch {
    feed = { error: "READ_FAILED" };
  } finally {
    await ctx.close().catch(() => {});
  }
  if ("error" in feed) {
    if (["SESSION_EXPIRED", "CHECKPOINT", "HTTP_429"].includes(feed.error)) {
      await db.account.update({
        where: { id: account.id },
        data: { active: false, health: feed.error },
      });
      await alertAccount(db, account.id, feed.error);
    }
    await log(
      db,
      "DISCOVERY · " + group + " · " + feed.error,
      undefined,
      account.id,
      "ERROR",
    );
    return;
  }
  let matches = 0;
  for (const { url, description } of feed.posts) {
    const hit = qualify(description);
    if (!hit) continue;
    if (!(await enabled())) break;
    matches++;
    const input = parse(url, {
      description: redact(description),
      fields: [
        { name: "Intencja", value: hit.intent },
        { name: "Temat", value: hit.topic },
        ...(hit.priority ? [{ name: "Priorytet", value: hit.priority }] : []),
      ],
    });
    await ingest(db, input, "Facebook");
  }
  await log(
    db,
    "DISCOVERY · " +
      group +
      " · dopasowania " +
      matches +
      "/" +
      feed.posts.length,
    undefined,
    account.id,
  );
}
