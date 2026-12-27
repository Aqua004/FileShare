// A bounded window of encrypted data-channel frames, never a complete download
// URL. The recipient acknowledges a packet by requesting the next sequence.
type Route = { host: string; guest: string };
export async function purge(bucket: R2Bucket, host: string) {
  const page = await bucket.list({ prefix: host + "/", limit: 128 });
  if (page.objects.length)
    await bucket.delete(page.objects.map((item) => item.key));
}
export async function mailbox(
  req: Request,
  db: D1Database,
  bucket: R2Bucket,
  owner: string,
) {
  const reject = (status: number) => new Response(null, { status });
  if (!owner || req.headers.get("sec-fetch-site") === "cross-site")
    return reject(403);
  const code = req.headers.get("x-pair");
  const token = req.headers.get("x-ticket");
  const number = req.headers.get("x-frame");
  const put = req.headers.get("x-send") === "1";
  if (!code || !token || !number || !/^\d{1,10}$/.test(number))
    return reject(400);
  const row = await db
    .prepare(
      "SELECT host,guest FROM rooms WHERE code=? AND owner=? AND expires>? AND (host=? OR guest=?) AND mode='relay'",
    )
    .bind(code, owner, Date.now(), token, token)
    .first<Route>();
  if (!row) return reject(410);
  const prefix =
    row.host + "/" + ((row.host === token) === put ? "h" : "g") + "/";
  const seq = Number(number);
  const key = prefix + seq;
  if (put) {
    if (Number(req.headers.get("content-length")) > 1200000) return reject(413);
    const bytes = await req.arrayBuffer();
    if (bytes.byteLength < 17 || bytes.byteLength > 1200000) return reject(400);
    await bucket.put(key, bytes);
    // A disconnect may have raced this upload. Never leave the late write
    // behind if the pairing has already been closed.
    const current = await db
      .prepare(
        "SELECT 1 AS live FROM rooms WHERE code=? AND host=? AND mode='relay' AND expires>?",
      )
      .bind(code, row.host, Date.now())
      .first();
    if (!current) {
      await bucket.delete(key);
      return reject(410);
    }
    return reject(204);
  }
  if (seq > 0 && req.headers.get("x-ack") === "1")
    await bucket.delete(prefix + (seq - 1));
  const packet = await bucket.get(key);
  return packet
    ? new Response(packet.body as unknown as ReadableStream, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": "no-store",
        },
      })
    : reject(204);
}
