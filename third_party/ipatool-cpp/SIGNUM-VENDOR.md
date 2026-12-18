# ipatool-cpp (движок v5) — вендорная копия

| Поле | Значение |
|------|----------|
| Upstream | https://github.com/Sorvigolova/ipatool |
| Тег | `v1.3.8` |
| Коммит | `cf75b4d83cef74f6b0bfc2df8949becc32b52516` |
| Дата вендоринга | 2026-12-18 |
| Лицензия | MIT (© 2021 Majd Alfhaily), см. `LICENSE` — совместима с распространением в составе Signum; текст лицензии обязан идти вместе с бинарём |

## Раскладка

```text
third_party/ipatool-cpp/
├── LICENSE            копия upstream/LICENSE
├── SIGNUM-VENDOR.md   этот файл
├── upstream/          дерево тега v1.3.8 как есть (git archive, без .git) — НЕ править руками
└── patches/           правки Signum, накладываются scripts/build-ipatool-cpp.sh
```

`upstream/` держим побайтно равным тегу: обновление до новой версии — это
`git archive <tag> | tar -x -C upstream`, после чего патчи проверяются через
`git apply --check`. Все изменения Signum живут только в `patches/`.

### Размер

Дерево занимает ~35 МБ, из них ~34 МБ — `upstream/binary_assets/`
(Apple `AppleMediaServices` 5.1 МБ, `CoreADI` 1.7 МБ, `CoreFP` 22 МБ,
`CoreFP.icxs` 6.6 МБ). Upstream коммитит их намеренно: `binary_resources.rc` /
`binary_embedded_assets.h` вшивают их в `ipatool` при сборке, без них движок
не соберётся. SHA-256:

```text
c6db774de706cfcb9a833d8ab72a83f796942d615ba12164b31af504bddc265a  AppleMediaServices
2038e97a33e6d131dc09efd9f8a98ba9bf8693e47953ece49c840ee3d5d6dbc4  CoreADI
60a233acf7651f44d6a508bb024bc9389407214eeee846f29e90052188cefb7a  CoreFP
2a075902a2984ef1424e39a09653f667bf47374967b1616d3a43f7c645ad3559  CoreFP.icxs
```

## Локальные патчи

Формат — `git format-patch` относительно корня `upstream/`; накладываются по
порядку номеров скриптом `scripts/build-ipatool-cpp.sh` (и тем же способом в
`.github/workflows/build-ipatool-cpp.yml`). В коде каждая правка помечена `[Signum]`.

| Патч | Файлы | Что чинит |
|------|-------|-----------|
| `0001-resolve_download-…` | `appstore.cpp` | **Лестница запросов к Apple.** Отказ «сессии» на ступени `volumeStoreDownloadProduct` (2042 / token expired / device verification / «Sign in») больше не бросает `PasswordTokenExpired` сразу: причина запоминается, `redownloadProduct` и `updateProduct` всё равно пробуются. Исключение — только если не сработала ни одна ступень, и тогда побеждает самая конкретная причина: «нет лицензии» от redownload (значит, токен рабочий) → `LicenseRequired`; иначе отказ сессии → `PasswordTokenExpired` (тихий перелогин в `main.cpp`). Раньше снятые с продажи приложения, которым volumeStore отвечает 2042, получали бесполезный совет перелогиниться. Внутри каскада `LicenseRequired` тоже больше не бросается досрочно. Дефект описан в `README-18-9-26.md`, раздел «Лестница запросов к Apple». |
| `0002-Report-a-failed-bag-request-…` | `main.cpp`, `appstore.cpp` | Ошибка запроса bag (сеть, прокси, отказ пиннинга сертификата Apple из‑за HTTPS-инспекции антивируса) раньше глоталась `catch (...)`, каскад шёл без эндпоинтов и падал с «invalid response: empty songList». Теперь в stderr пишется `Warning: App Store bag request failed: …`, а без эндпоинтов — понятная ошибка с подсказкой `IPATOOL_NO_PIN=1`. |
| `0003-http_client-stop-retrying-a-dead-system-proxy-…` | `http_client.cpp` | Если системный прокси недоступен, а прямое соединение сработало, прокси отключается до конца процесса. Раньше каждый запрос (их ~10 на вход) сначала ждал `CONNECTTIMEOUT` 15 с на мёртвом прокси — вход выглядел зависшим. |
| `0004-CMake-curl-source-mirror` | `CMakeLists.txt` | Второй URL исходников curl 8.23.0 (GitHub release) для статической сборки: сети, где закрыт curl.se, всё равно собирают. Поведение бинаря не меняет. |
| `0005-resolve_download-trace-ladder-steps-…` | `appstore.cpp` | Общие финальные ошибки каскада (`invalid response: empty songList`, `received error: …`) дополняются списком реально пройденных ступеней: `… [tried: volumeStore: skipped (kbsync generation failed); redownload: HTTP 200, songList empty; updateProduct: skipped (no version id to pin)]`. Проверено: пустой songList на промежуточной ступени и так не бросает исключение — каскад идёт дальше; «empty songList» выдаётся, когда все ступени пусты или *молча пропущены* (нет kbsync → volumeStore не вызывался; нет версии для пина → updateProduct не вызывался; не пришёл bag → не было ничего). Префикс сообщения не изменён, так что распознавание «empty songList» в Signum работает как раньше. |
| `0006-download-resume-after-network-break` | `http_client.cpp`, `appstore.cpp` | **Докачка IPA после обрыва сети.** Частичный файл — как и в upstream, `<dest>.tmp` (имя не меняли: Signum и `download.ipa.tmp` завязаны на него). *Один поток* (`HttpClient::download`): статус проверяется до первого записанного байта — страница ошибки (403 просроченной подписи, 503 CDN) больше не дописывается в IPA; 200 в ответ на `Range` → файл обнуляется и берётся тело с нуля; 416 при размере, равном серверному, → файл уже целый; 408/429/5xx повторяются наравне с сетевыми кодами curl (PARTIAL_FILE, OPERATION_TIMEDOUT, RECV_ERROR, COULDNT_CONNECT …); бюджет 5 повторов (3/6/12/24/30 с) считает только попытки подряд *без прироста* — связь, которая рвётся, но качает, не бросается; во время паузы раз в секунду повторяется последний `PROGRESS:` (таймер бездействия Signum не срабатывает). Прочие 4xx — ошибка `Download failed: HTTP <код>` без повторов, частичный файл остаётся. *Параллельная загрузка*: при сбое очередь чанков оставляет ведущие md5-проверенные чанки (равное деление — часть 0) как частичный `<dest>.tmp`, и однопоточный откат продолжает с них, а не с нуля. *Между запусками*: рядом лежит `<dest>.tmp.resume` (md5 файла из ответа Apple + путь URL CDN без подписи); частичный файл без маркера или с чужим маркером удаляется, с совпадающим — докачивается. Маркер удаляется после успеха. *Финал*: метаданные/sinf пишутся в `<dest>.pack` и переименовываются в `<dest>` только целиком — оборванный на этом шаге запуск не оставляет обрезанный IPA под итоговым именем. CLI и вывод (`PROGRESS:<n>`, JSON `output`) не изменены; прогресс после докачки считается от уже скачанного. Проверено локальной сборкой `--dynamic` и стендом с «рвущимся» HTTP-сервером (обрывы, 200 на Range, 503, 403, 416, сбой чанков → докачка с префикса). |
| `0007-android-build-and-host-env` | `android/CMakeLists.txt` (новый), `hwid.cpp`, `device_mac.cpp`, `main.cpp`, `protect.cpp` | **Сборка под Android (NDK) и переменные для хоста без терминала.** `android/CMakeLists.txt` — отдельный проект для NDK r27+ (API 26+, `arm64-v8a`/`x86_64`): mbedTLS 4.3.0 (с потоками), curl 8.23.0 (только HTTP(S), бэкенд mbedTLS, каталог CA `/system/etc/security/cacerts`), unicorn 2.1.4 (гость x86) и minizip собираются из исходников тем же тулчейном; libc++ статически, zlib/libc/libdl/libm — системные (стабильный ABI NDK); ассеты Apple вшиваются `.incbin` под теми же символами, что objcopy на Linux; PIE, выравнивание 16 КБ. Без сети — `-DIPATOOL_DEPS_DIR` с исходниками зависимостей. Переменные окружения (без них поведение не меняется): `IPATOOL_MACHINE_ID` — секрет установки для ключа файла аккаунта (в Android нет `/etc/machine-id` и DMI, иначе все устройства получили бы один ключ `fallback-linux`); `IPATOOL_DEVICE_MAC` — 12 hex-цифр идентификатора устройства (приложениям Android MAC недоступен; отсекаются только заглушки, бит multicast не проверяется — это не адрес карты); `IPATOOL_PASSWORD` — пароль не через argv; `IPATOOL_2FA_STDIN=1` — код 2FA читается из stdin-канала в том же процессе (подсказка `Enter 2FA code: ` + перевод строки; пустой ввод/EOF → прежняя ошибка «two-factor auth code required»). `protect.cpp`: `explicit_bzero` в bionic есть только с API 28 — для API 26–27 обнуление через volatile-указатель на `memset`. Первые две переменные — в Linux-ветке (её компилирует и Android), вторые две — в `main.cpp` на всех платформах. Проверено: кросс-сборка NDK r28c под `arm64-v8a` и `x86_64` собирается и линкуется (NEEDED — только `libz`/`libdl`/`libm`/`libc`, интерпретатор `/system/bin/linker64`, PIE, LOAD-выравнивание 0x4000); переменные — хост-сборкой `--dynamic` (`kbsync` с `IPATOOL_DEVICE_MAC`, отказ на мусорном значении, `auth login` без `-p` через `IPATOOL_PASSWORD` доходит до сети). **На Android-устройстве движок не запускался** — ни JIT unicorn под SELinux приложения, ни DNS/TLS через bionic, ни вход в Apple ID не проверены. |
| `0008-linux-arm64-static-build` | `CMakeLists.txt` | Статическая Linux-сборка на arm64: `libz.a`/`libminizip.a` ищутся в multiarch-каталоге хоста (`CMAKE_LIBRARY_ARCHITECTURE`) вместо зашитого `x86_64-linux-gnu`, для objcopy — настоящее имя цели BFD `elf64-littleaarch64` (`elf64-aarch64` не существует). На x86_64 ничего не меняется. |
| `0009-download-graceful-stop-on-host-request` | `http_client.cpp` | **Мягкая остановка загрузки по просьбе Signum.** Раньше «Отменить» убивал движок (`TerminateJobObject` на Windows, SIGKILL на macOS/Linux) — никакая уборка не выполнялась: файл очереди чанков `<dest>.tmp.dl-<pid>-<rnd>` (создаётся сразу полного размера, по длине не понять, что записано; имя уникально для процесса, следующий запуск его не ищет) оставался в папке задачи, а частичного `<dest>.tmp` не было — «Повторить» качал с нуля. Теперь, если задана переменная `IPATOOL_STOP_FILE` (путь; на Windows читается через `_wgetenv` — путь в `%TEMP%` бывает не-ASCII), движок не чаще раза в 200 мс проверяет, не появился ли этот файл. Появился → передачи прерываются, проверенный префикс отдаётся как `<dest>.tmp` тем же путём, что при сбое сети в 0006 (ведущие md5-проверенные чанки / часть 0 равного деления / уже записанные байты одного потока), однопоточный откат не запускается, загрузка завершается ошибкой `Download stopped by request`; маркер `.resume` остаётся, следующий запуск докачивает. Без переменной поведение не меняется. Signum создаёт `download.ipa.stop` и ждёт выхода до 5 с, потом убивает как раньше (старый движок сигнал не видит). Проверено: синтаксис (`g++ -fsyntax-only`) и стенд — `http_client.cpp` с `libcurl` хоста и медленным HTTP-сервером с Range: один поток, очередь чанков и равное деление останавливаются за 30–120 мс, `.dl-*`/`.parts-*` не остаются, докачка с сохранённого куска даёт файл, побайтно равный исходному. **Полная сборка движка и поставка не делались** — нужен прогон workflow и новая метка (`1.3.7-signum.2`). |

### 0010-download-rate-and-exact-bytes

`IPATOOL_DOWNLOAD_KIB` задаёт лимит на загрузку в КиБ/с. При положительном значении `http_client.cpp` использует один возобновляемый поток с `CURLOPT_MAX_RECV_SPEED_LARGE`, чтобы не умножать лимит на число соединений; `0` оставляет параллельную загрузку без лимита. Если переменная задана, `main.cpp` дополнительно пишет в канал stderr `IPA_BYTES:<получено>:<размер>` (размер `0` неизвестен). Без переменной протокол прежний, в том числе на Android. Пауза использует остановку 0009 и маркер 0006; после параллельной загрузки сохраняется только непрерывный проверенный префикс.

## Сборка 1.3.8-signum.1

Таблица витрин расширена до 177 стран. Desktop собирает движок с патчами 0001–0010
из того же коммита через `build-ipatool-cpp.yml`. После распаковки базового набора
`tools-b42` скрипт `scripts/install-device-tools.py` сверяет SHA-256 артефакта и
архива IPA_Downloader 4.6.5, заменяет v5 и пять компонентов работы с устройством.
Android собирает тот же исходный код через NDK. Метка сборки не означает публикацию
на зеркале: для OTA нужны хеши конкретных собранных файлов.

## История поставки Signum (1.3.7-signum.1)

Движок v5, который получают люди, — **сборка Signum с патчами 0001–0006**, метка
версии `1.3.7-signum.1`. Она приходит обновлением компонентов: `tools.php`
отдаёт запись `ipatool-v5` из `backend/signum/files/tools/manifest.json`, клиент
качает `files/tools/<платформа>/ipatool-v5-1.3.7-signum.1[.exe]` с зеркала API и
до замены сверяет размер и SHA-256. `1.3.7-signum.N` для `compare_versions`
новее `1.3.7`, поэтому сборка Signum вытесняет встроенный движок.

Патча 0009 в поставленной `1.3.7-signum.1` нет. **Он (мягкая остановка
загрузки) заработает только после пересборки workflow и выкладки новой метки**
(например `1.3.7-signum.2`) на зеркало с обновлением `manifest.json`; до тех пор
Signum после «Отменить» ждёт до 5 с и убивает движок, как раньше, а осиротевшие
`.dl-*`/`.parts-*` убирает сам перед следующим запуском и фоновой уборкой.

Upstream 1.3.7 остаётся **встроенным запасным движком** установщика
(`apple-tools/*/v5` из релиза tools-b42, `linux_x64/ipatool-v5`): если файла на
зеркале нет или он не совпал с манифестом, `tools.php` его не отдаёт и клиент
работает на встроенном. Скачивания v5 с GitHub-релизов в клиенте нет.

| Платформа | Run | Файл на зеркале | Размер | SHA-256 |
|---|---|---|---|---|
| windows-x64 | [47642955497](https://github.com/colossalblend/signumREP/actions/runs/47642955497) | `files/tools/windows-x64/ipatool-v5-1.3.7-signum.1.exe` | 38402048 | `241ea788942eb1a5f20474328eedf61e9ddd60de84aceeac8572b8a8feb28255` |
| macos-arm64 | 47642955497 | `files/tools/macos-arm64/ipatool-v5-1.3.7-signum.1` | 38795392 | `84c2e54a06d4ba6550ebf3057d8d2958fb6587b88b34e7dd3347b13efa941d10` |
| macos-x64 | 47642955497 | `files/tools/macos-x64/ipatool-v5-1.3.7-signum.1` | 39039840 | `171bfdd88e903ea71b5e16ada6ff8c42430b8daebdc59a1ed6850eea1f1c11b5` |
| linux-x64 | [47650434219](https://github.com/colossalblend/signumREP/actions/runs/47650434219) | `files/tools/linux-x64/ipatool-v5-1.3.7-signum.1` | 40569344 | `ee5a184bde81c8120145258666a6155d57a2e4881b50be7e3a8db43e28411ef8` |

Файл на зеркале — бинарь из артефакта Actions, только переименованный.
Сборки не воспроизводятся побайтно между запусками workflow: закреплены именно
эти файлы.

* **Windows**: ресурс версии тот же, что у upstream — `FileVersion`/`ProductVersion`
  `1.3.7.0` (патчи `version.rc.in` не трогают), манифест asInvoker на месте,
  импортируются только системные DLL. Отличить от upstream можно только по SHA-256.
* **Linux**: в run 47642955497 Linux собирался на `ubuntu-latest` = 26.04, и бинарь
  требовал glibc 2.43 — как и сам upstream 1.3.7 (проверено: на Ubuntu 24.04
  оба падают с «GLIBC_2.43 not found»). Workflow теперь собирает Linux на
  `ubuntu-22.04` и валит job, если бинарь требует glibc новее 2.35; сборка из
  run 47650434219 требует не новее GLIBC_2.34. Встроенный upstream 1.3.7 на
  Linux поэтому почти нигде не запускается — для следующего .deb/AppImage
  положите в `linux_x64/ipatool-v5` сборку Signum.
* **macOS**: minos 11.0 (arm64) / 10.15 (x86_64), как у upstream; только системные
  библиотеки.

Версия в бинаре не меняется: у движка нет команды версии (номер есть только в
ресурсах Windows, где он обязан быть числовым), а Signum версию движка не
разбирает — сборку Signum отличает метка в манифесте и имя артефакта
`ipatool-cpp-<версия>-signum-<платформа>`. Откат на upstream-байты — только под
более старшей меткой (например `1.3.7-signum.2`): более младшую версию клиенты
не скачивают.

## Android и linux-arm64 (патчи 0007–0008)

`scripts/build-ipatool-cpp.sh --android arm64-v8a|x86_64 [--ndk DIR]
[--install-jnilibs]` собирает исполняемый файл для Android (патч 0007); с
`--install-jnilibs` он кладётся в `android/app/src/main/jniLibs/<ABI>/libipatool.so`
(игнорируется git). Workflow собирает `android-arm64-v8a` и `android-x86_64`
(NDK образа GitHub) и, в публичном репозитории, `linux-arm64` на нативном
arm64-раннере (патч 0008); в приватном это задание пропускается. Как движок
встроен в приложение и что проверено — `android/ENGINE.md`, раздел «Нативный
движок ipatool-cpp».

Состояние CI:

* run [47651753707](https://github.com/colossalblend/signumREP/actions/runs/47651753707)
  (коммит 56a4e5f): обе Android-сборки собрались и слинковались (NDK r30 образа
  GitHub), но задания упали на шаге Inspect — `find -type f` не находил
  `llvm-readelf` (в NDK это симлинк), артефакты не выгрузились. `linux-arm64` прошёл.
* run [47653298849](https://github.com/colossalblend/signumREP/actions/runs/47653298849)
  (коммит 87b2fd6, путь к `llvm-readelf` из NDK напрямую): **все 7 заданий
  зелёные**. Inspect проверяет, что NEEDED — только `libz`/`libdl`/`libm`/`libc`
  и интерпретатор `/system/bin/linker64`.

| Сборка | Размер | SHA-256 |
|---|---|---|
| `ipatool-cpp-1.3.7-signum-android-arm64` | 38881144 | `4fc11718c8499dd177a3abd9fc49faaf8dd28941dabe2fa95ecd397de1a40011` |
| `ipatool-cpp-1.3.7-signum-android-x86_64` | 38993672 | `37a21a70d1e631dbd709d28478e63eb4e56d5d18f4efaba07801ac445824f9cd` |
| `ipatool-cpp-1.3.7-signum-linux-arm64` | — | `98bfaad678292efd4aa994d0a4686eb83a66c5157440f140e44891e95a7e4527` (требует glibc ≥ 2.34) |

Обе Android-сборки дали один и тот же SHA-256 в обоих запусках. Проверено только
то, что сборка проходит и файл имеет нужный вид (ELF aarch64 PIE, API 26,
выравнивание 0x4000); **на Android-устройстве движок не запускался**, на
arm64-Linux — тоже (только сборка и проверка glibc). Приложение кладёт
arm64-сборку в APK как `lib/arm64-v8a/libipatool.so` — шаг в
`build-android.yml`; локально — `scripts/fetch-ipatool-android.sh`.
