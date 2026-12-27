import { saneName } from "./names.ts";
import { toPlatform, type Platform } from "../app/device.ts";
import type { Relay } from "./relay.ts";
import { createSink, type Saved, type Sink } from "./storage.ts";

export type Meta = { name: string; size: number };
export type Batch = { id: string; files: Meta[] };
export type Direction = "sent" | "received";
export type Status =
  | "offered"
  | "waiting"
  | "sending"
  | "receiving"
  | "paused"
  | "done"
  | "cancelled"
  | "declined"
  | "failed";
export type Item = Meta & {
  id: string;
  index: number;
  direction: Direction;
  status: Status;
  bytes: number;
  saved?: Saved;
  error?: string;
};
export type Update = (item: Item) => void;
type Sending = {
  batch: Batch;
  files: File[];
  index: number;
  offset: number;
  ack: number;
  paused: boolean;
  busy: boolean;
  accepted: boolean;
};
type Receiving = {
  batch: Batch;
  index: number;
  offset: number;
  sink?: Sink;
  parts: ArrayBuffer[];
  buffered: number;
  accepted: boolean;
};
const piece = 16 * 1024,
  block = 512 * 1024,
  windowBytes = block * 6;
function valid(b: { id?: unknown; files?: unknown }): b is Batch {
  return (
    typeof b.id === "string" &&
    /^[a-f0-9-]{36}$/.test(b.id) &&
    Array.isArray(b.files) &&
    b.files.length > 0 &&
    b.files.length <= 100 &&
    b.files.every(
      (f) =>
        f &&
        typeof f.name === "string" &&
        f.name.length <= 240 &&
        Number.isSafeInteger(f.size) &&
        f.size >= 0,
    )
  );
}

// The two directions are independent. Within each batch, only one file is in
// flight. An ACK advances the send window only after a successful disk write.
export class Transfer {
  private out?: Sending;
  private incoming?: Receiving;
  private closed = false;
  private serial = Promise.resolve();
  constructor(
    private ch: RTCDataChannel | Relay,
    name: string,
    private peer: (name: string, platform: Platform) => void,
    private update: Update,
    private ask: (offer?: Batch) => void,
    private sinkFor: (size: number) => Promise<Sink> = createSink,
    private platform: Platform = "Other",
  ) {
    ch.binaryType = "arraybuffer";
    ch.bufferedAmountLowThreshold = block;
    ch.onbufferedamountlow = () => this.pump();
    ch.onmessage = (e: { data: string | ArrayBuffer }) => {
      this.serial = this.serial
        .then(async () => {
          if (this.closed) return;
          if (typeof e.data === "string")
            await this.control(JSON.parse(e.data));
          else await this.receive(e.data);
        })
        .catch(() => {
          this.end();
          ch.close();
        });
    };
    this.tell({ type: "hello", name, platform: this.platform });
  }
  private tell(m: object) {
    if (!this.closed && this.ch.readyState === "open")
      this.ch.send(JSON.stringify(m));
  }
  private paint(
    b: Batch,
    direction: Direction,
    index: number,
    status: Status,
    bytes = 0,
    saved?: Saved,
    error?: string,
  ) {
    this.update({
      ...b.files[index],
      id: b.id,
      index,
      direction,
      status,
      bytes,
      saved,
      error,
    });
  }
  private rest(
    b: Batch,
    d: Direction,
    from: number,
    status: Status,
    error?: string,
  ) {
    for (let i = from; i < b.files.length; i++)
      this.paint(b, d, i, status, 0, undefined, error);
  }
  rename(name: string) {
    this.tell({ type: "hello", name, platform: this.platform });
  }
  send(files: File[]) {
    if (this.closed || this.out || !files.length) return false;
    const batch = {
      id: crypto.randomUUID(),
      files: files.map((f) => ({ name: saneName(f.name), size: f.size })),
    };
    if (!valid(batch) || new Blob([JSON.stringify(batch)]).size > 15000)
      return false;
    this.out = {
      batch,
      files,
      index: 0,
      offset: 0,
      ack: 0,
      paused: false,
      busy: false,
      accepted: false,
    };
    this.rest(batch, "sent", 0, "offered");
    this.tell({ type: "offer", ...batch });
    return true;
  }
  async accept(id: string) {
    const r = this.incoming;
    if (!r || id !== r.batch.id || r.accepted) return;
    r.accepted = true;
    this.ask();
    this.rest(r.batch, "received", 0, "waiting");
    await this.prepare(r);
  }
  private async prepare(r: Receiving) {
    try {
      const sink = await this.sinkFor(r.batch.files[r.index].size);
      if (this.incoming !== r) return await sink.abort();
      r.sink = sink;
      r.offset = r.buffered = 0;
      this.paint(r.batch, "received", r.index, "receiving");
      this.tell({ type: "ready", id: r.batch.id, index: r.index });
    } catch {
      this.cancel(
        r.batch.id,
        "failed",
        "Check available space and use a regular, up-to-date browser.",
      );
    }
  }
  pause(id: string) {
    const s = this.out;
    if (!s || s.batch.id !== id || !s.accepted) return;
    s.paused = !s.paused;
    this.paint(
      s.batch,
      "sent",
      s.index,
      s.paused ? "paused" : "sending",
      s.ack,
    );
    this.tell({ type: "pause", id, paused: s.paused });
    if (!s.paused) void this.pump();
  }
  cancel(
    id: string,
    status: "cancelled" | "declined" | "failed" = "cancelled",
    error?: string,
    notify = true,
  ) {
    const s = this.out,
      r = this.incoming;
    if (s && id === s.batch.id) {
      this.out = undefined;
      this.rest(s.batch, "sent", s.index, status, error);
    } else if (r && id === r.batch.id) {
      this.incoming = undefined;
      this.ask();
      if (r.sink) void r.sink.abort().catch(() => {});
      this.rest(r.batch, "received", r.index, status, error);
    } else return;
    if (notify) this.tell({ type: "stop", id, status });
  }
  end() {
    this.closed = true;
    for (const b of [this.out, this.incoming])
      if (b)
        this.cancel(
          b.batch.id,
          "failed",
          "Connection closed. Send again.",
          false,
        );
  }

  private async control(m: Record<string, unknown>) {
    if (m.type === "hello" && typeof m.name === "string")
      return this.peer(saneName(m.name).slice(0, 35), toPlatform(m.platform));
    if (m.type === "offer" && valid(m)) {
      if (this.incoming || m.id === this.out?.batch.id)
        return this.tell({ type: "stop", id: m.id, status: "declined" });
      const batch = {
        id: m.id,
        files: m.files.map((f: Meta) => ({
          size: f.size,
          name: saneName(f.name),
        })),
      };
      this.incoming = {
        batch,
        index: 0,
        offset: 0,
        parts: [],
        buffered: 0,
        accepted: false,
      };
      this.ask(batch);
      return;
    }
    if (typeof m.id !== "string") return;
    if (m.type === "stop") {
      this.cancel(
        m.id,
        m.status === "declined"
          ? "declined"
          : m.status === "failed"
            ? "failed"
            : "cancelled",
        m.status === "failed"
          ? "Other device couldn’t complete the transfer."
          : undefined,
        false,
      );
      return;
    }
    const s = this.out;
    if (s && s.batch.id === m.id && s.index === m.index) {
      if (m.type === "ready" && !s.accepted) {
        s.accepted = true;
        this.rest(s.batch, "sent", s.index + 1, "waiting");
        this.paint(s.batch, "sent", s.index, "sending");
        void this.pump();
      } else if (
        m.type === "ack" &&
        typeof m.bytes === "number" &&
        Number.isSafeInteger(m.bytes) &&
        m.bytes > s.ack &&
        m.bytes <= s.offset
      ) {
        s.ack = m.bytes;
        this.paint(
          s.batch,
          "sent",
          s.index,
          s.paused ? "paused" : "sending",
          s.ack,
        );
        void this.pump();
      } else if (
        m.type === "done" &&
        s.accepted &&
        s.offset === s.files[s.index].size
      ) {
        this.paint(s.batch, "sent", s.index, "done", s.offset);
        s.index++;
        s.ack = s.offset = 0;
        s.accepted = s.paused = s.busy = false;
        if (s.index === s.files.length) this.out = undefined;
      }
      return;
    }
    const r = this.incoming;
    if (!r || r.batch.id !== m.id || !r.sink) return;
    if (m.type === "pause")
      this.paint(
        r.batch,
        "received",
        r.index,
        m.paused ? "paused" : "receiving",
        r.offset,
      );
    if (m.type === "end" && m.index === r.index) {
      try {
        if (r.offset !== r.batch.files[r.index].size) throw new Error();
        await this.flush(r);
        if (this.incoming !== r) return;
        const saved = await r.sink.finish();
        if (this.incoming !== r) return await saved.remove();
        r.sink = undefined;
        this.paint(r.batch, "received", r.index, "done", r.offset, saved);
        this.tell({ type: "done", id: m.id, index: r.index });
        if (++r.index === r.batch.files.length) this.incoming = undefined;
        else await this.prepare(r);
      } catch {
        this.cancel(
          m.id,
          "failed",
          "Couldn’t save the complete file. Check free space.",
        );
      }
    }
  }

  private async pump() {
    const s = this.out;
    if (!s || !s.accepted || s.busy || s.paused) return;
    const file = s.files[s.index];
    s.busy = true;
    try {
      while (
        this.out === s &&
        !s.paused &&
        s.offset < file.size &&
        s.offset - s.ack < windowBytes &&
        this.ch.bufferedAmount < block * 3
      ) {
        const bytes = await file
          .slice(s.offset, s.offset + block)
          .arrayBuffer();
        if (this.out !== s || s.paused) {
          s.busy = false;
          return;
        }
        if (!bytes.byteLength) throw new Error();
        for (let i = 0; i < bytes.byteLength; i += piece)
          this.ch.send(bytes.slice(i, i + piece));
        s.offset += bytes.byteLength;
      }
      if (this.out === s && s.offset === file.size && !s.paused) {
        this.tell({ type: "end", id: s.batch.id, index: s.index });
        return; // Keep busy until the final file acknowledgement.
      }
    } catch {
      this.cancel(
        s.batch.id,
        "failed",
        "File unavailable or connection interrupted.",
      );
    }
    s.busy = false;
  }

  private async receive(data: ArrayBuffer) {
    const r = this.incoming;
    if (!r?.sink) return;
    if (
      !(data instanceof ArrayBuffer) ||
      data.byteLength > piece ||
      r.offset + data.byteLength > r.batch.files[r.index].size
    )
      return this.cancel(r.batch.id, "failed", "Unexpected file data.");
    r.parts.push(data);
    r.buffered += data.byteLength;
    r.offset += data.byteLength;
    if (r.buffered >= block) {
      try {
        await this.flush(r);
        if (this.incoming !== r) return;
        this.paint(r.batch, "received", r.index, "receiving", r.offset);
        this.tell({
          type: "ack",
          id: r.batch.id,
          index: r.index,
          bytes: r.offset,
        });
      } catch {
        this.cancel(
          r.batch.id,
          "failed",
          "Couldn’t write to this device. Check free space.",
        );
      }
    }
  }
  private async flush(r: Receiving) {
    if (!r.buffered) return;
    const bytes = new Uint8Array(r.buffered);
    let i = 0;
    for (const part of r.parts) {
      bytes.set(new Uint8Array(part), i);
      i += part.byteLength;
    }
    r.parts = [];
    r.buffered = 0;
    await r.sink!.write(bytes);
  }
}
