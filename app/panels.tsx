import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Share2,
  File as GenericFile,
  FileText,
  Headphones,
  ImageIcon,
  Video,
  X,
  Smartphone,
  Laptop,
  Monitor,
  Tablet,
  Download,
  Play,
  Pause,
  Inbox,
  ArrowUpRight,
  ArrowDownLeft,
} from "lucide-react";
import { bytes, type Platform } from "./device";
import { shareType } from "../lib/names";
import type { Item } from "../lib/transfer";

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="inside">
        <div className="row">
          <h2 id="title">{title}</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Device({ os }: { os: Platform }) {
  const Icon =
    os === "iPad"
      ? Tablet
      : os === "Android" || os === "iPhone"
        ? Smartphone
        : os === "Windows" || os === "Linux"
          ? Monitor
          : Laptop;
  return <Icon />;
}

export function FileIcon({ name }: { name: string }) {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  const [Icon, className] = /^(png|jpg|jpeg|gif|webp|heic|avif)$/.test(ext)
    ? [ImageIcon, "green"]
    : /^(mkv|avi|mp4|mov|webm)$/.test(ext)
      ? [Video, "orange"]
      : /^(wav|mp3|ogg|flac|m4a)$/.test(ext)
        ? [Headphones, "purple"]
        : /^(pdf|doc|docx|txt|md|xlsx|csv)$/.test(ext)
          ? [FileText, "blue"]
          : [GenericFile, "blue"];
  return (
    <span className={"file-icon " + className}>
      <Icon />
    </span>
  );
}

export function active(i: Item) {
  return ["offered", "waiting", "sending", "receiving", "paused"].includes(
    i.status,
  );
}

function DownloadLink({ item }: { item: Item }) {
  const [error, setError] = useState(false);
  const download = useRef<HTMLAnchorElement>(null);
  const blob = item.saved?.blob;
  const share = useMemo(() => {
    if (
      !blob ||
      typeof navigator.canShare !== "function" ||
      typeof navigator.share !== "function"
    )
      return;
    try {
      const file = new window.File([blob], item.name, {
        type: shareType(item.name),
      });
      if (navigator.canShare({ files: [file] })) return file;
    } catch {
      /* Native file sharing is optional. */
    }
  }, [blob, item.name]);
  useEffect(() => {
    const anchor = download.current;
    if (!blob || !anchor) return;
    const href = URL.createObjectURL(
      blob.slice(0, blob.size, "application/octet-stream"),
    );
    anchor.href = href;
    return () => {
      anchor.removeAttribute("href");
      // Let a download already handed to the browser finish after unmount.
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    };
  }, [blob]);
  return (
    <>
      {share && !error && (
        <button
          className="icon"
          title="Share file"
          aria-label={"Share " + item.name}
          onClick={async () => {
            try {
              await navigator.share({ files: [share] });
            } catch (e) {
              if ((e as Error).name !== "AbortError") setError(true);
            }
          }}
        >
          <Share2 />
        </button>
      )}
      <a className="button mini" ref={download} download={item.name}>
        <Download />
        Save
      </a>
      {error && (
        <small role="status" className="share-error">
          Sharing unavailable. Use Save.
        </small>
      )}
    </>
  );
}

export function TransferRow({
  item: i,
  pause,
  cancel,
  remove,
}: {
  item: Item;
  pause: () => void;
  cancel: () => void;
  remove: () => void;
}) {
  const sent = i.direction === "sent";
  const busy = active(i);
  const moving = ["sending", "receiving", "paused"].includes(i.status);
  const percent = i.size ? Math.floor((100 * i.bytes) / i.size) : 0;
  const labels = {
    offered: "Awaiting approval",
    waiting: "Queued",
    sending: "Sending",
    receiving: "Receiving",
    paused: "Paused",
    done: sent ? "Sent" : "Received",
    cancelled: "Cancelled",
    declined: "Declined",
    failed: "Failed",
  };
  return (
    <div className="entry">
      <FileIcon name={i.name} />
      <div className="file-detail">
        <strong title={i.name}>{i.name}</strong>
        <div className={"sub " + (i.status === "failed" ? "danger" : "")}>
          {sent ? <ArrowUpRight /> : <ArrowDownLeft />}
          {labels[i.status]} · {moving ? percent + "% of " : ""}
          {bytes(i.size)}
        </div>
        {i.error && <small>{i.error}</small>}
        {moving && (
          <progress value={i.bytes} max={i.size || 1} aria-label={i.name} />
        )}
      </div>
      {busy ? (
        <>
          {sent && moving && (
            <button
              className="icon"
              aria-label={i.status === "paused" ? "Resume" : "Pause"}
              onClick={pause}
            >
              {i.status === "paused" ? <Play /> : <Pause />}
            </button>
          )}
          <button
            className="icon"
            aria-label="Cancel batch"
            title="Cancel remaining files"
            onClick={cancel}
          >
            <X />
          </button>
        </>
      ) : (
        <>
          {i.saved ? (
            <DownloadLink item={i} />
          ) : i.status === "done" ? (
            <Check className="success" />
          ) : null}
          <button
            className="icon"
            aria-label="Remove transfer"
            onClick={remove}
          >
            <X />
          </button>
        </>
      )}
    </div>
  );
}

export function Empty({ filter }: { filter: string }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Inbox />
      </span>
      <div>
        <strong>
          {filter === "All"
            ? "No transfers yet"
            : "No " + filter.toLowerCase() + " files yet"}
        </strong>
        <p>
          {filter === "All"
            ? "Files you send or receive will appear here."
            : "Try another filter to see more transfers."}
        </p>
      </div>
    </div>
  );
}
