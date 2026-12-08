# Как IPA_Downloader вызывает движок ipatool-cpp (декабрь 2026)

Источник: `kda2495/IPA_Downloader`, master `993007b` (2026-12-06, `$ScriptVersion = "4.6.3"` в
`IPA_Downloader.ps1`; последний тег — 4.6.2). Движок: `Sorvigolova/ipatool` тег `v1.3.7` (`852bb24`) —
новее тегов в upstream нет. Бинари в `MainApp/*/ipatool-cpp-1.3.7-*` (SHA-256):

| Папка | Файл | SHA-256 |
|---|---|---|
| windows_amd64 | ipatool-cpp-1.3.7-windows-amd64.exe | b43f067e411b979b8980a92ca84bc3550add0fa768e924cce8caa688cf97494d |
| macOS_arm64 | ipatool-cpp-1.3.7-macOS-arm64 | 4c364bd686d69a513d3011cd3c01e66ad44f7a592dcd606a4fde78bde3e6aca7 |
| macOS_amd64 | ipatool-cpp-1.3.7-macOS-amd64 | 5b9502294aedabcb5e91dd29883d45ffed73d37c80e74d2d543b3531c49ef572 |
| linux_amd64 | ipatool-cpp-1.3.7-linux-amd64 | 97a61a7c4146f4cd1caebd542babc40fffb7a138afed37f8eccb2f7027d7c3c4 |

(`linux_arm64` скрипт ищет, но в репозитории такой папки нет.)

## 1. Выбор бинаря

`Get-ArchSubFolder`: Windows → `windows_amd64` (всегда, даже на ARM), macOS → `macOS_arm64`/`macOS_amd64`
по `OSArchitecture`, Linux → `linux_amd64`/`linux_arm64`. Бинарь ищется маской `ipatool*` в этой папке
(`Set-ipatoolBinaryPaths`), папка добавляется в `PATH` процесса, на Unix ставится `chmod +x`.
**Один движок — никакого перебора/фолбэка между движками.**

## 2. Вход (auth login) — главное

```powershell
Invoke-ipatool auth login        # БЕЗ -e/-p/--auth-code, БЕЗ --non-interactive
if ($LASTEXITCODE -eq 0) { New-Item ~/.ipatool/login } else { Clear-ActiveAccountFiles }
```

* Движок запускается **прямо в консоли PowerShell** (`& $ipatoolFilePath @args`), stdin/stdout — настоящий
  TTY. `cmd_login` в `main.cpp` видит `is_tty()==true` и сам спрашивает `Enter email:`, `Enter password:`
  (скрытый ввод), а при `AuthCodeRequired` — `Enter 2FA code:` **в том же процессе**, после чего
  повторяет `store.login(email, password, code)` с теми же cookies/ADI/состоянием GSA в памяти.
* То есть 2FA-код **никогда не передаётся вторым процессом** и `--auth-code` не используется.
  Apple видит одну сессию: пароль → push → код → токен.
* Успех определяется только по коду выхода 0; затем создаётся маркер `~/.ipatool/login`.
  При неуспехе — удаляются `account`, `adi-state`, `cookies`, `login` и цикл повторяется
  (пока пользователь не войдёт). Своих таймаутов на вход нет — ждёт сколько угодно.
* После входа сразу `ipatool auth info` (`success=true`, `email=`, `name=`, `storefront=` парсятся
  регэкспами из вывода без ANSI).

## 3. Аргументы, добавляемые ко всем вызовам (`Get-ipatoolArguments`)

* `--keychain-passphrase <Kp>` — **только если `KeychainEnabled=True` в Files/Settings.txt (по умолчанию
  `$false`)**, и то Kp не пустой только на Windows (случайный GUID, хранится DPAPI-шифрованным в
  `~/.ipatool/keychain-passphrase`). На macOS/Linux и по умолчанию на Windows — **флаг не передаётся
  вообще**.
* `--debug` — только в режиме разработчика.
* `--non-interactive` нигде, кроме `search ... --format json --non-interactive`.

## 4. Окружение

* `HOME`/`USERPROFILE` не трогаются — движок пишет в `~/.ipatool` (`account`, `adi-state`, `cookies`).
  Мультиаккаунт реализован перекладыванием этих файлов в `~/.ipatool/<email>/` и обратно.
* `IPATOOL_NO_PIN` **не выставляется никогда** (пиннинг Apple CA из 1.3.7 работает всегда).
* Прокси: при старте один раз `Get-SystemProxyUrl`:
  * если в окружении уже есть `HTTPS_PROXY/https_proxy/ALL_PROXY/all_proxy` — ничего не делает;
  * иначе `WebRequest.GetSystemWebProxy().GetProxy("https://buy.itunes.apple.com/")`
    (+ на Windows `socks=` из реестра Internet Settings → `socks5h://`);
  * прокси используется **только если TCP-connect к нему проходит за 1 с** (`Test-ProxyReachable`).
  * Передаётся в `HTTPS_PROXY`+`HTTP_PROXY` (Windows) или `https_proxy`+`http_proxy` (Unix) —
    **`ALL_PROXY` не ставится**; для `auth info` и `auth revoke` прокси не передаётся вовсе.
* Прочих переменных (UA, MAC, ключей) нет. Рабочая папка — текущая папка скрипта.

## 5. Таймауты и повторы

* На процессы ipatool таймаутов нет вообще (ни на login, ни на download).
* Повторы: вход — бесконечный цикл по воле пользователя; `get-version-metadata` при ошибке
  повторяется 1 раз последовательно. Других автоматических повторов нет.

## 6. Параллельность

* **Вход, `auth info`, `list-purchases`, `list-versions`, `download`, `purchase` — строго
  последовательно**, по одному процессу (консольный скрипт синхронен).
* Единственное место с параллельными процессами — `Invoke-ipatoolParallel` для
  `get-version-metadata` (по умолчанию до 4, настройка `IpatoolMaxParallel` 1..100), через
  `ProcessStartInfo` с перенаправленным stdout/stderr. Это происходит **только после успешного входа**,
  и эти команды лишь читают сессию.

## 7. Сравнение с Signum (`src-tauri/src/main.rs`, `pty_login.rs`)

| Пункт | IPA_Downloader | Signum |
|---|---|---|
| Аргументы входа | `auth login` (интерактивно) | `--non-interactive --keychain-passphrase <pp> auth login -e <email> -p <pwd> [--auth-code <код>]` (`login_catalog_with_fallback`) |
| 2FA | тот же процесс, код в stdin по подсказке `Enter 2FA code:` | Windows + v5: ConPTY (`pty_login::catalog_login_pty`) держит первый процесс на подсказке и дописывает код — близко к IPA_Downloader. macOS/Linux и при недоступном PTY: **два процесса** — первый падает с «2FA required», второй заново шлёт пароль + `--auth-code` (второй парольный шаг Apple, новая GSA-сессия) |
| keychain-passphrase | по умолчанию **не передаётся** | передаётся **всегда** (`ipatool_args`/`append_ipatool_keychain_args`) |
| `--non-interactive` | нет | всегда (`ipatool_args`), хотя cpp-движок флаг игнорирует и смотрит на `isatty(stdin)` |
| Движки | один (cpp 1.3.7) | перебор кандидатов `login_tool_paths` (v5/v6/v4…) со сбросом `~/.ipatool` между ними |
| Прокси | `HTTPS_PROXY`+`HTTP_PROXY` только если прокси отвечает на TCP за 1 с; для `auth info/revoke` — без прокси | `ALL_PROXY`+`HTTPS_PROXY`+`HTTP_PROXY` (+`NO_PROXY`) всегда, если включён/обнаружен (`apply_ipatool_child_env`). Явный `*_PROXY` отключает в 1.3.7 собственное определение системного прокси и фолбэк proxy→direct |
| Доп. окружение | нет | `IPATOOL_UA`, `IPATOOL_MAC`, `SAPSIGNER_MAC`, ключ запечатанных ассетов, снятие `XDG_*`, `current_dir` = папка движка |
| `IPATOOL_NO_PIN` | нет | нет |
| HOME/конфиг | `~/.ipatool` как есть | с декабря 2026 — своя папка `<app_local_data_dir>/engine-home/.ipatool` (движку подменяется USERPROFILE/HOME), общий `~/.ipatool` только читается для переноса аккаунтов, см. `ipatool-session-isolation-2026-12.md`; + свои бэкапы сессий по email, перенос libcurl-jar, ремонт cookies |
| Таймауты | нет | 180 с на попытку входа (`run_ipatool_login_once`), PTY — 600 с общий |
| Повторы | только ручные | автоматические: при «cookie lock», «повреждённом сторе» (сброс `~/.ipatool`), anisette-сбое (пауза 1.2 с) — каждый раз заново шлёт пароль |
| До входа | ничего | `refresh_managed_tools` (сетевое обновление движков) перед входом, под `ipatool_lock` |
| Параллельность | вход строго один процесс | вход под `state.ipatool_lock` (сериализован); метаданные версий — параллельно (`ipatool_version_labels`) |
| Определение успеха | только exit code 0 | разбор вывода (`is_two_factor_error`, `login_output_indicates_failure`) + exit code |

## 8. Что стоит перенять для надёжного входа

1. **2FA в одном процессе на всех ОС**: на macOS/Linux держать движок на PTY (`openpty`/`forkpty`)
   так же, как ConPTY на Windows, и не запускать второй процесс с паролем + `--auth-code`.
   Двухпроцессная схема заставляет Apple проходить парольный шаг дважды — именно это IPA_Downloader
   никогда не делает.
2. Не перебирать движки при входе и не сбрасывать `~/.ipatool` между попытками, если стоит v5.
3. Не передавать `--keychain-passphrase` в cpp-движок, если в этом нет необходимости (IPA_Downloader
   по умолчанию работает без него); как минимум — один и тот же passphrase для login и всех
   последующих команд.
4. Прокси: передавать только если он реально доступен (TCP-проверка) и не ставить `ALL_PROXY`
   без явной настройки пользователя — тогда сработает встроенное в 1.3.7 определение системного
   прокси и фолбэк proxy→direct.
5. Не делать сетевых операций (`refresh_managed_tools`) и автоматических повторов с паролем
   внутри сценария входа — каждая лишняя попытка с паролем повышает шанс блокировки Apple.
