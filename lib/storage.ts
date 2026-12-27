// Use a disk-backed file so a large video never needs one giant ArrayBuffer.
export type Saved = { blob: Blob; remove: () => Promise<void> };
export type Sink = {
  write: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
  finish: () => Promise<Saved>;
  abort: () => Promise<void>;
};
const maxMemory = 64 * 1024 * 1024;
let reserved = 0;
const bucket = "airparcel-inbox";

async function folder() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(bucket, { create: true });
}

export async function cleanOldFiles() {
  try {
    const dir = await folder();
    const items = (
      dir as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
    ).keys();
    for await (const name of items) {
      const stamp = Number(name.split("-")[0]);
      if (stamp > 0 && stamp < Date.now() - 86400000)
        await dir.removeEntry(name).catch(() => {});
    }
  } catch {
    /* Storage may be disabled in private browsing. */
  }
}

async function legacyWriter(key: string) {
  const worker = new Worker("/storage-worker.js");
  let fail: (() => void) | undefined;
  function run(msg: {
    open?: string;
    bytes?: Uint8Array<ArrayBuffer>;
    close?: boolean;
  }) {
    return new Promise<void>((resolve, reject) => {
      fail = () => {
        worker.terminate();
        reject(new Error("Storage unavailable"));
      };
      worker.onerror = fail;
      worker.onmessage = (e) => (e.data ? resolve() : fail?.());
      worker.postMessage(msg, msg.bytes ? [msg.bytes.buffer] : []);
    });
  }
  await run({ open: key });
  return {
    write: (bytes: Uint8Array<ArrayBuffer>) => run({ bytes }),
    async close() {
      await run({ close: true });
      worker.terminate();
    },
    async abort() {
      fail?.();
      worker.terminate();
    },
  };
}

export async function createSink(size: number): Promise<Sink> {
  const key = Date.now() + "-" + crypto.randomUUID();
  let dir: FileSystemDirectoryHandle | undefined;
  try {
    dir = await folder();
    const handle = await dir.getFileHandle(key, { create: true });
    const writer =
      typeof handle.createWritable === "function"
        ? await handle.createWritable()
        : await legacyWriter(key);
    const remove = async () => {
      await dir?.removeEntry(key).catch(() => {});
    };
    return {
      write: (bytes) => writer.write(bytes),
      async finish() {
        await writer.close();
        const blob = await handle.getFile();
        if (blob.size !== size) throw new Error("Incomplete file");
        return { blob, remove };
      },
      async abort() {
        await writer.abort().catch(() => {});
        await remove();
      },
    };
  } catch {
    await dir?.removeEntry(key).catch(() => {});
    if (size + reserved > maxMemory)
      throw new Error(
        "Use a recent browser in a regular tab and check free space.",
      );
    reserved += size;
    const blocks: Uint8Array<ArrayBuffer>[] = [];
    let released = false;
    const remove = async () => {
      if (!released) {
        reserved -= size;
        released = true;
        blocks.length = 0;
      }
    };
    return {
      async write(bytes) {
        blocks.push(bytes);
      },
      async finish() {
        const blob = new Blob(blocks);
        blocks.length = 0;
        return { blob, remove };
      },
      abort: remove,
    };
  }
}
