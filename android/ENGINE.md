# Android Store engine

By default Signum Android uses its Kotlin App Store client (`AppStoreClient`) and
the bundled Android SAP helper (`libsapsigner.so`). Since 2026-12-06 it can
optionally run the desktop engine itself — ipatool-cpp 1.3.8 with the Signum
patches, built with the NDK — see «Нативный движок ipatool-cpp» below.

## 2026-10-15: routing fixes adapted from ipatool 1.1.8

Upstream: https://github.com/Sorvigolova/ipatool/compare/1.1.4...1.1.8

- A DNS failure for a pod-specific Store host retries once through
  `buy.itunes.apple.com`, preserving the request path and query.
- Redirects retain Apple's complete Location, including cookie-handshake parameters.
- The `pod` response header, `itspod` cookie, and redirected Store hostname update
  the active route. Updated routing and cookies are saved with the active account.
- Authentication can try its remaining supported endpoints after a DNS failure.
- Redirect loops are bounded. DNS failures on generic hosts and non-DNS transport
  failures are not mistaken for a stale pod or a missing app purchase.
- Protected requests rebuild their headers after redirects so new cookies are used.

These fixes are applied to Android's authenticated Store requests and login using
OkHttp. Android purchase history continues to use its existing Report a Problem client.
The native SAP helper is unchanged. Upstream's Windows console fixes, C++ binary
stripping, libcurl migration, and OpenSSL-to-mbedTLS migration do not replace
Android's existing networking or cryptography libraries.

Validation: six isolated JVM routing tests passed without building an APK.
Live Apple ID login/download and SAP behavior on an Android device are not verified
by those tests.

## 2026-11-22: parity with ipatool 1.3.2

Upstream: https://github.com/Sorvigolova/ipatool/releases/tag/1.3.2 (ipatool-cpp,
the same v5 engine the desktop app bundles). Pure protocol logic lives in
`data/apple/StoreProtocol.kt`, covered by the JVM tests in `StoreProtocolTest`.
`AppStoreClient` handles the network side.

### 2026-11-25: desktop engine moved to 1.3.4, protocol unchanged

The desktop bundles ipatool-cpp 1.3.4 (from kda2495/IPA_Downloader 4.5.1).
1.3.3/1.3.4 ship no protocol changes relevant to this file — the Store request
shapes, failure codes and download cascade below still match. Android keeps its
own Kotlin implementation, so there is nothing to re-port.

Login error text now distinguishes Apple-side outages: `idmsa.apple.com`
answering 5xx (usually HTML "503 Service Temporarily Unavailable") reports
service unavailability instead of "Apple ID отклонил вход", and 429 reports
temporary rate limiting.

| ipatool command | Android |
| --- | --- |
| `auth login` (incl. 2FA) | `login()` / `authenticate()`: SAP-signed body. 2FA means an empty failureType plus `MZFinance.BadLogin.Configurator_message`. `-5000` retries attempt 1. Also handles a disabled account. 5xx gets up to 3 sends (250 ms × try) and 429 stops. DSID comes from the `x-dsid` header. The native endpoint uses `attempt=2` with a code. Storefront and pod come from the response, the name from `accountInfo.address` (persisted). |
| `auth info` | `accountInfo()`: email, name, DSID, storefront plus country code (ipatool storefront table) |
| `auth revoke` | `revoke()` drops the Store session. Full logout stays `SignumEngine.logout()`. |
| `search` | `searchAccount(term, limit)`: iTunes Search in the account's storefront country, `entity=software,iPadSoftware`, ipatool URL encoding. The catalog `search()` is kept. |
| `purchase` | `buy()`: `p<pod>-buy…/MZFinance.woa/wa/buyProduct` with the full ipatool payload. Checks run in ipatool order: 2059 retries with `GAME`, 5002 means already owned, then Subscription Required, then 2034/"Sign In" triggers a silent re-login, then `purchaseSuccess`/status 0. Paid apps are refused. Accepting the terms dialog is a Signum addition. |
| `download` | `resolve_download` cascade: volumeStoreDownloadProduct (2042 authorization dialog retries with `hasBeenAuthedForBuy`), then redownloadProduct pinned to the version from MZStorePlatform `mdm-lockup` (enterprisestore, iphone, ipad), then updateProduct with strict validation (itemId, version, bundle ID). A response counts as served when it has an item with sinf. "Redownload Unavailable…" (no-break-space aware) and 9610 raise LicenseRequired, which triggers a purchase and one retry (`--purchase`). 2034/2042/1008/"Sign In" allow one silent re-login. Also: resumable CDN download, md5 check with one re-download, songDownloadDone ping. Sinf placement uses `SC_Info/Manifest.plist` or `<exec>.sinf`. iTunesMetadata.plist is patched like iTunes (appleId, userName, downloadInfo, purchaseDate, is-purchased-redownload, storeCohort). |
| `list-versions` | `listVersionIds()` / `listVersions()` use the same cascade without requiring sinf. Not owned means an empty list. |
| `get-version-metadata` | `versionMetadata()`: bundleShortVersionString, releaseDate, plus the minimum iOS from Info.plist via range requests (`.ipa` only), cached |
| bag.xml | `bag()`: `?guid=&ix=6`, Configurator 2.21 UA. Handles the signed `{bag=<data>}`, `urlBag` and flat forms. Falls back to defaults on failure. |

Intentional differences from desktop:

- kbsync and X-Apple-AMD (storeagent/CoreADI emulation) are not available on
  Android. volumeStoreDownloadProduct keeps its passwordToken form, and login uses
  MZFinance authenticate with SAP and anisette instead of native + ADI.
- No macOS `.pkg` download or dpInfo decryption (iOS only).
- iTunesArtwork is not added (packaging belongs to `IpaTweaks`).
- `list-purchases` remains `listPurchasesViaLibrary()` from the 1.1.8 port.

Validation: the `StoreProtocolTest` (17) and `StorePodRoutingTest` (6) tests pass
on a plain JVM. `AppStoreClient.kt` compiles against stubbed Android classes.
Not verified: the APK build with the Android SDK (CI does this) and live
login/purchase/download on a device.

## Нативный движок ipatool-cpp (2026-12-18)

Таблица Kotlin в `StoreProtocol.kt` совпадает с 177 витринами `appstore.cpp` из
v1.3.8. Для NDK r27 включён `ANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES`: без него
системный макрос `PAGE_SIZE` конфликтует с константой в `MachImage.cpp`.

Тот же движок v5, что у десктопа: ipatool-cpp 1.3.8 (Sorvigolova/ipatool) с
патчами Signum 0001–0009 из `third_party/ipatool-cpp/patches`
(`SIGNUM-VENDOR.md`). Патч 0007 собирает его NDK под Android (API 26+,
`arm64-v8a`), libc++ статически; NEEDED — только `libz`/`libdl`/`libm`/`libc`,
интерпретатор `/system/bin/linker64`, LOAD-выравнивание 16 КБ. Размер файла
~38,9 МБ (из них ~34 МБ — ассеты Apple CoreFP/CoreADI/AppleMediaServices,
которые движок вшивает в себя), в APK сжимается примерно до 25 МБ.

### Как попадает в APK

* Исполняемый файл кладётся как `app/src/main/jniLibs/arm64-v8a/libipatool.so`
  и запускается из `applicationInfo.nativeLibraryDir`, как `libsapsigner.so`.
  `packaging.jniLibs.useLegacyPackaging = true` (уже стоял ради sapsigner) —
  это и есть `extractNativeLibs=true`: AGP пишет атрибут в манифест сам, а
  руками в исходном манифесте его задавать не нужно (AGP на это ругается).
  Без распаковки файл лежал бы внутри APK и запустить его было бы нельзя.
* **В git бинаря нет** (`.gitignore`: `android/app/src/main/jniLibs/*/libipatool.so`):
  38,9 МБ на каждую пересборку раздули бы историю. `libsapsigner.so` (8,7 МБ)
  в git лежит исторически.
* **CI** (`.github/workflows/build-android.yml`): перед Gradle шаг
  «Build native ipatool engine» собирает его из вендорных исходников —
  `scripts/build-ipatool-cpp.sh --android arm64-v8a --install-jnilibs` на NDK
  образа GitHub (тот же рецепт, что задание `android-arm64-v8a` в
  `build-ipatool-cpp.yml`); проверка APK требует `lib/arm64-v8a/libipatool.so`
  и `libsapsigner.so`.
* **Локально без NDK**: `scripts/fetch-ipatool-android.sh [RUN_ID]` скачивает
  артефакт `ipatool-cpp-signum-android-arm64-v8a` из `build-ipatool-cpp.yml`
  (нужен `gh` с доступом к репозиторию), сверяет `SHA256SUMS` и кладёт в
  jniLibs. **С NDK**: `scripts/build-ipatool-cpp.sh --android arm64-v8a --install-jnilibs`.
* Сборка без файла работает как раньше: переключатель движка показывает, что
  нативного движка в сборке нет, и всё идёт через Kotlin.
* x86_64 в APK не кладётся: папка `jniLibs/x86_64` сменила бы основную ABI на
  эмуляторе x86_64, а `libsapsigner.so` есть только под arm64.

### Настройка и откат

Настройки → «Вход и загрузка приложений» → **«Движок: Kotlin / ipatool
(нативный)»** (`AppSettings.storeEngine`, `store_engine`: `kotlin` | `native`),
по умолчанию Kotlin. Это не прежний переключатель «Авто / V6»
(`ipatoolEngine`) — тот выбирает профиль SAP Kotlin-клиента.

Нативный движок включён, только если выбран и файл есть в nativeLibraryDir
(`SignumEngine.useNative()`). Через `SignumEngine.viaEngine` на нём идут:

| Операция Signum | Команда ipatool |
| --- | --- |
| вход (`login`, `resendCode`) | `auth login -e <почта>`, пароль в `IPATOOL_PASSWORD`, код 2FA — см. ниже |
| версии (`listVersionIds`, `listVersions`, проверка покупок в каталоге) | `list-versions -i <adamId>`; «нужна лицензия» → пустой список, как у Kotlin |
| подписи версий (`versionDisplay`) | `get-version-metadata -i <adamId> --external-version-id <id>`, кэш подписей общий с Kotlin |
| загрузка задачи каталога (`runCatalog`) | `download -i <adamId> -o <файл> [--external-version-id <id>] --purchase` |

В `IpatoolNativeEngine` есть и `accountInfo` (`auth info`), `search`
(`search <term> -l N`), `purchase` (`purchase -i`), `revoke` (`auth revoke`) —
для паритета с `AppStoreClient`; экраны их пока не вызывают (как и
`AppStoreClient.accountInfo/searchAccount`). На Kotlin остаются: поиск в
каталоге (iTunes/AppMagic без входа), минимальная iOS сборок (частичные
запросы к IPA), история покупок, «Пробовать без кода».

**Откат на Kotlin.** Если движок отказал — нет файла, не запустился
(`IOException`), упал (код выхода ≠ 0/1, например 139 = SIGSEGV), не ответил
(таймаут), сеть/TLS, своя сессия движка устарела или не вошла, непонятный
ответ — причина пишется в logcat (`SignumIpatool`) и в журнал диагностики
(`DiagLog`, тег `engine`/`ipatool`), и операция повторяется на Kotlin-клиенте.
Ответы Apple по существу — неверный пароль, нужна лицензия, платное приложение,
нужен код 2FA — и отмена задачи не повторяются: Kotlin получил бы то же, а
лишний вход с неверным паролем приближает блокировку Apple ID. Классификация —
`IpatoolOutput.classify` (код выхода + stderr).

### Окружение процесса

* `HOME` = `filesDir/ipatool/<sha256(почта)[0..16]>` — у ipatool один аккаунт на
  HOME (`~/.ipatool/account`, `~/.ipatool/cookies`), а в Signum их несколько.
  Выход и удаление Apple ID удаляют этот каталог. `TMPDIR` = `cacheDir/ipatool-tmp`.
* `IPATOOL_MACHINE_ID` — случайный секрет установки (32 байта, в
  `EncryptedSharedPreferences`); из него ipatool выводит ключ файла аккаунта.
* `IPATOOL_DEVICE_MAC` — GUID Kotlin-клиента (`store_guid.txt`), чтобы Apple
  видела одно устройство при любом движке.
* Прокси из настроек → `https_proxy`/`HTTPS_PROXY`/`http_proxy`/`ALL_PROXY` для
  libcurl: `socks5h://`, `socks4a://` (имена разрешает прокси, как OkHttp) или
  `http://`, логин/пароль в URL. Унаследованные `*_PROXY` и `IPATOOL_*` сбрасываются.
* Всегда `--format json`: результат — последняя JSON-строка stdout (у `purchase`
  перед ней «Purchasing: …»), ошибки — stderr и код выхода 1.

### Вход с 2FA в одной сессии

`auth login` запускается с `IPATOOL_2FA_STDIN=1` (патч 0007): когда Apple
требует код, движок пишет в stderr `Enter 2FA code: ` + перевод строки и ждёт
строку в stdin. `IpatoolNativeEngine.login` видит подсказку, возвращает
`needs2fa` и оставляет процесс ждать (до 10 минут); второй вызов с кодом пишет
его в stdin того же процесса — код проверяется в той же сессии, где Apple
отправил push. Если процесса уже нет (истёк срок, Signum перезапущен, код не
подошёл), код уходит вторым процессом через `--auth-code`. У прочих команд
stdin закрыт сразу: тихий перелогин ipatool при устаревшей сессии получает EOF
вместо кода и завершается «session expired», а не висит.

### Загрузка, прогресс, докачка

`PROGRESS:<n>` из stderr (ipatool пишет их без терминала) → шкала задачи
35–69 %, как у Kotlin-загрузки, с размером частичного файла. Отмена задачи
убивает процесс: `exec` проверяет её каждые ~250 мс, даже пока движок молчит
(покупка, запрос ссылки), а отменённая задача не перезапускается ради докачки
и не откатывается на Kotlin (`viaEngine` проверяет отмену перед откатом).
Частичный файл — `<dest>.tmp` с маркером `<dest>.tmp.resume`
(патч 0006): после обрыва движок сам докачивает внутри процесса (5 попыток
подряд без прироста); если процесс всё же завершился сетевой ошибкой или
таймаутом, а файл подрос, Signum запускает его ещё раз (до 2 раз) — он
продолжает с того же места. При откате на Kotlin частичные файлы движка
удаляются. sinf и iTunesMetadata вшивает сам ipatool; дальше задача идёт как
обычно (пересборка для экспорта, установка на iPhone).

### Что проверено, а что нет

Проверено:
* CI `build-ipatool-cpp.yml`, run
  [47653298849](https://github.com/colossalblend/signumREP/actions/runs/47653298849)
  (коммит 87b2fd6): все 7 заданий зелёные, `android-arm64-v8a` —
  `ipatool-cpp-1.3.7-signum-android-arm64`, 38 881 144 байт, sha256
  `4fc11718c8499dd177a3abd9fc49faaf8dd28941dabe2fa95ecd397de1a40011`
  (тот же хэш, что в run 47651753707: сборка повторилась побайтно), NEEDED и
  интерпретатор проверяются в шаге Inspect.
* JVM: `IpatoolOutputTest` (31 тест) — разбор `auth info`/`auth login`,
  `search`, `list-versions`, `get-version-metadata`, `download`, `PROGRESS:`,
  подсказки 2FA, классификация ошибок, URL прокси и окружение. Прогон —
  kotlinc 2.2.20 + JUnit 4 вне Gradle (Gradle в среде разработки не
  запускается: закрыт dl.google.com).
* Оркестрация процессов `IpatoolNativeEngine` — на JVM (Linux) с
  поддельным `libipatool.so` (bash-скрипт с тем же протоколом): 2FA в том же
  процессе, неверный код, код вторым процессом, «Not logged in» с откатом,
  «нужна лицензия» → пустой список, SIGSEGV → CRASH, прогресс, повторный
  запуск после сетевого обрыва с докачкой `.tmp`, отмена с убийством процесса.

**Не проверено** (нужен телефон):
* запуск движка на Android-устройстве вообще: exec из nativeLibraryDir,
  JIT unicorn под SELinux `untrusted_app` (у libsapsigner.so — тот же unicorn,
  и он работает, но это не доказательство), DNS/TLS через bionic и CA из
  `/system/etc/security/cacerts`, SOCKS-прокси через libcurl;
* реальный вход в Apple ID, 2FA через stdin, покупка, list-versions и загрузка
  через Apple;
* готовый APK с движком: ручной запуск `build-android.yml` run
  [47654430905](https://github.com/colossalblend/signumREP/actions/runs/47654430905)
  (1e422ce) — движок собран NDK и положен в jniLibs, `testDebugUnitTest`
  (вместе с `IpatoolOutputTest`) и `compileReleaseKotlin` прошли, но
  `mergeReleaseJavaResource` упал на дубликате `META-INF/LICENSE.md` из
  BouncyCastle 1.87 (не связано с движком; исправлено в 3436895). Повторный
  run [47655010653](https://github.com/colossalblend/signumREP/actions/runs/47655010653)
  на момент коммита не завершился — проверка «в APK есть lib/arm64-v8a/libipatool.so»
  ещё ни разу не проходила. Рост APK — ~25 МБ (по сжатому артефакту).

Известные ограничения:
* ipatool не печатает актуальную сборку отдельно (`latestExternalVersionID`
  есть внутри, но не в выводе), поэтому актуальной считается последняя в
  массиве Apple — Kotlin-клиент берёт её из `softwareVersionExternalIdentifier`.
* Каждый процесс заново генерирует kbsync (~3 с эмуляции FairPlay), поэтому
  подписи многих версий нативным движком медленнее, чем Kotlin; они кэшируются.
* После входа нативным движком Kotlin-сессии нет: то, что осталось на Kotlin
  (минимальная iOS, история через библиотеку), входит сохранённым паролем, и
  Apple может снова попросить код.
