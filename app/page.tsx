"use client";
// The standalone build shares these two local SVGs with the Worker.
/* eslint-disable @next/next/no-img-element */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  CircleHelp,
  CodeXml,
  Moon,
  Sun,
  Plus,
  RefreshCw,
  Copy,
  Check,
  Keyboard,
  Pencil,
  X,
  Link2,
  Unlink,
  ScanLine,
  Files,
  ShieldCheck,
  LoaderCircle,
  Download,
  Wifi,
  TriangleAlert,
  CircleCheck,
} from "lucide-react";
import QR from "./qr";
import {
  bytes,
  detect,
  deviceName,
  pairUrl,
  downloads,
  type Platform,
} from "./device";
import { Modal, FileIcon, Device, TransferRow, Empty, active } from "./panels";
import { Pairing, type Connection } from "../lib/pairing";
import { Transfer, type Batch, type Item } from "../lib/transfer";
import { cleanOldFiles } from "../lib/storage";

type Popup =
  "link" | "help" | "rename" | "join" | "disconnect" | "clear" | null;
const total = (files: { size: number }[]) =>
  bytes(files.reduce((sum, f) => sum + f.size, 0));
const count = (n: number) => (n === 1 ? "1 file" : n + " files");
const makeKey = (item: Item) => item.id + "/" + item.index;

export default function Home() {
  const [dark, setDark] = useState(false);
  const [name, setName] = useState("This device");
  const [platform, setPlatform] = useState<Platform>("Other");
  const [edit, setEdit] = useState("");
  const [target, setTarget] = useState<Item>();
  const [modal, show] = useState<Popup>(null);
  const [connection, set] = useState<Connection>({ state: "loading" });
  const [code, typeCode] = useState("");
  const [drag, hover] = useState(false);
  const [queue, pick] = useState<File[]>([]);
  const [rows, update] = useState<Item[]>([]);
  const [filter, select] = useState("All");
  const [offer, ask] = useState<Batch>();
  const [message, display] = useState("");
  const [selfCode, invalid] = useState(false);
  const [copied, copiedCode] = useState<"code" | "link" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pair = useRef<Pairing | undefined>(undefined);
  const link = useRef<Transfer | undefined>(undefined);
  const nick = useRef("");
  const items = useRef<Map<string, Item>>(new Map());
  const frame = useRef(0);

  function notice(text: string) {
    display(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      display("");
      copiedCode(null);
    }, 3500);
  }
  const paint = useCallback((i: Item) => {
    items.current.set(makeKey(i), i);
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        update(Array.from(items.current.values()));
      });
  }, []);
  function clear(which: Item[]) {
    for (const row of which) {
      if (active(row)) continue;
      if (row.saved) void row.saved.remove();
      items.current.delete(makeKey(row));
    }
    update(Array.from(items.current.values()));
    show(null);
  }
  const start = useCallback(
    (id?: string) => {
      pair.current?.stop();
      const p = new Pairing(
        set,
        (channel, relay) => {
          set({
            state: "connected",
            relay,
            name: "Other device",
            platform: "Other",
          });
          show(null);
          link.current = new Transfer(
            channel,
            nick.current,
            (peer, os) =>
              set({ state: "connected", relay, name: peer, platform: os }),
            paint,
            (batch) => {
              ask(batch);
              if (batch) {
                show(null);
                select("All");
              }
            },
            undefined,
            detect(),
          );
        },
        () => {
          link.current?.end();
          link.current = undefined;
          ask(undefined);
        },
      );
      pair.current = p;
      void p.start(id);
    },
    [paint],
  );
  function rename(value: string) {
    nick.current = value;
    setName(value);
    try {
      localStorage.setItem("airparcel.device", value);
    } catch {}
  }
  useEffect(() => {
    const boot = setTimeout(() => {
      const os = detect();
      setPlatform(os);
      let previous = null;
      try {
        previous = localStorage.getItem("airparcel.device");
        setDark(localStorage.getItem("airparcel.theme") === "dark");
      } catch {}
      rename(deviceName(os, previous));
      const url = new URL(location.href);
      const join = url.searchParams.get("join") || "";
      if (join) history.replaceState(history.state, "", location.pathname);
      start(/^\d{6}$/.test(join) ? join : undefined);
    }, 0);
    void cleanOldFiles();
    const leaving = (e: BeforeUnloadEvent) => {
      if (
        Array.from(items.current.values()).some((i) => active(i) || i.saved)
      ) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    const stop = () => pair.current?.stop();
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) start();
    };
    window.addEventListener("beforeunload", leaving);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", restore);
    return () => {
      clearTimeout(boot);
      stop();
      cancelAnimationFrame(frame.current);
      window.removeEventListener("beforeunload", leaving);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", restore);
    };
  }, [start]);

  const busy = rows.some(active);
  useEffect(() => {
    if (!busy || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    async function keepOn() {
      if (document.hidden || (lock && !lock.released)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (stopped) void lock.release();
      } catch {}
    }
    void keepOn();
    document.addEventListener("visibilitychange", keepOn);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", keepOn);
      void lock?.release();
    };
  }, [busy]);

  function add(files: File[]) {
    if (!files.length) return;
    const all = [...queue, ...files];
    if (all.length > 100) return notice("Choose up to 100 files per batch.");
    pick(all);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    hover(false);
    if (
      Array.from(e.dataTransfer.items).some(
        (i) => i.webkitGetAsEntry?.()?.isDirectory,
      )
    )
      return notice("Zip folders before sending them.");
    add(Array.from(e.dataTransfer.files));
  }
  async function copyPair(kind: "code" | "link") {
    if (connection.state !== "waiting") return;
    const value =
      kind === "code"
        ? connection.code
        : pairUrl(location.origin, connection.code);
    try {
      await navigator.clipboard.writeText(value);
      copiedCode(kind);
      notice(
        kind === "code"
          ? "Pairing code copied"
          : "Pairing link copied. Open it on your other device.",
      );
    } catch {
      if (kind === "link") show("link");
      else notice("Select the six digits to copy your code.");
    }
  }
  function enter() {
    invalid(false);
    typeCode("");
    show("join");
  }
  function send() {
    if (!connected) return enter();
    if (link.current?.send(queue)) {
      pick([]);
      select("All");
    } else notice("Try fewer files or wait for your current batch to finish.");
  }
  const connected = connection.state === "connected";
  const filtered = rows.filter(
    (i) => filter === "All" || i.direction === filter.toLowerCase(),
  );
  const finished = rows.filter((i) => !active(i));
  const sending = rows.some((i) => i.direction === "sent" && active(i));
  const closable = (i: Item) => {
    if (!i.saved) return clear([i]);
    setTarget(i);
    show("clear");
  };
  return (
    <div className={"air" + (dark ? " night" : "")}>
      <header>
        <div className="bar wrap">
          <div className="brand">
            <img width="39" height="39" src="/favicon.svg" alt="" />
            Airparcel
          </div>
          <div className="tools">
            <a
              className="help source"
              aria-label="Source code on GitHub"
              href="https://github.com/Aqua004/FileShare"
              target="_blank"
              rel="noreferrer"
            >
              <CodeXml />
              <span>Source code</span>
            </a>
            <button
              className="help"
              onClick={() => show("help")}
              aria-label="How it works"
            >
              <CircleHelp />
              <span>How it works</span>
            </button>
            <i />
            <button
              className="icon"
              aria-label={dark ? "Light mode" : "Dark mode"}
              onClick={() => {
                setDark(!dark);
                try {
                  localStorage.setItem(
                    "airparcel.theme",
                    dark ? "light" : "dark",
                  );
                } catch {}
              }}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
        </div>
      </header>

      <main className="wrap">
        <div className="top row">
          <div className="heading">
            <h1>File transfer</h1>
            <p>Share between Mac, Windows, Android and iPhone.</p>
          </div>
          <button
            className="device"
            aria-label={"Rename this device, " + name}
            onClick={() => {
              setEdit(name);
              show("rename");
            }}
          >
            <Device os={platform} />
            <span>{name}</span>
            <Pencil className="pencil" />
          </button>
        </div>
        <div className="grid">
          <section
            className={
              "drop" + (drag ? " over" : "") + (queue.length ? " chosen" : "")
            }
            aria-label="Send files"
            onDragOver={(e) => {
              e.preventDefault();
              hover(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node))
                hover(false);
            }}
            onDrop={drop}
          >
            <input
              hidden
              multiple
              type="file"
              ref={input}
              onChange={(e) => {
                add(Array.from(e.target.files || []));
                e.target.value = "";
              }}
            />
            {!queue.length ? (
              <div className="dropbody">
                <img
                  src="/folder.svg"
                  alt=""
                  draggable={false}
                  className="illustration"
                />
                <h2>
                  <span className="desktop">
                    {drag ? "Release to add files" : "Drop files here"}
                  </span>
                  <span className="mobile">Send files</span>
                </h2>
                <p>Photos, videos, documents, and more</p>
                <button
                  className="button primary"
                  onClick={() => input.current?.click()}
                >
                  <Plus />
                  Choose files
                </button>
              </div>
            ) : (
              <>
                <div className="row">
                  <h2>
                    {count(queue.length)} <small>· {total(queue)}</small>
                  </h2>
                  <button className="text" onClick={() => pick([])}>
                    Clear
                  </button>
                </div>
                <div className="list">
                  {queue.map((f, i) => (
                    <div className="entry" key={i}>
                      <FileIcon name={f.name} />
                      <div className="file-detail">
                        <strong>{f.name}</strong>
                        <small>{bytes(f.size)}</small>
                      </div>
                      <button
                        className="icon"
                        aria-label={"Remove " + f.name}
                        onClick={() => pick(queue.filter((_, j) => j !== i))}
                      >
                        <X />
                      </button>
                    </div>
                  ))}
                </div>
                {!connected && (
                  <p className="hint">Pair a device to send these files.</p>
                )}
                <div className="actions">
                  <button
                    className="button"
                    onClick={() => input.current?.click()}
                  >
                    <Plus />
                    Add files
                  </button>
                  <button
                    className="button primary"
                    disabled={sending || connection.state === "connecting"}
                    onClick={send}
                  >
                    {sending
                      ? "Sending…"
                      : connected
                        ? "Send " + count(queue.length)
                        : "Enter code"}
                  </button>
                </div>
              </>
            )}
          </section>
          <section className="card pair" aria-label="Pair devices">
            {connection.state === "waiting" ? (
              <>
                <div className="row">
                  <h2>Pair a device</h2>
                  <button
                    className="icon"
                    title="Get a new code"
                    aria-label="Get a new code"
                    onClick={() => start()}
                  >
                    <RefreshCw />
                  </button>
                </div>
                <p>Scan with a phone or use the code below.</p>
                <div className="qr">
                  <QR value={pairUrl(location.origin, connection.code)} />
                </div>
                <div className="digits">
                  <span>
                    {connection.code.slice(0, 3)} {connection.code.slice(3)}
                  </span>
                  <button
                    className="icon"
                    title="Copy code"
                    aria-label="Copy code"
                    onClick={() => void copyPair("code")}
                  >
                    {copied === "code" ? <Check /> : <Copy />}
                  </button>
                </div>
                <div className="pair-buttons">
                  <button className="button" onClick={enter}>
                    <Keyboard />
                    Enter code
                  </button>
                  <button
                    className="button"
                    onClick={() => void copyPair("link")}
                  >
                    {copied === "link" ? <Check /> : <Link2 />}
                    {copied === "link" ? "Copied" : "Copy link"}
                  </button>
                </div>
              </>
            ) : connected ? (
              <>
                <div className="row">
                  <h2>Paired device</h2>
                  <span className="live">
                    <i />
                    Connected
                  </span>
                </div>
                <div className="state">
                  <span className="device-icon">
                    <Device os={connection.platform} />
                    <CircleCheck />
                  </span>
                  <h2>{connection.name}</h2>
                  <p>
                    <strong>
                      {connection.relay
                        ? "Encrypted relay"
                        : "Direct connection"}
                    </strong>
                    <br />
                    {connection.relay
                      ? "Encrypted chunks pass through temporary storage. Keep both tabs open."
                      : "Keep both tabs open during transfers."}
                  </p>
                </div>
                <button
                  className="button wide"
                  onClick={() => {
                    if (busy) show("disconnect");
                    else start();
                  }}
                >
                  <Unlink />
                  Disconnect
                </button>
              </>
            ) : (
              <>
                <div className="state" role="status">
                  {connection.state === "error" ? (
                    <>
                      <TriangleAlert />
                      <h2>Pairing unavailable</h2>
                      <p>{connection.message}</p>
                      <button className="text" onClick={enter}>
                        Enter another code
                      </button>
                    </>
                  ) : (
                    <>
                      <LoaderCircle className="spin" />
                      <h2>
                        {connection.state === "connecting"
                          ? "Connecting…"
                          : "Getting a code…"}
                      </h2>
                    </>
                  )}
                </div>
                <button className="button wide" onClick={() => start()}>
                  {connection.state === "connecting"
                    ? "Cancel"
                    : "Get a new code"}
                </button>
              </>
            )}
          </section>
        </div>
        <section className="card history">
          <div className="row hist-head">
            <h2>Transfers</h2>
            <div className="tabs" role="group" aria-label="Filter transfers">
              {["All", "Sent", "Received"].map((f) => (
                <button
                  key={f}
                  aria-pressed={f === filter}
                  onClick={() => select(f)}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
          {filtered.length ? (
            filtered.map((i) => (
              <TransferRow
                item={i}
                key={makeKey(i)}
                pause={() => link.current?.pause(i.id)}
                cancel={() => link.current?.cancel(i.id)}
                remove={() => closable(i)}
              />
            ))
          ) : (
            <Empty filter={filter} />
          )}
          {finished.length > 0 && (
            <div className="row history-footer">
              <small>
                {finished.some((i) => i.saved)
                  ? "Save received files before closing this tab."
                  : "This session only"}
              </small>
              <button
                className="text"
                onClick={() => {
                  setTarget(undefined);
                  show("clear");
                }}
              >
                Clear history
              </button>
            </div>
          )}
        </section>
        <footer>
          <ShieldCheck />
          Encrypted transfers<span>·</span>
          {connected && connection.relay
            ? "Temporary relay"
            : "Direct when possible"}
        </footer>
      </main>
      {offer ? (
        <Modal
          title="Incoming files"
          onClose={() => link.current?.cancel(offer.id, "declined")}
        >
          <p>
            {connected ? connection.name : "Your device"} wants to send{" "}
            {count(offer.files.length)} ({total(offer.files)}).
          </p>
          <div className="list">
            {offer.files.map((f, i) => (
              <div key={i} className="entry">
                <FileIcon name={f.name} />
                <div className="file-detail">
                  <strong>{f.name}</strong>
                  <small>{bytes(f.size)}</small>
                </div>
              </div>
            ))}
          </div>
          <p>
            Accept only files you expect. Select Save when each file arrives.{" "}
            {downloads(platform)}
          </p>
          <div className="actions">
            <button
              className="button"
              onClick={() => link.current?.cancel(offer.id, "declined")}
            >
              Decline
            </button>
            <button
              className="button primary"
              onClick={() => void link.current?.accept(offer.id)}
            >
              Accept
            </button>
          </div>
        </Modal>
      ) : modal === "help" ? (
        <Modal title="How it works" onClose={() => show(null)}>
          <div className="guide">
            <Wifi />
            <div>
              <strong>Open Airparcel on both devices</strong>
              <p>
                Use the same sign-in on both devices. Try Safari or Chrome on
                Mac, Chrome or Edge on Windows, Chrome on Android, or Safari on
                iPhone.
              </p>
            </div>
            <ScanLine />
            <div>
              <strong>Pair once</strong>
              <p>
                On one device, choose Enter code and type the six digits from
                the other screen. You can also scan the QR code or use Copy link
                and open it on the second device. Keep the link private. Codes
                expire in 10 minutes.
              </p>
            </div>
            <Files />
            <div>
              <strong>Choose files and send</strong>
              <p>
                Choose up to 100 files and press Send. Accept on the other
                device and keep both screens awake. Either device can send again
                without pairing a second time.
              </p>
            </div>
            <Download />
            <div>
              <strong>Save your downloads</strong>
              <p>
                Select Save for each file before leaving. {downloads(platform)}{" "}
                Allow space for both a temporary copy and the download.
              </p>
            </div>
          </div>
          <p>
            Airparcel tries a direct connection first. If it can’t connect, the
            browser encrypts each packet before relaying it through temporary
            storage. Delivered packets are removed as the receiver acknowledges
            them. Restart interrupted transfers.
          </p>
          <button className="button wide primary" onClick={() => show(null)}>
            Got it
          </button>
        </Modal>
      ) : modal === "link" ? (
        <Modal title="Pairing link" onClose={() => show(null)}>
          {connection.state === "waiting" ? (
            <>
              <p>Copy this private link and open it on your other device.</p>
              <input
                aria-label="Pairing link"
                readOnly
                value={pairUrl(location.origin, connection.code)}
                onFocus={(e) => e.target.select()}
              />
            </>
          ) : (
            <p>This link is no longer active.</p>
          )}
        </Modal>
      ) : modal === "join" ? (
        <Modal title="Enter a code" onClose={() => show(null)}>
          <p>Enter the six digits shown on the other device.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === 6) {
                if (connection.state === "waiting" && code === connection.code)
                  return invalid(true);
                show(null);
                start(code);
              }
            }}
          >
            <input
              className="codebox"
              autoFocus
              inputMode="numeric"
              aria-label="Pairing code"
              placeholder="000 000"
              value={code}
              onChange={(e) => {
                invalid(false);
                typeCode(e.target.value.replace(/\D/g, "").slice(0, 6));
              }}
            />
            {selfCode && (
              <p className="danger">Use the code from the other screen.</p>
            )}
            <button
              className="button wide primary"
              disabled={code.length !== 6}
            >
              <Link2 />
              Connect
            </button>
          </form>
        </Modal>
      ) : modal === "rename" ? (
        <Modal title="Device name" onClose={() => show(null)}>
          <p>This is how your device appears when pairing.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (edit.trim()) {
                rename(edit.trim());
                link.current?.rename(edit.trim());
                show(null);
              }
            }}
          >
            <input
              autoFocus
              maxLength={30}
              value={edit}
              aria-label="Device name"
              onChange={(e) => setEdit(e.target.value)}
            />
            <button className="button wide primary" disabled={!edit.trim()}>
              Save name
            </button>
          </form>
        </Modal>
      ) : modal ? (
        <Modal
          title={
            modal === "clear"
              ? target
                ? "Remove this file?"
                : "Clear transfer history?"
              : "Disconnect device?"
          }
          onClose={() => show(null)}
        >
          <p>
            {modal === "clear"
              ? target
                ? "Save this file first if you want to keep it. Removing it deletes the temporary copy."
                : "This removes finished transfers and their temporary files. Save any downloads you want to keep first."
              : "Any transfers in progress will stop. You’ll need to send them again."}
          </p>
          <div className="actions">
            <button className="button" onClick={() => show(null)}>
              Cancel
            </button>
            <button
              className="button primary"
              onClick={() => {
                if (modal === "clear") clear(target ? [target] : finished);
                else start();
                show(null);
              }}
            >
              {modal === "clear"
                ? target
                  ? "Remove"
                  : "Clear history"
                : "Disconnect"}
            </button>
          </div>
        </Modal>
      ) : null}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  );
}
