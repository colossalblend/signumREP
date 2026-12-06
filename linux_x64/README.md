# Linux x86_64 helpers

`ipatool-v5` is selected by default. Users get the Signum build **1.3.7-signum.1** (Sorvigolova/ipatool 1.3.7 + Signum patches 0001-0006) through the managed tool update; the upstream 1.3.7 release is the bundled fallback. SAP signing and KBSync are embedded; it needs no separate signer. Provenance and checksums are recorded in `SOURCE.json`.

**glibc:** upstream 1.3.7 was built on Ubuntu 26.04 and needs glibc 2.43, so it does not start on Ubuntu 22.04/24.04 or Debian 12/13. The Signum build (Actions run 47650434219, ubuntu-22.04) needs glibc 2.34 at most. Put that build here as `ipatool-v5` (sha256 `ee5a184bde81c8120145258666a6155d57a2e4881b50be7e3a8db43e28411ef8`) before building the next .deb/AppImage.

## What 1.3.7 changes on Linux

**System proxy is now detected by the engine itself.** Stage 1 is the usual `HTTPS_PROXY` / `https_proxy` / `ALL_PROXY` / `all_proxy` environment variables, handled by libcurl. Stage 2 is new: if none of those is set, the engine asks **libproxy** for the proxy that applies to the target URL, which covers GNOME (GSettings), KDE, NetworkManager and PAC/WPAD.

`libproxy.so.1` is loaded with `dlopen` at runtime, so it is **optional**. Without it the engine simply uses the environment variables and otherwise connects directly. Package it as a *Recommends* (`libproxy1v5` on Debian/Ubuntu, `libproxy` on Fedora/Arch) in the `.deb` and AppImage, never as a hard dependency.

If the resolved proxy cannot be reached at all (DNS failure, refused TCP connect, failed CONNECT/SOCKS handshake), the engine retries that request once **directly**. A stale proxy entry in the desktop settings no longer looks like a dead internet connection.

**Certificate pinning.** `init.itunes.apple.com` and `auth.itunes.apple.com` are verified against an Apple CA bundle embedded in the binary instead of `/etc/ssl/certs`. Anything that re-signs TLS for those hosts (mitmproxy, a filtering gateway) will now fail sign-in. Set `IPATOOL_NO_PIN=1` to fall back to the system store when debugging.

**KBSync** (since 1.3.6) is never cached in `~/.ipatool/account`: it is generated fresh (about 3 seconds) on every run. That removes the torn-write race that corrupted the account file when several read-only commands (`list-versions`, `get-version-metadata`) ran in parallel. The `kbsync --refresh` flag no longer exists, and the command always reports `"source": "generated"`.

## Other binaries here

`ipatool` is the Go sapfix build. Apple rejects unsigned Store authenticate with HTTP 403.

Place a Linux-compatible `sapsigner` next to `ipatool` (or set `IPATOOL_SAP_HELPER`). The helper signs `X-Apple-ActionSignature` the same way Windows does. Without it, login may work but App Store restore/version checks cannot authenticate.

The full Signum `.deb` / AppImage must be built on a Linux machine (`scripts/build-linux.sh`).
