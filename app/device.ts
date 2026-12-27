export const platforms = [
  "Windows",
  "macOS",
  "Android",
  "iPhone",
  "iPad",
  "ChromeOS",
  "Linux",
  "Other",
] as const;
export type Platform = (typeof platforms)[number];

export function toPlatform(value: unknown): Platform {
  return platforms.find((p) => p === value) ?? "Other";
}

// Platform hints affect presentation only. Actual features are detected separately.
export function detect(
  nav: Pick<Navigator, "userAgent" | "maxTouchPoints"> & {
    userAgentData?: { platform?: string };
  } = navigator,
): Platform {
  const agent = nav.userAgent;
  const hint = nav.userAgentData?.platform || "";
  if (/iPhone|iPod/.test(agent)) return "iPhone";
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && nav.maxTouchPoints > 1))
    return "iPad";
  if (hint === "Android" || /Android/.test(agent)) return "Android";
  if (hint === "Windows" || /Windows/.test(agent)) return "Windows";
  if (hint === "macOS" || /Mac/.test(agent)) return "macOS";
  if (hint === "Chrome OS" || /CrOS/.test(agent)) return "ChromeOS";
  if (/Linux/.test(agent)) return "Linux";
  return "Other";
}
export const label: Record<Platform, string> = {
  Windows: "Windows PC",
  macOS: "Mac",
  Android: "Android",
  iPhone: "iPhone",
  iPad: "iPad",
  ChromeOS: "Chromebook",
  Linux: "Linux PC",
  Other: "My device",
};
export function deviceName(
  os: Platform,
  saved: string | null,
  random = crypto.getRandomValues(new Uint16Array(1))[0],
) {
  if (saved?.trim() && saved !== label[os]) return saved;
  // A short local badge distinguishes, for example, two Windows laptops.
  const suffix = (random % 46656).toString(36).padStart(3, "0").toUpperCase();
  return label[os] + " · " + suffix;
}
export function downloads(os: Platform) {
  switch (os) {
    case "macOS":
      return "On Mac, open Downloads in Finder or check your browser’s downloads.";
    case "Windows":
      return "On Windows, check Downloads in File Explorer or press Ctrl + J in your browser.";
    case "Android":
      return "On Android, look in Files under Downloads. If Share is available, you can open a file in another app.";
    case "iPad":
    case "iPhone":
      return "Open the Files app and check Downloads. You can also use Share when available.";
    default:
      return "Check your browser’s downloads for the saved file.";
  }
}

export function pairUrl(origin: string, code: string) {
  return new URL("/?join=" + code, origin).href;
}

export function bytes(n: number) {
  if (!n) return "0 B";
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return (
    +(n / 1024 ** i).toFixed(i > 0 ? 1 : 0) +
    " " +
    ["B", "KB", "MB", "GB", "TB"][i]
  );
}
