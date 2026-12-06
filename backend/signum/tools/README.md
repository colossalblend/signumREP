# Обновления компонентов Signum

Содержимое этой папки разворачивается на API-сервере в `signum/files/tools/`, а endpoint `tools.php` остаётся в `signum/`. Клиент получает только манифест для своей платформы, скачивает файл по адресу из манифеста через закреплённое HTTPS-соединение и до замены проверяет **размер** и **SHA-256**. Если проверка или загрузка не проходит, приложение продолжает использовать последнюю проверенную либо встроенную версию.

| Платформа | Обязательные компоненты из текущей поставки | Дополнительный компонент |
|---|---|---|
| Windows x64 | `ipatool-v2`, `ipatool-v3`, `anisette` | — |
| macOS x64 / Apple Silicon | `ipatool-v2`, `ipatool-v3` | `anisette`, если предоставлен совместимый бинарный файл |
| Linux x64 / ARM64 | `ipatool-v2` | `anisette`, если предоставлен совместимый бинарный файл |

Для подготовки релиза из корня репозитория выполните PowerShell-команду. Она очищает старые файлы в `backend/signum/files/tools/<платформа>`, копирует текущие бинарные файлы, вычисляет контрольные суммы и создаёт `manifest.json`.

```powershell
.\scripts\publish_tools_release.ps1 -IpatoolVersion 3.9.9.3
```

Если появились нативные сборки anisette для macOS или Linux, передайте пути к ним. Они будут добавлены в соответствующие разделы манифеста и начнут автоматически обновляться на этих платформах.

```powershell
.\scripts\publish_tools_release.ps1 `
  -IpatoolVersion 3.9.9.3 `
  -AnisetteVersion 3.0.1 `
  -MacOsAnisetteX64 C:\release\macos-x64\anisette `
  -MacOsAnisetteArm64 C:\release\macos-arm64\anisette `
  -LinuxAnisetteX64 C:\release\linux-x64\anisette `
  -LinuxAnisetteArm64 C:\release\linux-arm64\anisette
```

После запуска скрипта разверните на сервере **всю** папку `backend/signum`, включая `tools.php`, `files/tools/manifest.json` и подкаталоги с бинарными файлами. Веб-серверу требуется только право на чтение файлов. Не меняйте бинарные файлы вручную после генерации манифеста: `tools.php` сверяет их размер и SHA-256 с манифестом и исключает изменённый файл из ответа.

> `anisette` для macOS и Linux будет доставляться только после публикации совместимого нативного бинарного файла. Текущий репозиторий содержит `anisette.exe` только для Windows; скрипт не маскирует отсутствие неподдерживаемого файла.

## Движок v5 (`ipatool-v5`) — сборка Signum 1.3.7-signum.1

Репозиторий приватный, артефакты GitHub Actions людям недоступны, поэтому движок v5 раздаётся только с этого зеркала. Положите на сервер (рядом с `tools.php`, в `signum/files/tools/`) бинари из артефактов, **переименовав** их, и обновлённый `files/tools/manifest.json`:

| Файл на сервере | Откуда | Размер | SHA-256 |
|---|---|---|---|
| `files/tools/windows-x64/ipatool-v5-1.3.7-signum.1.exe` | run 47642955497, `ipatool-cpp-signum-windows-amd64` → `ipatool-cpp-1.3.7-signum-windows-amd64.exe` | 38402048 | `241ea788942eb1a5f20474328eedf61e9ddd60de84aceeac8572b8a8feb28255` |
| `files/tools/macos-arm64/ipatool-v5-1.3.7-signum.1` | run 47642955497, `ipatool-cpp-signum-macOS-arm64` → `ipatool-cpp-1.3.7-signum-macOS-arm64` | 38795392 | `84c2e54a06d4ba6550ebf3057d8d2958fb6587b88b34e7dd3347b13efa941d10` |
| `files/tools/macos-x64/ipatool-v5-1.3.7-signum.1` | run 47642955497, `ipatool-cpp-signum-macOS-amd64` → `ipatool-cpp-1.3.7-signum-macOS-amd64` | 39039840 | `171bfdd88e903ea71b5e16ada6ff8c42430b8daebdc59a1ed6850eea1f1c11b5` |
| `files/tools/linux-x64/ipatool-v5-1.3.7-signum.1` | run 47650434219, `ipatool-cpp-signum-linux-amd64` → `ipatool-cpp-1.3.7-signum-linux-amd64` | 40569344 | `ee5a184bde81c8120145258666a6155d57a2e4881b50be7e3a8db43e28411ef8` |

Runs: https://github.com/colossalblend/signumREP/actions/runs/47642955497 и https://github.com/colossalblend/signumREP/actions/runs/47650434219 (артефакты хранятся до 2027-03-06). Linux берётся из второго запуска: в первом бинарь требовал glibc 2.43.

Если на сервере `manifest.json` новее репозиторного, перенесите только четыре блока `ipatool-v5`. Проверка: `tools.php?target=<платформа>` должен вернуть `ipatool-v5` с версией `1.3.7-signum.1`; если записи нет — размер или SHA-256 файла не совпали с манифестом, и клиент остаётся на встроенном upstream 1.3.7.

`publish_tools_release.ps1` берёт v5 из `apple-tools/<платформа>/v5/ipatool[.exe]` и `linux_x64/ipatool-v5`: перед запуском положите туда бинари сборки Signum, иначе под меткой `1.3.7-signum.1` уйдёт upstream.
