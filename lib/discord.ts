import type { PrismaClient } from "@prisma/client";
import { parse } from "./core";
import { ingest } from "./queue";
type Message = {
  channelId: string;
  content: string;
  embeds: readonly NonNullable<Parameters<typeof parse>[1]>[];
};
export async function receive(db: PrismaClient, m: Message, channel: string) {
  if (m.channelId !== channel || !m.content.includes("facebook.com/")) return;
  return ingest(db, parse(m.content, m.embeds[0]), "Discord");
}
