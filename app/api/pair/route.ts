import { env } from "cloudflare:workers";
import { signal } from "../../../lib/rooms";

export async function POST(req: Request) {
  const owner =
    req.headers.get("oai-authenticated-user-id") ||
    (process.env.NODE_ENV === "development" ? "preview" : "");
  if (!env.DB)
    return Response.json(
      { error: "Pairing service unavailable." },
      { status: 503 },
    );
  return signal(req, env.DB, owner, Date.now(), env.BUCKET);
}
