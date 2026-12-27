import { test } from "node:test";
import assert from "node:assert/strict";
import { Transfer } from "../lib/transfer.ts";
import { createHash, randomBytes } from "node:crypto";
import { exchange, Relay } from "../lib/relay.ts";

const until = async (predicate) => {
  for (let i = 0; i < 1000; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail("transfer timed out");
};
function link() {
  const ends = [{}, {}];
  ends.forEach((end, i) =>
    Object.assign(end, {
      readyState: "open",
      bufferedAmount: 0,
      send(data) {
        queueMicrotask(() => ends[1 - i].onmessage({ data }));
      },
      close() {
        this.readyState = "closed";
      },
    }),
  );
  return ends;
}
function setup(channels, makeSink) {
  const events = [[], []],
    offers = [];
  const peers = channels.map(
    (c, i) =>
      new Transfer(
        c,
        "test",
        () => {},
        (item) => {
          if (
            item.status === "done" ||
            item.status === "failed" ||
            item.status === "declined" ||
            item.status === "cancelled"
          )
            events[i].push(item);
        },
        (offer) => {
          offers[i] = offer;
        },
        makeSink,
      ),
  );
  return { events, peers, offers };
}
test("stream 1 GiB plus 13 bytes through a simulated ordered channel, verifying contents", async () => {
  const block = randomBytes(512 * 1024);
  const file = {
    name: "movie.mov",
    size: 1024 ** 3 + 13,
    slice: (a, b) => new Blob([block.subarray(0, Math.min(b, file.size) - a)]),
  };
  const actual = createHash("sha256"),
    expected = createHash("sha256");
  let length = 0;
  const { events, peers, offers } = setup(link(), async () => ({
    async write(data) {
      assert.ok(data.length <= block.length);
      actual.update(data);
      length += data.length;
    },
    async finish() {
      return {};
    },
    async abort() {},
  }));
  peers[0].send([file]);
  await until(() => offers[1]);
  await peers[1].accept(offers[1].id);
  await until(() => events[0].length);
  for (let i = 0; i < 2048; i++) expected.update(block);
  expected.update(block.subarray(0, 13));
  assert.equal(actual.digest("hex"), expected.digest("hex"));
  assert.equal(length, file.size);
  assert.equal(events[0][0].status, "done");
});
test("bidirectional multi-file batches, empty files, names, and declines", async () => {
  const { events, peers, offers } = setup(link());
  const data = randomBytes(7340035);
  const files = [new File([data], "video.mp4"), new File([], "../empty.txt")];
  for (const peer of peers) peer.send(files);
  await until(() => offers[0] && offers[1]);
  await Promise.all(peers.map((p, i) => p.accept(offers[i].id)));
  await until(() => events.every((rows) => rows.length === 4));
  for (const rows of events) {
    const received = rows.filter((i) => i.direction === "received");
    assert.deepEqual(
      Buffer.from(await received[0].saved.blob.arrayBuffer()),
      data,
    );
    assert.equal(received[1].size, 0);
    assert.ok(!received[1].name.includes("/"));
  }
  peers[1].send(files);
  await until(() => offers[0]);
  peers[0].cancel(offers[0].id, "declined");
  await until(() => events[1].at(-1).status === "declined");
});
test("pause, resume, cancel and recover from disk errors", async () => {
  const { events, peers, offers } = setup(link(), async () => ({
    async write() {
      throw Error("full");
    },
    async abort() {},
  }));
  const file = new File([randomBytes(2000000)], "test");
  peers[0].send([file]);
  await until(() => offers[1]);
  const id = offers[1].id;
  await peers[1].accept(id);
  peers[0].pause(id);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(events[0].length, 0);
  peers[0].pause(id);
  await until(() => events[0].length);
  assert.equal(events[0][0].status, "failed");
  peers[0].send([file]);
  await until(() => offers[1]);
  peers[0].cancel(offers[1].id);
  await until(() => !offers[1]);
  assert.equal(events[1].at(-1).status, "cancelled");
});
test("encrypted relay with independent keys, backpressure and ordered delivery", async (t) => {
  const [a, b] = await Promise.all([exchange(), exchange()]);
  const raw = global.fetch;
  const q = new Map();
  t.after(() => {
    global.fetch = raw;
  });
  global.fetch = async (_, opts) => {
    const h = opts.headers;
    const from = h["x-ticket"] === "left";
    const send = !!opts.body;
    const dest = (from === send ? "l" : "r") + h["x-frame"];
    if (send) {
      const body = Buffer.from(opts.body);
      assert.ok(!body.includes("private-video.bin"));
      q.set(dest, body);
    } else if (q.has(dest)) {
      const packet = q.get(dest);
      q.delete(dest);
      return new Response(packet);
    }
    return new Response(null, { status: 204 });
  };
  const channels = [
    new Relay(
      { code: "123456", token: "left" },
      await a.derive(b.publicKey),
      true,
      () => {},
    ),
    new Relay(
      { code: "123456", token: "right" },
      await b.derive(a.publicKey),
      false,
      () => {},
    ),
  ];
  t.after(() => channels.forEach((c) => c.close()));
  const { events, peers, offers } = setup(channels);
  const bytes = randomBytes(16777219);
  peers[0].send([new File([bytes], "private-video.bin")]);
  await until(() => offers[1]);
  await peers[1].accept(offers[1].id);
  await until(() => events[0].length);
  assert.equal(events[0][0].status, "done");
  assert.deepEqual(
    Buffer.from(await events[1][0].saved.blob.arrayBuffer()),
    bytes,
  );
});
