import { purge } from "./mailbox.ts";
// Single-use rooms. Only the guest may commit the final transport choice.
const reply = (data: object, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
const expired = () =>
  reply(
    { error: "Code unavailable. Check the other device for a new code." },
    404,
  );
const bad = () => reply({ error: "Invalid pairing request." }, 400);

export async function signal(
  req: Request,
  db: D1Database,
  owner: string,
  now = Date.now(),
  bucket?: R2Bucket,
) {
  if (!owner)
    return reply(
      { error: "Sign in on both devices with the same account." },
      401,
    );
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    req.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return bad();
  const body = await req.text();
  if (body.length > 32000) return bad();
  let input;
  try {
    input = JSON.parse(body);
  } catch {
    return bad();
  }
  const { action, token, code, sdp } = input ?? {};
  if (action === "create") {
    if (bucket) {
      const old = await db
        .prepare(
          "SELECT host FROM rooms WHERE expires<=? AND mode='relay' LIMIT 4",
        )
        .bind(now)
        .all<{ host: string }>();
      for (const row of old.results) {
        await purge(bucket, row.host);
        await db.prepare("DELETE FROM rooms WHERE host=?").bind(row.host).run();
      }
    }
    await db
      .prepare(
        "DELETE FROM rooms WHERE expires<=? AND (mode IS NULL OR mode!='relay')",
      )
      .bind(now)
      .run();
    const expires = now + 600000;
    for (let i = 0; i < 5; ++i) {
      const id = String(
        100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000),
      );
      const key = crypto.randomUUID();
      const result = await db
        .prepare(
          "INSERT OR IGNORE INTO rooms(code,owner,host,expires) VALUES(?,?,?,?)",
        )
        .bind(id, owner, key, expires)
        .run();
      if (result.meta.changes === 1) return reply({ code: id, token: key });
    }
    return reply({ error: "Try getting a new code." }, 503);
  }
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return bad();
  const match = [code, owner, now];
  if (
    ["join", "answer"].includes(action) &&
    (typeof sdp !== "string" || !sdp.startsWith("{"))
  )
    return bad();
  if (action === "join") {
    const key = crypto.randomUUID();
    const claim = await db
      .prepare(
        "UPDATE rooms SET offer=?,guest=?,expires=? WHERE code=? AND owner=? AND expires>? AND guest IS NULL",
      )
      .bind(sdp, key, now + 60000, ...match)
      .run();
    return claim.meta.changes ? reply({ code, token: key }) : expired();
  }
  if (typeof token !== "string" || token.length !== 36) return bad();
  if (action === "answer") {
    const saved = await db
      .prepare(
        "UPDATE rooms SET answer=? WHERE code=? AND owner=? AND expires>? AND host=? AND guest IS NOT NULL AND answer IS NULL",
      )
      .bind(sdp, ...match, token)
      .run();
    return saved.meta.changes ? reply({ ok: true }) : expired();
  }
  if (action === "poll") {
    const row = await db
      .prepare(
        "SELECT CASE WHEN host=? THEN offer ELSE answer END AS sdp FROM rooms WHERE code=? AND owner=? AND expires>? AND (host=? OR guest=?)",
      )
      .bind(token, ...match, token, token)
      .first<{ sdp: string | null }>();
    return row ? reply(row) : expired();
  }
  if (action === "select") {
    const mode = input.mode;
    if (mode !== "direct" && mode !== "relay") return bad();
    const result = await db
      .prepare(
        "UPDATE rooms SET mode=?,expires=?,offer=NULL,answer=NULL WHERE code=? AND owner=? AND expires>? AND guest=? AND answer IS NOT NULL AND mode IS NULL",
      )
      .bind(mode, now + (mode === "relay" ? 43200000 : 60000), ...match, token)
      .run();
    return result.meta.changes ? reply({ ok: true }) : expired();
  }
  if (action === "mode") {
    const row = await db
      .prepare(
        "SELECT mode FROM rooms WHERE code=? AND owner=? AND expires>? AND host=?",
      )
      .bind(...match, token)
      .first<{ mode: string | null }>();
    return row ? reply(row) : expired();
  }
  if (action === "close") {
    const room = await db
      .prepare(
        "SELECT host,mode FROM rooms WHERE code=? AND owner=? AND (host=? OR guest=?)",
      )
      .bind(code, owner, token, token)
      .first<{ host: string; mode: string }>();
    if (room?.mode === "relay" && bucket) {
      await db
        .prepare("UPDATE rooms SET expires=0 WHERE host=?")
        .bind(room.host)
        .run();
      await purge(bucket, room.host);
    }
    await db
      .prepare(
        "DELETE FROM rooms WHERE code=? AND owner=? AND (host=? OR guest=?)",
      )
      .bind(code, owner, token, token)
      .run();
    return reply({ ok: true });
  }
  return bad();
}
