import type { Lead, Task, Account } from "@prisma/client";
type Job = Pick<Task, "kind" | "text"> & {
  lead: Pick<Lead, "url" | "groupKey" | "recipient" | "inboundAt">;
  account: Pick<Account, "pageId" | "tokenName"> | null;
};
export async function deliver({ kind, lead, account, text }: Job) {
  const dm = kind === "DM";
  if (
    dm &&
    (!lead.recipient ||
      !lead.inboundAt ||
      lead.inboundAt.getTime() > Date.now() ||
      Date.now() - lead.inboundAt.getTime() >= 86400000)
  )
    return "DM_BLOCKED";
  if (!account || (!dm && lead.groupKey !== account.pageId)) return "MANUAL";
  const token = process.env[account.tokenName];
  if (!token) return "TOKEN_MISSING";
  const path = dm
    ? account.pageId + "/messages"
    : account.pageId + "_" + lead.url.split("/").at(-2) + "/comments";
  const body = dm
    ? {
        recipient: { id: lead.recipient },
        messaging_type: "RESPONSE",
        message: { text },
      }
    : { message: text };
  const res = await fetch(
    "https://graph.facebook.com/" +
      (process.env.META_GRAPH_VERSION || "v25.0") +
      "/" +
      path,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    },
  );
  const result = await res.json();
  if (result.error?.code === 190) return "SESSION_EXPIRED";
  if (dm && result.error?.code === 551) return "DM_BLOCKED";
  return res.ok && (dm ? result.message_id : result.id) ? "SENT" : "FAILED";
}
