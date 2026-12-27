import { Encoder } from "../vendor/qr/encoder";
import { useMemo } from "react";
export default function QR({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const qr = new Encoder(0, 0);
    qr.addData(value);
    qr.make();
    const path = qr.modules
      .map((row, y) =>
        row
          .map((black, x) =>
            black ? "M" + (x + 4) + " " + (y + 4) + "h1v1h-1Z" : "",
          )
          .join(""),
      )
      .join("");
    return { size: qr.modules.length + 8, path };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label="Pairing QR code"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#101c38" />
    </svg>
  );
}
