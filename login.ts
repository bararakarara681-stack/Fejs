import "dotenv/config";
import { openProfile } from "./lib/browser";
import { createInterface } from "node:readline/promises";

async function login() {
  const ctx = await openProfile(process.env.FB_PAGE_ID || "", true);
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto("https://www.facebook.com/", {
      waitUntil: "domcontentloaded",
    });
    await terminal.question(
      "Zaloguj się w oknie przeglądarki i przełącz na stronę firmową. Naciśnij Enter tutaj, aby zamknąć profil. ",
    );
  } finally {
    terminal.close();
    await ctx.close();
  }
}
login().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
