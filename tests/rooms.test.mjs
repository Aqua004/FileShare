import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { signal } from "../lib/rooms.ts";
import { mailbox } from "../lib/mailbox.ts";

function database() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("drizzle")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    db.exec(readFileSync("drizzle/" + f, "utf8"));
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            run: () => ({ meta: stmt.run(...args) }),
            first: () => stmt.get(...args),
            all: () => ({ results: stmt.all(...args) }),
          };
        },
      };
    },
  };
}
const mockBucket = () => {
  const data = new Map();
  return {
    data,
    put: (k, v) => data.set(k, v),
    get: (k) => (data.has(k) ? { body: data.get(k) } : null),
    delete: (ks) => [ks].flat().forEach((k) => data.delete(k)),
    list: ({ prefix }) => ({
      objects: [...data.keys()]
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key })),
    }),
  };
};
const sdp = JSON.stringify({ description: "v=0", key: {} });
const room = () => {
  const db = database(),
    bucket = mockBucket();
  const call = async (action, args = {}, owner = "me", now = Date.now()) => {
    const resp = await signal(
      new Request("https://example.org/api/pair", {
        method: "POST",
        body: JSON.stringify({ action, ...args }),
        headers: { "content-type": "application/json" },
      }),
      db,
      owner,
      now,
      bucket,
    );
    return { status: resp.status, value: await resp.json() };
  };
  return { call, db, bucket };
};
test("single-use codes, expiration, account and role checks", async () => {
  const { call } = room();
  assert.equal((await call("create", {}, "")).status, 401);
  const host = (await call("create")).value;
  const { code } = host;
  assert.match(code, /^\d{6}$/);
  assert.equal((await call("join", { code, sdp }, "other")).status, 404);
  assert.equal(
    (await call("poll", { code, token: crypto.randomUUID() })).status,
    404,
  );
  const guest = (await call("join", { code, sdp })).value;
  assert.equal((await call("join", { code, sdp })).status, 404);
  assert.equal((await call("poll", host)).value.sdp, sdp);
  assert.equal((await call("answer", { ...guest, sdp })).status, 404);
  assert.equal((await call("answer", { ...host, sdp })).status, 200);
  assert.equal((await call("poll", guest)).value.sdp, sdp);
  assert.equal((await call("select", { ...host, mode: "relay" })).status, 404);
  assert.equal(
    (await call("select", { ...guest, mode: "direct" })).status,
    200,
  );
  assert.equal((await call("mode", host)).value.mode, "direct");
  await call("close", host);
  assert.equal((await call("poll", guest)).status, 404);
  const old = (await call("create")).value;
  assert.equal(
    (await call("join", { code: old.code, sdp }, "me", Date.now() + 600001))
      .status,
    404,
  );
});
test("only the other device can read a packet, acknowledgments and closing clean up", async () => {
  const { call, db, bucket } = room();
  const h = (await call("create")).value;
  const g = (await call("join", { code: h.code, sdp })).value;
  await call("answer", { ...h, sdp });
  await call("select", { ...g, mode: "relay" });
  async function frame(t, seq, send = false, owner = "me") {
    const req = new Request("https://example.org/api/frames", {
      method: "POST",
      headers: {
        "x-pair": t.code,
        "x-ticket": t.token,
        "x-frame": String(seq),
        "x-ack": "1",
        "x-send": send ? "1" : "0",
      },
      body: send ? new Uint8Array(41) : null,
    });
    return mailbox(req, db, bucket, owner);
  }
  assert.equal((await frame(h, 0, true)).status, 204);
  assert.equal((await frame(g, 0, false, "other")).status, 410);
  assert.equal((await frame(h, 0)).status, 204);
  assert.equal((await (await frame(g, 0)).arrayBuffer()).byteLength, 41);
  await frame(g, 1);
  assert.equal(bucket.data.size, 0);
  await frame(g, 0, true);
  await call("close", h);
  assert.equal(bucket.data.size, 0);
  assert.equal((await frame(g, 1, true)).status, 410);
});
