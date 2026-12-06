# ipatool-cpp (движок v5) — вендорная копия

| Поле | Значение |
|------|----------|
| Upstream | https://github.com/Sorvigolova/ipatool |
| Тег | `v1.3.7` |
| Коммит | `852bb24ef1e0aef01812b94d76721cab5c3c391f` («Update release.yml», 2026-12-06T11:57:03+04:00) |
| Дата вендоринга | 2026-12-06 |
| Лицензия | MIT (© 2021 Majd Alfhaily), см. `LICENSE` — совместима с распространением в составе Signum; текст лицензии обязан идти вместе с бинарём |

## Раскладка

```text
third_party/ipatool-cpp/
├── LICENSE            копия upstream/LICENSE
├── SIGNUM-VENDOR.md   этот файл
├── upstream/          дерево тега v1.3.7 как есть (git archive, без .git) — НЕ править руками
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

**Поставляемые бинари `apple-tools/*/v5` — сборки upstream 1.3.7 без этих
патчей.** Патчи (в том числе докачка из 0006) начинают работать только после
пересборки workflow `.github/workflows/build-ipatool-cpp.yml` и замены бинарей
с обновлением sha256 в `apple-tools/SOURCE.json`. Версия в бинаре не меняется:
у движка нет команды версии (номер есть только в ресурсах Windows, где он
обязан быть числовым), а Signum версию движка не разбирает — отличить сборку
Signum можно по имени артефакта `ipatool-cpp-<версия>-signum-<платформа>`.
