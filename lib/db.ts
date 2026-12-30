import { PrismaClient } from "@prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
export function connect(
  url = process.env.DATABASE_URL || "file:./data/fejs.db",
) {
  return new PrismaClient({
    adapter: new PrismaLibSql({ url, timeout: 5000 }),
  });
}
const globalDb = globalThis as typeof globalThis & { fejs?: PrismaClient };
export const db = (globalDb.fejs ??= connect());
