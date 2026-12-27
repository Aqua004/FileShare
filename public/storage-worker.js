// Compatibility path for browsers with synchronous OPFS access in a worker
// but no FileSystemFileHandle.createWritable on the page.
let writer;
let offset = 0;
self.onmessage = async ({ data }) => {
  try {
    if (data.open) {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle("airparcel-inbox");
      const file = await dir.getFileHandle(data.open);
      writer = await file.createSyncAccessHandle();
      writer.truncate(0);
    } else if (data.close) {
      writer.flush();
      writer.close();
      writer = undefined;
    } else {
      let cursor = 0;
      while (cursor < data.bytes.length) {
        const n = writer.write(data.bytes.subarray(cursor), { at: offset });
        if (!n) throw new Error("Storage full");
        offset += n;
        cursor += n;
      }
    }
    self.postMessage(true);
  } catch {
    try {
      writer?.close();
    } catch {}
    self.postMessage(false);
  }
};
