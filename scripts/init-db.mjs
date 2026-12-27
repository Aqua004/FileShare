import { readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
const config = "dist/server/wrangler.json";
if (!existsSync(config))
  throw new Error("Run npm run build before initializing local storage.");
function sql(...args) {
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      "./scripts/sites-env.mjs",
      "./node_modules/wrangler/bin/wrangler.js",
      "d1",
      "execute",
      "DB",
      "--local",
      "--config",
      config,
      "--persist-to",
      ".wrangler/state",
      "--json",
      ...args,
    ],
    { encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(run.stderr || run.stdout);
  return JSON.parse(run.stdout)[0].results;
}
const fields = sql("--command", "PRAGMA table_info(rooms)").map(
  (col) => col.name,
);
for (const f of readdirSync("drizzle")
  .filter((f) => f.endsWith(".sql"))
  .sort()) {
  if (f.startsWith("0000_") && fields.length) continue;
  if (f.startsWith("0001_") && fields.includes("mode")) continue;
  if (!/^000[01]_/.test(f)) throw new Error("Review new migration: " + f);
  sql("--file", "drizzle/" + f);
  console.log("Applied", f);
}
console.log("Pairing database ready.");
