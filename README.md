# FileShare · Airparcel

Airparcel is an [MIT-licensed](LICENSE) web app for sending large files between two browsers. Pair once, then either device can send documents, photos, videos or other files. Each incoming batch requires approval.

| Devices | Suggested browsers | How to pair |
| --- | --- | --- |
| Mac ↔ Windows | Safari or Chrome ↔ Edge or Chrome | Enter the six-digit code or open the pairing link |
| Mac ↔ Android | Safari or Chrome ↔ Chrome | Scan the Mac’s QR code or enter the code |
| Windows ↔ Windows | Edge or Chrome on both PCs | Enter the code or copy the link to the other PC |
| iPhone ↔ Windows | Safari ↔ Edge or Chrome | Use the iPhone Camera or enter the code |
| Android ↔ Windows | Chrome ↔ Edge or Chrome | Scan the PC’s QR code or enter the code |

These are examples. The same two-way protocol works independently of device labels. Use up-to-date browsers and an HTTPS address for separate devices. See [testing](#testing) for the extent of automated coverage.

## Send a file

1. Open the **same Airparcel instance** on both devices. On the private account-based deployment, sign in to the same account. On a self-hosted instance, use its own login. A trusted Wi-Fi network gives a direct connection the best chance.
2. Leave one screen showing **Pair a device**. On the other, choose **Enter code** and type the six digits from the first screen. You can also scan the QR code or use **Copy link** and open the link on the other device. Keep the code and link private. Each code works once and expires after ten minutes if unused.
3. Check the connected device name. Select your own name to rename your device. Two Windows computers get distinct labels by default.
4. Select **Choose files** or drop files on the page. Review the list, choose **Send**, then **Accept** on the receiving device. A batch can include up to 100 files, subject to a 15,000-byte metadata limit. Zip folders first.
5. Keep both pages open and the phone awake. The sender can pause and resume during the session. Either side can cancel the remaining batch.
6. Choose **Save** for each received file before clearing history or closing the page. Look in Downloads in Finder, File Explorer or the phone’s Files app. Supported browsers also offer **Share** for compatible files.
7. To send something back, select files on the other device. You can stay paired.

## Run your own copy

Use Node.js 24 and Git. Run these commands in PowerShell or a terminal.

```sh
git clone https://github.com/Aqua004/FileShare.git
cd FileShare
npm ci
npm run standalone
```

Open [http://localhost:8787](http://localhost:8787) in two tabs to try a transfer. This starts a local Node server with an in-memory SQLite database. It needs no hosted account or cloud storage. It listens on loopback only. Each device has its own localhost, so use HTTPS for a second device.

### Connect two physical devices

Run one server on a trusted network. Choose a hostname that both devices can reach and a certificate they both trust. Set these environment variables before starting the server.

| Variable | What to set |
| --- | --- |
| `AIRPARCEL_ORIGIN` | Exact HTTPS origin including any nonstandard port, for example `https://files.example.org:8787` |
| `AIRPARCEL_PASSWORD` | A unique random password, 16–128 printable ASCII characters without spaces. Keep it out of the repository. |
| `AIRPARCEL_CERT` | Path to the full PEM certificate chain for direct HTTPS |
| `AIRPARCEL_KEY` | Path to its private PEM key for direct HTTPS |
| `PORT` | Optional server port, default `8787` |

For example, with your own hostname and certificate files, use PowerShell 7 from the project directory.

```powershell
$env:AIRPARCEL_ORIGIN = 'https://files.example.org:8787'
$env:AIRPARCEL_CERT = 'C:\certs\fullchain.pem'
$env:AIRPARCEL_KEY = 'C:\certs\privkey.pem'
$env:AIRPARCEL_PASSWORD = Read-Host 'Choose a long random password' -MaskInput
npm run standalone
```

Open your configured HTTPS address on both devices. The username is `airparcel`. Both devices use the same password. With both certificate paths set, Node listens on all IPv4 interfaces. Restrict access to your trusted network. The standalone server is for one trusted group and uses a single shared identity. It does not provide separate user accounts. Restarting the process discards all rooms and queued packets.

If your existing reverse proxy handles TLS on the same host, set the HTTPS origin and password and leave both certificate variables unset. Proxy to `127.0.0.1:8787`, preserve the external Host, Origin and Authorization headers, and disable caching. Avoid logging pairing links, credentials or request bodies. A static hosting service alone cannot run the pairing and relay APIs.

## Large transfers and privacy

- The browsers try an ordered WebRTC data channel first. A Cloudflare STUN lookup helps discover connection routes. The pairing server exchanges session descriptions and public keys. It can see connection metadata.
- If WebRTC is unavailable or fails to connect, both screens show **Encrypted relay**. The browsers derive a fresh AES-GCM key using Web Crypto ECDH P-256. Direction and sequence determine each packet’s nonce. Pairing relies on trusted hosting and signaling. There is no independent verification of exchanged keys.
- The standalone relay holds up to 64 MiB of encrypted packets **in flight** across sessions. Acknowledgements release packets as the file moves, so this does not cap total file size. The Worker uses temporary R2 objects. Closing a session requests cleanup. Abandoned relay sessions expire after 12 hours. The standalone server sweeps expired rooms every minute and the Worker cleans up on subsequent pairing requests.
- The sender reads 512 KiB slices and sends 16 KiB messages with a 3 MiB unacknowledged window. The receiver uses browser-private storage when possible and verifies byte counts. If disk-backed storage is unavailable, the in-memory fallback allows up to **64 MiB total** on the receiving page.
- Allow free space for the temporary copy and the saved file. Old temporary files are cleaned on a later visit after 24 hours. Transfer history lasts for the session. Device name and theme stay in local storage. Filenames may be adjusted for compatibility, including reserved Windows names and unsupported characters.
- If the phone sleeps or either page reloads, re-pair and resend any interrupted file. For large transfers, use a regular browser tab and keep both screens awake.

## Worker development

The alternative Worker build uses Vinext, a D1 binding named `DB` and an R2 binding named `BUCKET`. After `npm ci`, run the commands below and open the printed address in two tabs.

```sh
npm run build
npm run db:local
npm run dev
```

Local development uses a shared test identity on loopback. For production, apply the migrations in `drizzle/` in order and put the Worker behind a trusted gateway that authenticates users, strips incoming identity headers and sets `oai-authenticated-user-id` itself. Keep the Worker inaccessible by any route that bypasses the gateway. Deployment identifiers, credentials and private hosting state are excluded from the public project.

## Testing

```sh
npm run typecheck
npm test
npm run build:standalone
npm run build
```

Tests simulate device identification and two-way delivery over ordered channels for the five combinations above. They also run both sides of an encrypted relay transfer through the standalone HTTP adapter, check account isolation and code reuse, and compare SHA-256 digests for a simulated 1 GiB plus 13 byte transfer. Browser simulations do not establish real-device compatibility. See [CONTRIBUTING.md](CONTRIBUTING.md) for manual checks.

## Project guide

| Location | Responsibility |
| --- | --- |
| `app/page.tsx`, `app/panels.tsx`, `app/device.ts` | File selection, consent, device labels, progress and downloads |
| `lib/pairing.ts`, `lib/rooms.ts` | Pairing, signaling and transport selection |
| `lib/transfer.ts`, `lib/storage.ts`, `lib/names.ts` | Chunking, acknowledgements, browser storage and portable filenames |
| `lib/relay.ts`, `lib/mailbox.ts` | Encrypted fallback and packet queue |
| `self-host/` | Standalone Node server, SQLite adapter and Vite entry point |
| `app/api/`, `db/`, `drizzle/` | Worker endpoints, schema and migrations |

## License and contributions

Contributions are welcome. Read the [contributor guide](CONTRIBUTING.md) and [MIT license](LICENSE). Retain the copyright and permission notices when redistributing the software. The QR encoder is adapted from qrcode-terminal and Kazuhiko Arase’s QRCode for JavaScript. Its notices are in [vendor/qr](vendor/qr). Inter font subsets include their [own license](public/fonts/OFL.txt).
