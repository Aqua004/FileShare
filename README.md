# FileShare

**Airparcel** is a two-way browser file transfer app. Pair an iPhone with a Windows laptop once, then send documents, photos, videos or other files in either direction. Neither device needs a native app.

## Send a file

1. Open the private app in Edge or Chrome on Windows and Safari on iPhone. Sign in with the same ChatGPT account on each device. Use a trusted Wi-Fi network when possible.
2. Scan the laptop QR code using the iPhone Camera. Alternatively, tap **Enter a code** on one screen and type the six digits on the other. An unused code expires after ten minutes.
3. Select **Choose files** or drop files on the laptop. Review the list, select **Send**, and choose **Accept** on the receiving screen. You can send up to 100 files per batch. For folders, make a ZIP first.
4. Keep both pages open and the phone awake. Pause and resume from the sender while the session is active. You can also cancel the remaining batch.
5. On the receiver, select **Save** for each file before closing the page. Check the browser’s downloads or the Files app on iPhone. Clear history only after saving.

## Large transfers and privacy

- Airparcel tries a direct, ordered WebRTC data channel first. A Cloudflare STUN lookup helps the browsers discover possible connection routes. The pairing server exchanges the session descriptions and ephemeral public keys.
- When a direct route cannot open, both screens show **Encrypted relay**. The browsers derive a fresh AES-GCM key using Web Crypto ECDH P-256. Direction and packet sequence define the nonce. The service temporarily holds encrypted packets in R2. Each packet is removed on acknowledgement. Closing a session requests cleanup. Abandoned relay sessions stop accepting requests after 12 hours and cleanup runs on subsequent pairing requests. No permanent download link is issued.
- Pairing assumes trusted hosting and signaling. There is no independent verification of the exchanged keys. Production expects a private deployment with authenticated user IDs supplied by a trusted gateway. Never trust client-supplied identity headers on a public deployment.
- The sender reads 512 KiB slices into 16 KiB messages with a 3 MiB unacknowledged window. The receiver stores files in browser-private storage and verifies the byte count before reporting completion. A worker supports browsers that only offer synchronous file writes. If disk-backed storage is unavailable, the in-memory fallback allows up to 64 MiB total.
- Free space and browser storage quotas limit transfers. Allow space for both a temporary file and its saved copy. Removing a received transfer removes its temporary copy. Older temporary files are cleaned on a later visit after 24 hours. The history list is session-only. Device name and theme stay in local storage.
- A reload, lost connection or phone suspension can interrupt a transfer. Re-pair and resend affected files. Use a regular browser tab for large transfers.

## Run locally on Windows

For development, install Node.js 24 LTS and Git. In PowerShell run the following commands.

```powershell
git clone https://github.com/Aqua004/FileShare.git
cd FileShare
npm ci
npm run build
npm run db:local
npm run dev
```

Open the local URL printed by the dev server in two tabs. The build creates the local Wrangler configuration. The database command initializes the local migrations. Local dev uses a shared test identity on loopback, with D1 and R2 emulated on disk. Keep the dev server local. The laptop's localhost address will not work on your phone.

For real devices use a private HTTPS deployment with the **DB** D1 and **BUCKET** R2 bindings. Apply the SQL migrations in filename order. This project targets a Vinext Worker with a trusted identity gateway that sets `oai-authenticated-user-id`. A plain static host such as GitHub Pages cannot run the APIs. The public repository omits the owner's private hosting project ID, credentials, and deployment state. GitHub pushes do not automatically deploy.

## Check your changes

```powershell
npm run typecheck
npm test
npm run build
```

The automated suite covers account isolation, single-use room codes, role checks, relay cleanup, encrypted delivery, simultaneous batches, empty files, cancellation, disk failures, pause/resume, and a simulated 1 GiB plus 13 byte transfer compared by SHA-256.

## Code map

| Location | Responsibility |
| --- | --- |
| `app/page.tsx`, `app/panels.tsx` | Responsive file selection, consent, progress, download and session history |
| `lib/pairing.ts`, `lib/rooms.ts` | One-time pairing, signaling and transport selection |
| `lib/transfer.ts`, `lib/storage.ts` | Chunking, acknowledgements and browser storage |
| `lib/relay.ts`, `lib/mailbox.ts` | Encrypted fallback and short-lived packet queue |
| `app/api`, `db`, `drizzle` | Worker endpoints, schema and migrations |
| `tests` | Node's built-in test runner and SQLite integration checks |

The QR encoder is adapted from qrcode-terminal and Kazuhiko Arase's QRCode for JavaScript. Attribution and license files are in `vendor/qr`. Inter font subsets are distributed with their license in `public/fonts`.
