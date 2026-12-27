// Choose a basename that can be saved on Windows, macOS and Android.
// Truncate on a UTF-8 boundary while preserving ordinary file extensions.
const encoder = new TextEncoder();
function fit(value: string, limit: number) {
  let used = 0,
    out = "";
  for (const character of value) {
    used += encoder.encode(character).byteLength;
    if (used > limit) break;
    out += character;
  }
  return out;
}
export function saneName(n: string) {
  let name =
    n
      .normalize("NFC")
      .replace(/[\x00-\x1F\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, "_")
      .trim()
      .replace(/[. ]+$/, "") || "file";
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name))
    name = "_" + name;
  const ext = name.match(/\.[a-z0-9]{1,16}$/i)?.[0] ?? "";
  return (
    fit(name.slice(0, name.length - ext.length), 240 - ext.length).replace(
      /[. ]+$/,
      "",
    ) + ext || "file"
  );
}

// Files in browser-private storage have generated names and often no MIME type.
// Give the native share sheet a hint without rendering incoming content.
const types = new Map(
  Object.entries({
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    heic: "image/heic",
    gif: "image/gif",
    avif: "image/avif",
    pdf: "application/pdf",
    txt: "text/plain",
    csv: "text/csv",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    mp4: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }),
);
export function shareType(name: string) {
  return (
    types.get(name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? "") ??
    "application/octet-stream"
  );
}
