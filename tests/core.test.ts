import { it, expect, vi } from "vitest";
import { parse, similar, filter, generate } from "../lib/core";
export const url =
  "https://facebook.com/groups/1153719531957523/permalink/2132182464111220/";
const lead = parse(url + "?__cft__=x", {
  title: "Pewny lead: Pakiet szaf",
  description: "Szafy do domu, zaoblenia obowiązkowe",
  fields: [
    { name: "Sugerowana wycena dla klienta", value: "28 100–72 000 zł" },
    { name: "Odległość", value: "175 km od Radomska" },
    { name: "Lokalizacja", value: "Mroków" },
  ],
});
it("reads Discord ranges and canonical URL", () =>
  expect(lead).toMatchObject({
    url,
    km: 175,
    min: 28100,
    max: 72000,
    location: "Mroków",
    category: "szafy",
  }));
it("compares copies without timestamps", () =>
  expect(
    similar(lead.description + " 09:23", lead.description + " 09:30"),
  ).toBe(true));
it("rejects spoofed links", () =>
  expect(() => parse(url.replace(".com", ".com.evil"))).toThrow());
it("filters known values only", () => {
  expect(filter(lead, { maxKm: 100 })).toBe("DISTANCE");
  expect(filter(parse(url), { maxKm: 100, minPrice: 5000 })).toBeNull();
});
it("local response includes rounding requirement", async () =>
  expect((await generate(lead, "", "local", "")).comment).toContain("zaoblen"));
it("rejects unsafe model output", async () => {
  vi.stubEnv("AI_API_KEY", "fake");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({ comment: "Cena 100 zł", dm: "Jutro" }),
            },
          },
        ],
      }),
    ),
  );
  try {
    await expect(generate(lead, "", "openai", "")).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("rejects promises written in words", async () => {
  vi.stubEnv("AI_API_KEY", "fake");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                comment: "Wykonamy w maju za pięć tysięcy",
                dm: "Zapraszamy",
              }),
            },
          },
        ],
      }),
    ),
  );
  try {
    await expect(generate(lead, "", "openai", "")).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
