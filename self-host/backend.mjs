// Small, single-process adapter for the same pairing and relay handlers used
// by the Worker. No device credentials or file contents are written to disk.
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { signal } from "../lib/rooms.ts";
import { mailbox } from "../lib/mailbox.ts";

export function createBackend() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const store = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            first: () => stmt.get(...args),
            all: () => ({ results: stmt.all(...args) }),
            run: () => ({ meta: stmt.run(...args) }),
          };
        },
      };
    },
  };
  const frames = new Map();
  let used = 0;
  function remove(key) {
    const previous = frames.get(key);
    if (previous) {
      used -= previous.byteLength;
      frames.delete(key);
    }
  }
  const bucket = {
    put(key, bytes) {
      if (
        used + bytes.byteLength - (frames.get(key)?.byteLength ?? 0) >
        64 * 1024 * 1024
      )
        throw new RangeError("Relay busy");
      remove(key);
      used += bytes.byteLength;
      frames.set(key, bytes);
    },
    get: (key) => (frames.has(key) ? { body: frames.get(key) } : null),
    list: ({ prefix }) => ({
      objects: [...frames.keys()]
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key })),
    }),
    delete(keys) {
      for (const key of [keys].flat()) remove(key);
    },
  };
  function sweep() {
    for (const { host } of db
      .prepare("DELETE FROM rooms WHERE expires<=? RETURNING host")
      .all(Date.now())) {
      for (const key of frames.keys())
        if (key.startsWith(host + "/")) remove(key);
    }
  }
  const cleanup = setInterval(sweep, 60000);
  cleanup.unref();
  return {
    dispose() {
      clearInterval(cleanup);
      db.close();
      frames.clear();
    },
    async api(req) {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const { pathname } = new URL(req.url);
      if (pathname === "/api/pair")
        return signal(req, store, "private", Date.now(), bucket);
      if (pathname === "/api/frames") {
        try {
          return await mailbox(req, store, bucket, "private");
        } catch (e) {
          if (e instanceof RangeError)
            return new Response(null, { status: 503 });
          throw e;
        }
      }
      return new Response(null, { status: 404 });
    },
  };
}

export function settings(env) {
  const port = Number(env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  const url = new URL(env.AIRPARCEL_ORIGIN || "http://localhost:" + port);
  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error("Use a bare origin with no path or credentials.");
  const password = env.AIRPARCEL_PASSWORD;
  const tls = Boolean(env.AIRPARCEL_CERT || env.AIRPARCEL_KEY);
  if (tls && !(env.AIRPARCEL_CERT && env.AIRPARCEL_KEY))
    throw new Error("Set both AIRPARCEL_CERT and AIRPARCEL_KEY.");
  if (
    url.protocol !== "https:" &&
    (tls || url.origin !== "http://localhost:" + port)
  )
    throw new Error("Remote access requires an HTTPS origin.");
  if (
    url.protocol === "https:" &&
    (!password || !/^[!-~]{16,128}$/.test(password))
  )
    throw new Error(
      "Use a private 16–128 character ASCII password without spaces.",
    );
  const credential = password
    ? Buffer.from(
        "Basic " + Buffer.from("airparcel:" + password).toString("base64"),
      )
    : null;
  return {
    port,
    origin: url.origin,
    tls,
    bind: tls ? "0.0.0.0" : "127.0.0.1",
    check({ host, origin, authorization, "sec-fetch-site": site }, method) {
      if (
        host !== url.host ||
        (method === "POST" && (origin !== url.origin || site === "cross-site"))
      )
        return 403;
      if (!credential) return 200;
      const supplied = Buffer.from(authorization || "");
      return supplied.length === credential.length &&
        timingSafeEqual(supplied, credential)
        ? 200
        : 401;
    },
  };
}
