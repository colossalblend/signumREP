# Signum — Tauri port

Новая версия Signum находится в корне репозитория. Исходная Python/Flet-версия сохранена рядом как эталон поведения.

## Архитектура

```text
React pages/components
        │ typed invoke + Tauri events
        ▼
Rust commands ──► Signum PHP API
        │
        ├──► ipatool (Apple ID, purchase, download)
        └──► libimobiledevice (pair, info, list, install, archive)
```

- React отвечает только за отображение, маршруты и локальное состояние форм.
- HTTP к `main.php`, `info.php` и `ota.php` выполняет Rust; CORS фронтенду не нужен.
- Команды установки не блокируют WebView: они добавляют задания в Rust-очередь и сразу возвращают `jobId`.
- Один backend worker последовательно выполняет `purchase → download → install`. Это исключает конфликт `cookies.lock` и конкурирующие USB-операции.
- stdout/stderr процессов читаются асинхронно. Rust извлекает проценты и посылает `install-progress`; страница «Установки» подписана через `listen`.
- Пароль Apple ID передаётся по локальному Tauri IPC только в момент входа, не логируется и не сохраняется. Служебная passphrase ipatool хранится в Windows Credential Manager/macOS Keychain через `keyring`.
- Настройки лежат в системной папке конфигурации приложения; IPA-кэш — в app data, если пользователь не выбрал другой путь.

## Разработка

Требуются Node.js 20+, Rust stable и системные зависимости Tauri 2.

```powershell
npm install
npm run tauri dev
```

### Сборки по ОС (каждая платформа — на своей машине)

| ОС | Где собирать | Команда | Артефакт |
|----|----------------|---------|----------|
| **Windows** | Windows | `npm run build:win` | `SignumSetup.exe` (свой установщик) |
| **macOS** | Mac | `npm run build:mac` или `scripts/build-mac.sh` | `.dmg` |
| **Linux** | Linux (не WSL как основной путь) | `npm run build:linux` или `scripts/build-linux.sh` | `.AppImage`, `.deb` |

CI: `.github/workflows/build-linux.yml`, `build-macos.yml`, `build-mac-tools.yml` (macOS-сборка и нативные `kbsync`/`zsign`/device-tools) и `build-mac-app.yml`. Windows-инструменты собираются в форке `colossalblend/ipatool`.

```powershell
# Windows
npm run build:win
```

```bash
# macOS (только на Mac)
./scripts/build-mac.sh
# или: npm run build:mac
```

```bash
# Linux (только на Linux)
./scripts/build-linux.sh
# или: npm run build:linux
```

## Android

Нативное приложение: каталог с быстрым кэшем, единый ipatool-cpp для входа в
Apple ID/2FA, покупок, ownership, версий и IPA-загрузок, несколько Apple ID,
история покупок, восстановление приложений, выбор совместимой версии для iOS,
очередь с паузой/отменой/повтором, экспорт IPA и установка на iPhone по USB,
Wi‑Fi или локальному серверу. Реальные Apple ID, покупка и физический iPhone
проверяются отдельно от hosted CI.

```text
android/          # Android Studio → Open
```

Сборка Android выполняется удалённым workflow GitHub Actions
`.github/workflows/build-android.yml`: unit tests, signed release APK и hosted
emulator smoke test. Локальные Gradle-сборки и эмуляторы для проекта не
запускаются.

Нужны кабель OTG и разрешение USB. На iPhone — «Доверять».

`ipatool` / `idevice*` на Windows бандлятся из `apple-tools/windows-x64/`.

**macOS:**
- `brew install libimobiledevice ideviceinstaller`
- ipatool в ресурсах: `apple-tools/macos-arm64/v2/`, `apple-tools/macos-x64/v2/`

**Linux:**
- `usbmuxd`, `libimobiledevice-utils`, `ideviceinstaller` (apt)
- положите Linux-бинарь `ipatool` в `linux_x64/` (x86_64) или `linux_arm64/`
- для App Store restore нужен ipatool-cpp с поддержкой SAP/KBSync внутри бинаря
- без бандла Signum ищет `ipatool` / `idevice*` в PATH

**Windows:**
- инструменты из `apple-tools/windows-x64/`
- Apple Mobile Device Support / iTunes / iCloud — для USB и anisette

Для Android нативный App Store-движок `libipatool.so` собирается в GitHub
Actions для `arm64-v8a` и `x86_64`, затем автоматически кладётся в APK. Старые
`libsapsigner.so` и `assets/sap/*` больше не используются.

## Сторонние компоненты и источники

### Apple ID, App Store, подпись

| Компонент | Версия | Откуда берётся | Назначение |
|-----------|--------|----------------|------------|
| **ipatool-cpp** (движок v5) | 1.3.8-signum | Вендорные исходники [Sorvigolova/ipatool](https://github.com/Sorvigolova/ipatool) в `third_party/ipatool-cpp/` + патчи Signum, собираются `.github/workflows/build-ipatool-cpp.yml` и `build-android.yml` | вход в Apple ID, 2FA, покупки, `list-versions`, история и скачивание IPA; SAP/KBSync внутри бинаря |
| **ipatool** Go (движок v4) | legacy | исторический desktop fallback | только старые desktop-сборки |
| **KBSync / SAP** | встроены в ipatool-cpp | исходники ipatool-cpp и патчи Signum | FairPlay и `X-Apple-ActionSignature` |
| **Unicorn Engine** | встроенная зависимость ipatool-cpp | [unicorn-engine/unicorn](https://github.com/unicorn-engine/unicorn) | FairPlay-компонент нативного ipatool |
| **zsign** | upstream | [zhlynn/zsign](https://github.com/zhlynn/zsign) (`build/macos`) | переподпись IPA |
| **anisette** | legacy | старый Kotlin-клиент Android удалён | не входит в Android App Store flow |
| **IPA_Downloader** | 4.6.2 | [kda2495/IPA_Downloader](https://github.com/kda2495/IPA_Downloader/releases/tag/4.6.2) (device-tools побайтно те же, что в 4.5.1; SHA-256 перепроверены) | актуальные `ideviceinfo`, `ideviceinstaller`, `idevice_id`, `idevicepair`; Wi‑Fi-подключение с приоритетом USB |
| **libimobiledevice / libplist / usbmuxd** | brew/apt | [libimobiledevice](https://github.com/libimobiledevice) | USB: pairing, info, install |
| **isideload** | 0.2.25 | [nab138/isideload](https://github.com/nab138/isideload), вендорен в `src-tauri/vendor/isideload` | sideload/установка из Rust |
| **Apple Mobile Device Support / iTunes / iCloud** | — | apple.com | USB и anisette на Windows |

Контрольные суммы и версии разложенных инструментов — в `apple-tools/*/SOURCE.json`.

### Десктопный стек

- **Frontend:** React 18.3, React Router 7, Vite 6, TypeScript 5.6, Tailwind CSS 3.4, lucide-react, qrcode, javascript-obfuscator.
- **Rust / Tauri 2:** `tauri`, `tauri-plugin-dialog`, `tauri-plugin-notification`, `tauri-plugin-single-instance`, `tokio`, `reqwest` (rustls/native-tls/socks), `serde`, `keyring` 3, `aes-gcm`, `aes`/`cbc`, `hmac`, `pbkdf2`, `sha1`/`sha2`, `rustls`, `rcgen`, `plist`, `zip`, `flate2`, `num-bigint`, `uuid`, `regex`, `base64`, `futures-util`, `tracing`.
- **Python-эталон (`main.py`, `signum/`):** Flet ≥ 0.24.1, flet-desktop, httpx, keyring, packaging (`requirements.txt`).

### Android

- AGP 9.3.1, Kotlin 2.2.10, Compose BOM 2026.02.01, Navigation Compose 2.9.6, Lifecycle 2.11.
- OkHttp 4.12, Coil 2.7, kotlinx-serialization 1.8.1, BouncyCastle 1.80, dd-plist 1.28, ZXing 3.5.4, androidx security-crypto, documentfile.
- Android использует только `libipatool.so`; SAP/KBSync-компоненты входят в
  нативный ipatool-cpp и не упаковываются отдельными helper-файлами.

## Что скачивается при сборке и работе

- **npm:** `npm install` → registry.npmjs.org (список — `package.json` / `package-lock.json`).
- **Rust:** `cargo` → crates.io; `isideload` берётся из `src-tauri/vendor/isideload`.
- **ipatool-cpp для macOS:** `gh release download 1.3.4 -R Sorvigolova/ipatool -p 'macOS_*_ipatool-cpp.zip'` (проверка SHA-256 в `.github/workflows/build-macos.yml`).
- **ipatool-cpp для Windows:** собирается в GitHub Actions форка `colossalblend/ipatool` (windows-2022, Visual Studio 2022 + vcpkg static x64).
- **ipatool-cpp из вендорных исходников (с патчами Signum):** `scripts/build-ipatool-cpp.sh` (Linux/macOS; `--static` тянет mbedTLS и unicorn с github.com, curl с curl.se или GitHub-зеркала; `--dynamic` — на системных библиотеках) и `.github/workflows/build-ipatool-cpp.yml` (linux-amd64, macOS arm64/x86_64, windows-amd64 через vcpkg). Бинарники в репозиторий не коммитятся — только артефакты Actions.
- **macOS device-tools / kbsync / zsign:** `.github/workflows/build-mac-tools.yml` — `brew install libimobiledevice ideviceinstaller unicorn`, клон `t0rr3sp3dr0/sapsigner`, `zhlynn/zsign`; зависимости перепривязываются на `@executable_path`.
- **Обновление движков без переустановки:** манифест `backend/signum/files/tools/manifest.json` и API; файлы проверяются по SHA-256 и кладутся в папку конфигурации приложения (`tools/`), IPA-кэш — в app data.
- **Unicorn DLL на Windows:** копируется из ресурсов рядом с `ipatool.exe` в кэш `%LOCALAPPDATA%\ipatool\unicorn\2.1.4\<sha256>\`.
- **Android:** Gradle/Maven Central; `libipatool.so` собирается удалённым
  workflow из vendored исходников и проверяется внутри signed APK.

## Основные файлы

- `src/App.tsx` — layout routing.
- `src/pages/*` — каталог, устройства, аккаунт, очередь и настройки.
- `src/components/AppCard.tsx` — карточка приложения с многослойной тенью.
- `src-tauri/src/main.rs` — API, credential storage, процессы, очередь и события.
- `src-tauri/tauri.conf.json` — frameless window, ресурсы и DMG. Windows ставится своим установщиком (`src-setup/`), не NSIS.
