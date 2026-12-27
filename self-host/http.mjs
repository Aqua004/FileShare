// The Node HTTP adapter keeps the Worker API contracts unchanged.
export function createHandler({ origin, check }, backend, files) {
  return async function handle(req, res) {
    const stop = (status) => {
      res.writeHead(status);
      res.end();
    };
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    res.setHeader("Cache-Control", "no-store");
    try {
      const status = check(req.headers, req.method);
      if (status === 401)
        res.setHeader("WWW-Authenticate", 'Basic realm="Airparcel"');
      if (status !== 200) return stop(status);
      const url = new URL(req.url, origin);
      if (url.origin !== origin) return stop(400);
      if (req.method === "GET" || req.method === "HEAD") {
        const asset = files.get(url.pathname);
        if (!asset) return stop(404);
        res.writeHead(200, { "Content-Type": asset.type });
        return res.end(req.method === "GET" ? asset.data : undefined);
      }
      if (req.method !== "POST") return stop(405);
      if (!["/api/pair", "/api/frames"].includes(url.pathname))
        return stop(404);
      const max = url.pathname === "/api/frames" ? 1200000 : 33000;
      let n = 0;
      const chunks = [];
      for await (const chunk of req) {
        n += chunk.length;
        if (n > max) return stop(413);
        chunks.push(chunk);
      }
      const headers = new Headers();
      for (const k of [
        "content-type",
        "sec-fetch-site",
        "x-pair",
        "x-ticket",
        "x-frame",
        "x-send",
        "x-ack",
      ])
        if (req.headers[k]) headers.set(k, req.headers[k]);
      const result = await backend.api(
        new Request(url, {
          method: "POST",
          headers,
          body: Buffer.concat(chunks),
        }),
      );
      const data = Buffer.from(await result.arrayBuffer());
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(data);
    } catch {
      if (!res.headersSent) stop(500);
      else res.destroy();
    }
  };
}
