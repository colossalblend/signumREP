# Android Signum — контекст

Собрано из живых логов и репозитория на 2026-08-30. Как интерфейс, так и движок.

## Устройства и ADB
- Тестовое устройство: **Pixel 6 Pro**, ADB-хост: `adb-1C241FDEE003XT-DZnNsN._adb-tls-connect._tcp`.
- Не пытаться ставить на второй телефон (в логе было: смесь `Signum` процессов от двух устройств путает).
- ADB часто уходит в `offline` — помогает `adb reconnect` либо рестарт daemon.
- `run-as` НЕ работает в наших debug-сборках — поэтому отладка только через logcat и `DumpsDump` (см. файлы дебага внутри приложения).

## Что починено (2026-08-29)

### 1. Вход (2FA)
**Симптом:** `invalid Trust Key (-45003)` при отправке кода в `verify/trusteddevice/securitycode`.

**Причина:** Apple ждёт код **в JSON-теле POST**, а клиент слал его заголовком `security-code` — malformed request. Плюс пропускали обязательные заголовки.

Этот исторический раздел описывает удалённый Kotlin-клиент. Текущий вход
выполняется нативным `ipatool-cpp`: `auth login` и передача кода через stdin
или `--auth-code`; отдельный `AppleAccount.kt` больше не используется.

После этого в GSA вход идёт дальше — этап логина корректен.

### 2. Сборка
- версия на Pixel сейчас: `1.1.2 (build 17)`.
- Основной APK: `android/app/build/outputs/apk/debug/app-debug.apk`.
- Пересборка: `gradlew.bat :app:assembleDebug` в `android/`. Не трогай грейдлу, просто APK build.

## App Store session на Android

Старые заметки ниже о Kotlin SAP-клиенте устарели: Android использует единый
нативный `libipatool.so`, который собирается и проверяется в GitHub Actions.

Перед выпуском APK workflow проверяет наличие и архитектуру `libipatool.so`,
его командный контракт, подпись APK и hosted emulator smoke test. Реальный
вход Apple ID и FairPlay требуют отдельной проверки на физическом устройстве.

Уведомления о ходе и завершении задач уже реализованы через foreground `QueueService`; разрешение на уведомления запрашивается при первой поставленной задаче.

## Правила, которые держать в голове

- Не запускать локальные сборки и эмуляторы; Android build/smoke выполняются в
  GitHub Actions.
- Изменение не публиковать в APK-канал.
- Публичная репозитория. Пароли, cookie, PLIST Никогда не коммитить.
- Логи Play-iOS (`SignumLogin`, `SignumStore`, `SignumDl`, `SignumUsb`, `SignumMux`, `SignumPair`) — смотреть logcat. Остерегаться dump шума от WindowManager etc.

## Официальный канал

Если что-то пойдёт не так с my build версией — полезно иметь в виду, что последний работающий APK в канале `1.1.0 build 12` (от него не зависит билд в репо).
