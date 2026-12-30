import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  unlink,
  access,
} from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { BrowserContext } from "patchright";

const cookie = z
  .object({
    name: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
    value: z.string().max(4096),
    domain: z.string().regex(/^\.?(?:www\.)?facebook\.com$/),
    path: z.literal("/").default("/"),
    secure: z.boolean().default(true),
    httpOnly: z.boolean().default(true),
    expires: z.number().optional(),
    expirationDate: z.number().optional(),
    sameSite: z.string().nullish(),
  })
  .transform(({ expirationDate, sameSite, expires, ...c }) => {
    const expiry = expires ?? expirationDate;
    const policy = sameSite?.toLowerCase();
    return {
      ...c,
      secure: true,
      expires: expiry,
      sameSite:
        policy === "strict"
          ? ("Strict" as const)
          : policy === "lax"
            ? ("Lax" as const)
            : ("None" as const),
    };
  });
const cookies = z.array(cookie).min(1).max(100);
const proxyName = z.string().regex(/^FB_PROXY_[A-Z0-9_]{1,50}$/);
const config = z
  .object({
    cookies: cookies.nullable().optional(),
    proxy: proxyName.nullable().optional(),
  })
  .strict();
function directory(pageId: string) {
  if (!/^\d{1,30}$/.test(pageId)) throw Error("Invalid page ID");
  return join(process.env.FB_SETTINGS_DIR || "data/browser-settings", pageId);
}
function proxyOptions(name: string) {
  const url = new URL(process.env[proxyName.parse(name)] || "");
  if (
    !["http:", "https:", "socks5:"].includes(url.protocol) ||
    !url.hostname ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw Error("Invalid proxy");
  if (url.protocol === "socks5:" && (url.username || url.password))
    throw Error("Unsupported SOCKS authentication");
  return {
    server: url.protocol + "//" + url.host,
    username: decodeURIComponent(url.username) || undefined,
    password: decodeURIComponent(url.password) || undefined,
  };
}
async function readOptional(file: string) {
  try {
    return await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
async function save(dir: string, file: string, value: string) {
  const temp = join(dir, randomUUID());
  await writeFile(temp, value, { mode: 0o600, flag: "wx" });
  await rename(temp, join(dir, file));
}
export async function configureSession(pageId: string, raw: unknown) {
  const input = config.parse(raw);
  if (
    input.cookies?.some(
      (c) =>
        c.expires !== undefined &&
        c.expires !== -1 &&
        c.expires <= Date.now() / 1000,
    )
  )
    throw Error("Expired cookie");
  if (input.proxy) proxyOptions(input.proxy);
  const dir = directory(pageId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (input.proxy !== undefined) await save(dir, "proxy", input.proxy || "");
  if (input.cookies === null)
    await unlink(join(dir, "pending.json")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  if (input.cookies)
    await save(dir, "pending.json", JSON.stringify(input.cookies));
}
export async function sessionStatus(pageId: string) {
  const dir = directory(pageId);
  const pending = await access(join(dir, "pending.json")).then(
    () => true,
    () => false,
  );
  return { pending, proxy: (await readOptional(join(dir, "proxy"))) || null };
}
export async function proxyFor(pageId: string) {
  const { proxy } = await sessionStatus(pageId);
  return proxy ? proxyOptions(proxy) : undefined;
}
export async function applyImport(
  pageId: string,
  apply: BrowserContext["addCookies"],
) {
  const dir = directory(pageId);
  const claimed = join(dir, randomUUID());
  try {
    await rename(join(dir, "pending.json"), claimed);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
  try {
    const list = cookies.parse(JSON.parse(await readFile(claimed, "utf8")));
    if (
      list.some(
        (c) =>
          c.expires !== undefined &&
          c.expires !== -1 &&
          c.expires <= Date.now() / 1000,
      )
    )
      throw Error("Expired cookie");
    await apply(list);
  } finally {
    await unlink(claimed);
  }
}
