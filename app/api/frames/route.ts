import { env } from "cloudflare:workers";
import { mailbox } from "../../../lib/mailbox";
export async function POST(req: Request) {
  const owner =
    req.headers.get("oai-authenticated-user-id") ||
    (process.env.NODE_ENV === "development" ? "preview" : "");
  if (!env.DB || !env.BUCKET) return new Response(null, { status: 503 });
  return mailbox(req, env.DB, env.BUCKET, owner);
}
