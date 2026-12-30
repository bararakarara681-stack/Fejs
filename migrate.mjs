import "dotenv/config";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
const file = (process.env.DATABASE_URL || "file:./data/fejs.db").replace(
  /^file:/,
  "",
);
mkdirSync(dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; BEGIN IMMEDIATE");
if (db.prepare("PRAGMA user_version").get().user_version === 0) {
  db.exec(readFileSync("prisma/migrations/001_initial/migration.sql", "utf8"));
  db.exec("PRAGMA user_version=1");
}
if (db.prepare("PRAGMA user_version").get().user_version === 1) {
  db.exec(readFileSync("prisma/migrations/002_evidence/migration.sql", "utf8"));
  db.exec("PRAGMA user_version=2");
}
db.exec("COMMIT");
db.close();
