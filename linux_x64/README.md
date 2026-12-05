# Linux x86_64 helpers

`ipatool-v5` is the official Sorvigolova/ipatool 1.3.6 release and is selected by default. SAP signing and KBSync are embedded; it needs no separate signer. Release provenance and checksums are recorded in `SOURCE.json`.

Since 1.3.6 the engine never caches the kbsync blob in `~/.ipatool/account`: it is generated fresh (about 3 seconds) on every run. That removes the torn-write race that corrupted the account file when several read-only commands (`list-versions`, `get-version-metadata`) ran in parallel. The `kbsync --refresh` flag no longer exists, and the command always reports `"source": "generated"`.

`ipatool` here is the Go sapfix build. Apple rejects unsigned Store authenticate with HTTP 403.

Place a Linux-compatible `sapsigner` next to `ipatool` (or set `IPATOOL_SAP_HELPER`). The helper signs `X-Apple-ActionSignature` the same way Windows does. Without it, login may work but App Store restore/version checks cannot authenticate.

The full Signum `.deb` / AppImage must be built on a Linux machine (`scripts/build-linux.sh`).
