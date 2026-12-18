# Linux x86_64 helpers

`ipatool-v5` is selected by default. Linux packages bundle **1.3.8-signum.1** (Sorvigolova/ipatool 1.3.8 + Signum patches 0001-0009). SAP signing and KBSync are embedded; it needs no separate signer.

**glibc:** `build-ipatool-cpp.yml` builds on Ubuntu 22.04 and checks the glibc baseline before `scripts/install-device-tools.py` installs that artifact and the IPA_Downloader 4.6.5 support files.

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
