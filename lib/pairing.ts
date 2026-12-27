import type { Platform } from "../app/device.ts";
import { exchange, Relay } from "./relay.ts";
type Ticket = { code: string; token: string };
export type Connection =
  | { state: "loading" | "connecting" }
  | { state: "waiting"; code: string }
  | { state: "error"; message: string }
  | { state: "connected"; name: string; platform: Platform; relay: boolean };

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const blocked =
  "Couldn’t connect directly. Try the same private Wi-Fi or a phone hotspot, then pair again.";

async function api(action: string, data: object = {}, signal?: AbortSignal) {
  const resp = await fetch("/api/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...data }),
    signal,
    keepalive: action === "close",
  });
  if (!resp.headers.get("Content-Type")?.includes("json"))
    throw new Error("Reload and sign in on both devices.");
  const result = (await resp.json()) as Ticket & {
    sdp?: string;
    error?: string;
    mode?: string;
  };
  if (!resp.ok) throw new Error(result.error || "Pairing failed. Try again.");
  return result;
}

// Send one complete session description in each direction, including candidates.
async function describe(peer: RTCPeerConnection, offer: boolean) {
  await peer.setLocalDescription(
    offer ? await peer.createOffer() : await peer.createAnswer(),
  );
  if (peer.iceGatheringState !== "complete") {
    await Promise.race([
      wait(2400),
      new Promise<void>((resolve) => {
        peer.onicegatheringstatechange = () => {
          if (peer.iceGatheringState === "complete") resolve();
        };
      }),
    ]);
  }
  return peer.localDescription!.sdp;
}

export class Pairing {
  private ticket?: Ticket;
  private peer?: RTCPeerConnection;
  private controller = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private interrupt?: ReturnType<typeof setTimeout>;
  private relay?: Relay;
  private stopped = false;
  private paired = false;

  constructor(
    private change: (view: Connection) => void,
    private ready: (channel: RTCDataChannel | Relay, relay: boolean) => void,
    private lost: () => void,
  ) {}

  private release() {
    if (this.ticket) void api("close", this.ticket).catch(() => {});
    this.ticket = undefined;
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.interrupt);
    this.controller.abort();
    this.release();
    this.peer?.close();
    this.relay?.close();
    if (this.paired) this.lost();
  }
  private fail(reason: string) {
    if (this.stopped) return;
    this.stop();
    this.change({ state: "error", message: reason });
  }
  private async poll(guest = false) {
    let retries = 0;
    while (!this.stopped) {
      await wait(guest ? 650 : globalThis.document?.hidden ? 3000 : 1700);
      if (this.stopped) return;
      try {
        const { sdp } = await api("poll", this.ticket, this.controller.signal);
        if (sdp) return sdp as string;
        retries = 0;
      } catch (e) {
        if (
          e instanceof Error &&
          e.message.startsWith("Code unavailable") &&
          !guest
        ) {
          this.ticket = undefined;
          return;
        }
        if (++retries >= 3) throw e;
      }
    }
  }

  private createPeer() {
    const peer = (this.peer = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
    }));
    peer.onconnectionstatechange = () => {
      if (!this.paired || this.relay) return;
      if (peer.connectionState === "failed")
        this.fail("Connection lost. Pair again to retry.");
      clearTimeout(this.interrupt);
      if (peer.connectionState === "disconnected")
        this.interrupt = setTimeout(
          () => this.fail("Connection lost. Pair again to retry."),
          10000,
        );
    };
    let ready!: (ch: RTCDataChannel) => void;
    const opened = new Promise<RTCDataChannel>((r) => {
      ready = r;
    });
    const open = (ch: RTCDataChannel) => {
      ch.binaryType = "arraybuffer";
      // Keep the first hello if the remote end finishes mode selection first.
      ch.onmessage = (e) => {
        if (typeof e.data === "string") this.early.push(e.data);
      };
      if (ch.readyState === "open") ready(ch);
      else ch.onopen = () => ready(ch);
    };
    peer.ondatachannel = (e) => open(e.channel);
    return { peer, open, opened };
  }
  private early: string[] = [];
  private async negotiate(offer?: string | null) {
    this.change({ state: "connecting" });
    this.timer = setTimeout(() => this.fail(blocked), 40000);
    if (offer !== null && typeof RTCPeerConnection !== "undefined") {
      try {
        const { peer, open, opened } = this.createPeer();
        if (offer === undefined)
          open(peer.createDataChannel("airparcel-1", { ordered: true }));
        else await peer.setRemoteDescription({ type: "offer", sdp: offer });
        return {
          description: await describe(peer, offer === undefined),
          opened,
        };
      } catch {
        // WebRTC can be disabled by a browser policy even on secure pages.
        this.peer?.close();
        this.peer = undefined;
      }
    }
    return { description: null, opened: undefined };
  }
  private async activate(
    host: boolean,
    opened: Promise<RTCDataChannel> | undefined,
    key: CryptoKey,
  ) {
    const signal = this.controller.signal;
    let mode;
    if (host) {
      while (!mode && !this.stopped) {
        mode = (await api("mode", this.ticket, signal)).mode;
        if (!mode) await wait(450);
      }
    } else {
      mode =
        opened && (await Promise.race([opened, wait(4800)]))
          ? "direct"
          : "relay";
      await api("select", { ...this.ticket, mode }, signal);
    }
    if (this.stopped) return;
    const closed = () =>
      this.fail("Device disconnected. Get a new code to pair again.");
    if (mode === "direct") {
      if (!opened) return closed();
      const channel = await opened;
      if (this.stopped) return;
      if (channel.readyState !== "open") return closed();
      channel.onclose = channel.onerror = closed;
      this.paired = true;
      this.ready(channel, false);
      for (const data of this.early)
        channel.dispatchEvent(new MessageEvent("message", { data }));
      this.early = [];
      if (host) this.release();
      else this.ticket = undefined;
    } else {
      this.relay = new Relay(this.ticket!, key, host, closed);
      this.peer?.close();
      this.paired = true;
      this.ready(this.relay, true);
    }
    clearTimeout(this.timer);
  }

  async start(joinCode?: string) {
    const signal = this.controller.signal;
    try {
      if (!globalThis.crypto?.subtle || !globalThis.crypto.randomUUID)
        return this.fail(
          "Use Safari, Chrome or Edge on a secure HTTPS connection.",
        );
      if (joinCode) {
        const rtc = await this.negotiate();
        const keys = await exchange();

        const sdp = JSON.stringify({
          description: rtc.description,
          key: keys.publicKey,
        });
        if (this.stopped) return;
        this.ticket = await api("join", { code: joinCode, sdp }, signal);
        const answer = await this.poll(true);
        if (!answer || this.stopped) return;
        const remote = JSON.parse(answer);
        let direct = rtc.opened;
        if (direct && remote.description) {
          try {
            await this.peer!.setRemoteDescription({
              type: "answer",
              sdp: remote.description,
            });
          } catch {
            direct = undefined;
          }
        } else direct = undefined;
        await this.activate(false, direct, await keys.derive(remote.key));
      } else {
        while (!this.stopped) {
          this.change({ state: "loading" });
          const ticket: Ticket = await api("create", {}, signal);
          if (this.stopped) return;
          this.ticket = ticket;
          this.change({ state: "waiting", code: ticket.code });
          const offer = await this.poll();
          if (!offer || this.stopped) continue;

          const keys = await exchange();
          const remote = JSON.parse(offer);
          const rtc = await this.negotiate(remote.description || null);
          const sdp = JSON.stringify({
            description: rtc.description,
            key: keys.publicKey,
          });
          if (this.stopped) return;
          await api("answer", { ...ticket, sdp }, signal);
          await this.activate(true, rtc.opened, await keys.derive(remote.key));
          break;
        }
      }
    } catch (e) {
      if (!this.paired && !this.stopped)
        this.fail(
          e instanceof Error &&
            !(e instanceof TypeError || e instanceof DOMException)
            ? e.message
            : "Pairing interrupted. Check your internet and try again.",
        );
    }
  }
}
