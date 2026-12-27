import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { detect, deviceName, pairUrl } from "../app/device.ts";
import { Readable } from "node:stream";
import { createHandler } from "../self-host/http.mjs";
import { saneName, shareType } from "../lib/names.ts";
import { Transfer } from "../lib/transfer.ts";
import { Pairing } from "../lib/pairing.ts";
import { createBackend, settings } from "../self-host/backend.mjs";

const agents = {
  macOS:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
  Windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/140",
  Android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36",
  iPhone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1",
};
async function until(check) {
  for (let i = 0; i < 800; i++) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.fail("Timeout while transferring files");
}
test("platform hints and custom device names survive a page reload", () => {
  for (const [os, userAgent] of Object.entries(agents))
    assert.equal(detect({ userAgent, maxTouchPoints: 0 }), os);
  assert.equal(detect({ userAgent: agents.macOS, maxTouchPoints: 5 }), "iPad");
  assert.equal(
    detect({
      userAgent: "Linux",
      userAgentData: { platform: "Android" },
      maxTouchPoints: 5,
    }),
    "Android",
  );
  assert.equal(deviceName("Windows", "My laptop", 4), "My laptop");
  const first = deviceName("Windows", "Windows PC", 7);
  assert.equal(deviceName("Windows", first, 8), first);
  assert.notEqual(first, deviceName("Windows", null, 8));
  assert.equal(
    pairUrl("https://example.org", "234567"),
    "https://example.org/?join=234567",
  );
});
test("file basenames survive Windows restrictions and Unicode normalization", () => {
  assert.equal(saneName("CON.txt"), "_CON.txt");
  assert.equal(saneName("LPT1.PDF... "), "_LPT1.PDF");
  assert.equal(saneName("report:final?.pdf"), "report_final_.pdf");
  assert.equal(saneName(".."), "file");
  assert.equal(saneName("Cafe\u0301.jpg"), "Café.jpg");
  assert.equal(shareType("Document.PDF"), "application/pdf");
  assert.equal(shareType("file.html"), "application/octet-stream");
  const long = saneName("😀".repeat(150) + ".jpeg");
  assert.ok(
    Buffer.byteLength(long) <= 240 &&
      long.endsWith(".jpeg") &&
      long.isWellFormed(),
  );
});
function ordered() {
  const channels = [{}, {}];
  channels.forEach((channel, index) =>
    Object.assign(channel, {
      readyState: "open",
      bufferedAmount: 0,
      send(data) {
        queueMicrotask(() => channels[1 - index].onmessage({ data }));
      },
      close() {
        this.readyState = "closed";
      },
    }),
  );
  return channels;
}
async function roundTrip(platforms, channels) {
  const labels = platforms.map((os, i) => deviceName(os, null, 30 + i));
  const peers = [],
    states = [],
    offers = [];
  const links = channels.map(
    (channel, i) =>
      new Transfer(
        channel,
        labels[i],
        (name, platform) => {
          peers[i] = { name, platform };
        },
        (item) => {
          states[i] = item;
        },
        (offer) => {
          offers[i] = offer;
        },
        undefined,
        platforms[i],
      ),
  );
  await until(() => peers[0] && peers[1]);
  assert.notEqual(peers[0].name, peers[1].name);
  for (const i of [0, 1]) {
    const other = 1 - i;
    assert.deepEqual(peers[other], { name: labels[i], platform: platforms[i] });
    const bytes = randomBytes(3 * 1024 ** 2 + 317);
    assert.ok(links[i].send([new File([bytes], "Cafe\u0301: trip.mp4")]));
    await until(() => offers[other]);
    assert.equal(offers[other].files[0].name, "Café_ trip.mp4");
    assert.equal(states[i].status, "offered");
    await links[other].accept(offers[other].id);
    await until(
      () => states[i]?.status === "done" && states[other]?.status === "done",
    );
    assert.equal(states[other].direction, "received");
    const saved = states[other].saved;
    assert.deepEqual(Buffer.from(await saved.blob.arrayBuffer()), bytes);
    await saved.remove();
  }
  links.forEach((link) => link.end());
}
for (const pair of [
  ["macOS", "Windows"],
  ["macOS", "Android"],
  ["Windows", "Windows"],
  ["Windows", "Android"],
  ["iPhone", "Windows"],
]) {
  test(pair.join(" ↔ ") + " over simulated ordered channels", async () => {
    const platforms = pair.map((os) =>
      detect({ userAgent: agents[os], maxTouchPoints: 0 }),
    );
    await roundTrip(platforms, ordered());
  });
}
test("standalone server enforces its configured origin and login", () => {
  const local = settings({});
  assert.equal(local.bind, "127.0.0.1");
  assert.equal(local.check({ host: "localhost:8787" }, "GET"), 200);
  assert.equal(local.check({ host: "invalid.example" }, "GET"), 403);
  assert.throws(() => settings({ AIRPARCEL_ORIGIN: "http://external.test" }));
  assert.throws(() => settings({ AIRPARCEL_ORIGIN: "https://external.test" }));
  const secret = randomBytes(20).toString("hex");
  const remote = settings({
    AIRPARCEL_ORIGIN: "https://external.test",
    AIRPARCEL_PASSWORD: secret,
  });
  const headers = { host: "external.test", origin: "https://external.test" };
  assert.equal(remote.check(headers, "POST"), 401);
  headers.authorization =
    "Basic " + Buffer.from("airparcel:" + secret).toString("base64");
  assert.equal(remote.check(headers, "POST"), 200);
  assert.equal(
    remote.check({ ...headers, origin: "https://other.test" }, "POST"),
    403,
  );
});
test("no WebRTC: pair two clients via the standalone API and exchange encrypted files both ways", async (t) => {
  const backend = createBackend();
  const originalFetch = global.fetch;
  // Exercise the HTTP adapter as well as the application handlers without
  // opening a listener. Simulate the headers a same-origin browser sends.
  const local = settings({});
  const handler = createHandler(local, backend, new Map());
  global.fetch = async (path, opts) => {
    const request = Readable.from(opts.body ? [Buffer.from(opts.body)] : []);
    Object.assign(request, {
      url: path,
      method: opts.method,
      headers: {
        ...Object.fromEntries(new Headers(opts.headers)),
        host: "localhost:8787",
        origin: local.origin,
        "sec-fetch-site": "same-origin",
      },
    });
    const res = {
      setHeader() {},
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
      },
      end(data) {
        this.data = data;
      },
    };
    await handler(request, res);
    return new Response(res.status === 204 ? null : res.data, {
      status: res.status,
      headers: res.headers,
    });
  };
  const states = [],
    channels = [];
  const clients = [0, 1].map(
    (i) =>
      new Pairing(
        (s) => {
          states[i] = s;
        },
        (channel, isRelay) => {
          assert.equal(isRelay, true);
          channels[i] = channel;
        },
        () => {},
      ),
  );
  t.after(async () => {
    clients.forEach((client) => client.stop());
    await new Promise((r) => setTimeout(r, 20));
    global.fetch = originalFetch;
    backend.dispose();
  });
  const host = clients[0].start();
  await until(() => states[0]?.state === "waiting");
  await Promise.all([host, clients[1].start(states[0].code)]);
  assert.ok(channels[0] && channels[1], JSON.stringify(states));
  await roundTrip(["macOS", "Android"], channels);
});
