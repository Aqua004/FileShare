type Message = string | ArrayBuffer;
type Ticket = { code: string; token: string };
const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const algorithm = { name: "ECDH", namedCurve: "P-256" };

export async function exchange() {
  const keys = (await crypto.subtle.generateKey(algorithm, false, [
    "deriveKey",
  ])) as CryptoKeyPair;
  const publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey);
  return {
    publicKey,
    async derive(remote: JsonWebKey) {
      const other = await crypto.subtle.importKey(
        "jwk",
        remote,
        algorithm,
        false,
        [],
      );
      return crypto.subtle.deriveKey(
        { name: "ECDH", public: other },
        keys.privateKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    },
  };
}

// Each pairing has a new key. The 96-bit nonce includes sender role and
// sequence, so opposite directions never reuse a nonce under the same key.
function params(host: boolean, seq: number) {
  const iv = new Uint8Array(12);
  iv[0] = host ? 1 : 0;
  new DataView(iv.buffer).setBigUint64(4, BigInt(seq));
  return { name: "AES-GCM", iv };
}

export class Relay {
  binaryType = "arraybuffer";
  readyState = "open";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onbufferedamountlow?: () => void;
  onmessage?: (e: { data: Message }) => void;
  private queue: Message[] = [];
  private flushing = false;
  private index = 0;
  private controller = new AbortController();
  private last = 0;
  constructor(
    private ticket: Ticket,
    private key: CryptoKey,
    private host: boolean,
    private failed: () => void,
  ) {
    void this.pull().catch(() => this.close());
  }

  close() {
    if (this.readyState !== "open") return;
    this.readyState = "closed";
    this.controller.abort();
    this.queue = [];
    this.failed();
  }
  send(msg: Message) {
    if (this.readyState !== "open") throw new Error("Closed");
    this.bufferedAmount +=
      typeof msg === "string" ? msg.length : msg.byteLength;
    this.queue.push(msg);
    if (!this.flushing) {
      this.flushing = true;
      void this.flush().catch(() => this.close());
    }
  }
  private async request(
    seq: number,
    bytes?: ArrayBuffer,
    ack = false,
  ): Promise<Response> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const timeout = new AbortController();
      const cancel = () => timeout.abort();
      const timer = setTimeout(cancel, 24000);
      this.controller.signal.addEventListener("abort", cancel);
      try {
        if (this.readyState !== "open") throw new Error();
        const response = await fetch("/api/frames", {
          method: "POST",
          headers: {
            "x-pair": this.ticket.code,
            "x-ticket": this.ticket.token,
            "x-frame": String(seq),
            "x-send": bytes ? "1" : "0",
            "x-ack": ack ? "1" : "0",
            "Content-Type": "application/octet-stream",
          },
          body: bytes,
          signal: timeout.signal,
          cache: "no-store",
        });
        if (response.ok && !response.redirected) return response;
        if (
          response.status === 410 ||
          response.status === 403 ||
          response.redirected
        )
          break;
      } catch {
        if (this.readyState !== "open") break;
      } finally {
        clearTimeout(timer);
        this.controller.signal.removeEventListener("abort", cancel);
      }
      await delay(300 * (attempt + 1));
    }
    throw new Error("Relay unreachable");
  }
  private async flush() {
    while (this.queue.length && this.readyState === "open") {
      await delay(6); // Collect adjacent control messages and binary slices.
      let size = 0,
        accounted = 0;
      const group: { bytes: Uint8Array; binary: boolean }[] = [];
      while (this.queue.length && size < 1024 * 1024) {
        const m = this.queue.shift()!;
        const bytes =
          typeof m === "string" ? encoder.encode(m) : new Uint8Array(m);
        group.push({ bytes, binary: typeof m !== "string" });
        size += 5 + bytes.byteLength;
        accounted += typeof m === "string" ? m.length : m.byteLength;
      }
      const data = new Uint8Array(size);
      const view = new DataView(data.buffer);
      let pos = 0;
      for (const m of group) {
        data[pos] = Number(m.binary);
        view.setUint32(pos + 1, m.bytes.length);
        data.set(m.bytes, pos + 5);
        pos += m.bytes.length + 5;
      }
      const packet = await crypto.subtle.encrypt(
        params(this.host, this.index),
        this.key,
        data,
      );
      await this.request(this.index, packet);
      this.index++;
      this.last = Date.now();
      this.bufferedAmount -= accounted;
      if (this.bufferedAmount <= this.bufferedAmountLowThreshold)
        this.onbufferedamountlow?.();
    }
    this.flushing = false;
  }
  private async pull() {
    let seq = 0,
      ack = false;
    while (this.readyState === "open") {
      const resp = await this.request(seq, undefined, ack);
      ack = false;
      if (resp.status === 204) {
        await delay(Date.now() - this.last > 5000 ? 1250 : 135);
        continue;
      }
      const body = await crypto.subtle.decrypt(
        params(!this.host, seq),
        this.key,
        await resp.arrayBuffer(),
      );
      const view = new DataView(body);
      for (let i = 0; i < body.byteLength;) {
        const end = i + 5 + view.getUint32(i + 1);
        if (end > body.byteLength) throw new Error("Frame length mismatch");
        const bytes = body.slice(i + 5, end);
        this.onmessage?.({
          data: view.getUint8(i) ? bytes : decoder.decode(bytes),
        });
        i = end;
      }
      this.last = Date.now();
      seq++;
      ack = true;
    }
  }
}
