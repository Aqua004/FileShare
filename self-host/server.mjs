import { createHandler } from "./http.mjs";
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { readFileSync, readdirSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createBackend, settings } from "./backend.mjs";

const { port, origin, bind, tls, check } = settings(process.env);
const backend = createBackend();
const root = fileURLToPath(new URL("../standalone-dist/", import.meta.url));
const files = new Map();
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".txt": "text/plain",
};
for (const name of readdirSync(root, { recursive: true })) {
  const type = types[extname(name)];
  if (type)
    files.set("/" + name.split(sep).join("/"), {
      type,
      data: readFileSync(join(root, name)),
    });
}
files.set("/", files.get("/index.html"));

const handle = createHandler({ origin, check }, backend, files);
const server = tls
  ? https(
      {
        cert: readFileSync(process.env.AIRPARCEL_CERT),
        key: readFileSync(process.env.AIRPARCEL_KEY),
      },
      handle,
    )
  : http(handle);
server.on("close", () => backend.dispose());
server.listen(port, bind, () => console.log("Airparcel is ready at " + origin));
