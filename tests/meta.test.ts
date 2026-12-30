import { it, expect, vi } from "vitest";
import { deliver } from "../lib/meta";
const job = {
  kind: "COMMENT",
  text: "Proportio Studio",
  lead: {
    groupKey: "groups/1",
    url: "https://facebook.com/groups/1/permalink/2/",
    recipient: null,
    inboundAt: null,
  },
  account: { pageId: "123", tokenName: "META_TOKEN_TEST" },
};
it("does not publish into groups", async () =>
  expect(await deliver(job)).toBe("MANUAL"));
it("does not initiate DM", async () =>
  expect(await deliver({ ...job, kind: "DM" })).toBe("DM_BLOCKED"));
it("uses page access only for matching posts", async () => {
  vi.stubEnv("META_TOKEN_TEST", "fake");
  const mock = vi.fn(async () => Response.json({ id: "123_22" }));
  vi.stubGlobal("fetch", mock);
  try {
    expect(
      await deliver({
        ...job,
        lead: {
          ...job.lead,
          groupKey: "123",
          url: "https://facebook.com/123/posts/22/",
        },
      }),
    ).toBe("SENT");
    expect(mock).toHaveBeenCalledWith(
      expect.stringContaining("/123_22/comments"),
      expect.anything(),
    );
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("reports token expiration and only replies in an open conversation", async () => {
  vi.stubEnv("META_TOKEN_TEST", "fake");
  const mock = vi.fn(async () =>
    Response.json({ error: { code: 190 } }, { status: 401 }),
  );
  vi.stubGlobal("fetch", mock);
  try {
    const lead = { ...job.lead, recipient: "234", inboundAt: new Date(1) };
    expect(await deliver({ ...job, kind: "DM", lead })).toBe("DM_BLOCKED");
    expect(mock).not.toHaveBeenCalled();
    expect(
      await deliver({
        ...job,
        kind: "DM",
        lead: { ...lead, inboundAt: new Date() },
      }),
    ).toBe("SESSION_EXPIRED");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
