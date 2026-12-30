import { it, expect, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import {
  configureSession,
  sessionStatus,
  applyImport,
  proxyFor,
} from "../lib/session";
it("limits imports to Facebook, does not return credentials, and consumes the import once", async () => {
  vi.stubEnv("FB_SETTINGS_DIR", await mkdtemp("/tmp/fejs-test-session-"));
  vi.stubEnv("FB_PROXY_OFFICE", "https://user:pass@proxy.example.org:8080");
  try {
    const sample = {
      name: "example",
      value: "fixture-only",
      domain: ".facebook.com",
      path: "/",
    };
    await expect(
      configureSession("22", {
        cookies: [{ ...sample, domain: "other.test" }],
      }),
    ).rejects.toThrow();
    await expect(
      configureSession("22", { proxy: "API_KEY" }),
    ).rejects.toThrow();
    await configureSession("22", {
      cookies: [sample],
      proxy: "FB_PROXY_OFFICE",
    });
    expect(await sessionStatus("22")).toEqual({
      pending: true,
      proxy: "FB_PROXY_OFFICE",
    });
    expect(await sessionStatus("33")).toEqual({ pending: false, proxy: null });
    expect(await proxyFor("22")).toMatchObject({
      server: "https://proxy.example.org:8080",
      username: "user",
      password: "pass",
    });
    const apply = vi.fn(async () => {});
    await applyImport("22", apply);
    await applyImport("22", apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledWith([expect.objectContaining(sample)]);
    expect((await sessionStatus("22")).pending).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
