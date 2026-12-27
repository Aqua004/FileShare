# Contributing to FileShare

Small, focused fixes and real-device reports are welcome. Start with the [local setup](README.md#run-your-own-copy). Use a recent Node.js 24 release.

## Report a problem

Include both operating systems and browser versions, transfer direction, approximate file sizes, pairing method, and whether the app displayed a direct connection or encrypted relay. Describe what happened and what you expected. Reproduce with disposable files when possible.

Remove codes, QR images, private URLs, filenames, access tokens and personal data from logs and screenshots. For a security problem, contact the maintainer privately before sharing details publicly.

## Submit a change

1. Fork the repository and create a short-lived branch from `main`.
2. Keep protocol changes compatible with both the Node and Worker backends. Use feature detection for browser capabilities and keep device labels presentational.
3. Add a regression test under `tests/`. Run `npm run typecheck`, `npm test`, `npm run build:standalone` and `npm run build`.
4. Open a pull request explaining what changed, how you tested it, and which devices you actually used. Keep secrets, generated builds and uploaded files out of commits.

## Check a transfer on real hardware

Use two devices with the same private HTTPS instance. Good combinations include Mac and Windows, Mac and Android, two Windows PCs, Windows and Android, and iPhone and Windows.

- Pair by code with no camera. Try the link or QR method separately. Check that a used code cannot pair another tab.
- Confirm the device labels and try renaming one machine. Send an empty file, a Unicode filename and a large video. Check that declining transfers no bytes.
- Accept another batch, pause and resume, then save each file. Compare the original and downloaded file sizes and SHA-256 digests where possible. On Windows use `Get-FileHash` and on macOS use `shasum -a 256`.
- Send a file in the other direction without pairing again. Test a cancellation and a fresh transfer afterward.
- Check both phone and desktop layouts, including the Save action when the native share sheet is unavailable. Record which transport was actually used.
