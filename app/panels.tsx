import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  File,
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
import { bytes } from "./device";
import type { Item, Transfer } from "../lib/transfer";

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

export function Device({ name }: { name: string }) {
  const Icon = /iPhone|Android|phone/i.test(name)
    ? Smartphone
    : /iPad|tablet/i.test(name)
      ? Tablet
      : /PC/.test(name)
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
          : [File, "blue"];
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
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!item.saved) return;
    const blob = item.saved.blob;
    const href = URL.createObjectURL(
      blob.slice(0, blob.size, "application/octet-stream"),
    );
    setUrl(href);
    return () => {
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    };
  }, [item.saved]);
  return url ? (
    <a className="button mini" href={url} download={item.name}>
      <Download />
      Save
    </a>
  ) : null;
}

export function TransferRow({
  item: i,
  transfer,
  remove,
}: {
  item: Item;
  transfer?: Transfer;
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
              onClick={() => transfer?.pause(i.id)}
            >
              {i.status === "paused" ? <Play /> : <Pause />}
            </button>
          )}
          <button
            className="icon"
            aria-label="Cancel batch"
            title="Cancel remaining files"
            onClick={() => transfer?.cancel(i.id)}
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
