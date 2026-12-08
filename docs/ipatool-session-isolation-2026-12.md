# Отдельная папка сессии движка для Signum + перенос аккаунта из IPA_Downloader (декабрь 2026)

## Статус: сделано

* Код: `src-tauri/src/engine_home.rs` (папка, переезд, перенос), `apple_store.rs`
  (`encrypt_ipatool_account`, `ipatool_machine_id`), `main.rs` (`ipatool_data_dir`,
  `ipatool_home_for_child`, `cookie_lock_path`, `adi-state` в копиях сессий, запуск в `setup()`),
  `uninstall.rs` (общий `~/.ipatool` больше не удаляется), UI —
  `src/components/IpaDownloaderImport.tsx` на странице «Аккаунт».
* Папка движка: `<app_local_data_dir>/engine-home/.ipatool` — Windows
  `%LOCALAPPDATA%\pw.appbank.signum\engine-home`, macOS
  `~/Library/Application Support/pw.appbank.signum/engine-home`, Linux
  `~/.local/share/pw.appbank.signum/engine-home`. Подменённый дом получает только сам движок
  (`ipatool*`), остальные утилиты — настоящий профиль.
* Проверено на собранном из `third_party/ipatool-cpp` движке (Linux):
  `IPATOOL_BIN=… cargo test engine_reads_reencrypted -- --ignored` — файл IPA_Downloader (пустой ключ)
  открывается, перешифрованный ключом Signum открывает сам движок с подменённым `HOME`, исходный файл
  не меняется.
* Перенос всегда делает аккаунт активным и сразу проверяет его `auth info`; при неудаче возвращаются
  прежняя копия сессии и прежний активный аккаунт.
* Не проверено руками: Windows с `KeychainEnabled=True` в IPA_Downloader (снятие DPAPI через PowerShell,
  пробуются `ConvertTo-SecureString` и `ProtectedData`+Base64) и живой сценарий «оба приложения на одной
  машине» (п. 4).

---

Ниже — исходный проект.

## 1. Что ломается сейчас

Signum и IPA_Downloader запускают один и тот же движок ipatool-cpp, и оба держат сессию в
**одной папке** `~/.ipatool` (`account`, `cookies`, `adi-state`). Разница только в ключе:

| | ключ файла `account` |
|---|---|
| IPA_Downloader | `--keychain-passphrase` не передаётся → ключ = `machine_id + "nice_key_is_nice" + ""` (на Windows с `KeychainEnabled=True` — GUID из `~/.ipatool/keychain-passphrase`, DPAPI) |
| Signum | всегда `--keychain-passphrase <случайный ключ>` (`get_or_create_random_passphrase`, `~/.signum/keychain_passphrase` + системный keyring) |

Отсюда два сценария поломки:

1. **Signum → IPA_Downloader.** Вход в Signum перезаписывает `~/.ipatool/account`, зашифровав его своим
   ключом. IPA_Downloader делает `auth info` без ключа → расшифровка не проходит → «аккаунт вылетел», и
   `Clear-ActiveAccountFiles` **удаляет** `account`, `adi-state`, `cookies`, `login`.
2. **IPA_Downloader → Signum.** Вход в IPA_Downloader перезаписывает тот же файл без ключа. Signum
   видит «сломанную» сессию и сам чистит папку (`reset_ipatool_local_store`, `sanitize_ipatool_session_files`,
   замены при переключении аккаунта в `restore_ipatool_session_for_account`) — удаляя уже аккаунт
   IPA_Downloader.

Кроме того, уже сейчас общую папку трогают:

* `uninstall.rs:196` — при удалении Signum стирается **весь** `~/.ipatool`, включая аккаунты IPA_Downloader;
* `settings_transfer.rs` — импорт настроек на другой машине пишет в `~/.ipatool` поверх чужой сессии.

Убрать `--keychain-passphrase` (как в IPA_Downloader) мало: папка с одним «активным» аккаунтом всё
равно общая, и каждый вход одной программы выбивает аккаунт другой.

## 2. Решение: у Signum своя папка движка

### Почему это возможно без правки движка

`third_party/ipatool-cpp/upstream/main.cpp:158-190`:

```cpp
static std::string home_dir() {          // Windows: USERPROFILE, затем HOME; *nix: HOME
static const std::string CONFIG_DIR = home_dir() + "/.ipatool";
```

* Папку определяет **только** переменная окружения процесса. Signum и так уже задаёт её дочернему
  процессу (`apply_ipatool_child_env`, `ipatool_home_for_child`, main.rs ≈16907 и ≈17013).
* `adi-state` лежит рядом с jar cookies (`appstore.cpp:1991-1995`, `dir + "/adi-state"`) — уедет туда же.
* Привязка шифрования к машине (`hwid.cpp`) переменные окружения **не читает** — `machine_id` тот же,
  ключ файла `account` от смены папки не меняется.
* Go-движки (v2/v3/v6) берут дом через `os.UserHomeDir()` — тоже из `HOME`/`USERPROFILE`.

### Где будет папка

```
<app_config_dir>/engine-home/.ipatool/      account, cookies, adi-state, keyring/…
```

(`app_config_dir` — та же папка, где уже лежат `accounts/<email>/`; на Windows это `%APPDATA%\<id>`,
путь пропускаем через `windows_short_path`, как сейчас.)

### Изменения в коде (src-tauri)

1. **Один источник пути.** `static ENGINE_HOME: OnceLock<PathBuf>` заполняется в `setup()` из
   `app.path().app_config_dir()?.join("engine-home")` (папка создаётся сразу).
   * `ipatool_data_dir()` (main.rs ≈11385) → `ENGINE_HOME/.ipatool`;
   * `ipatool_home_for_child()` (≈16907) → `ENGINE_HOME`;
   * `cookie_lock_path()` (≈12112) → `ipatool_data_dir()/cookies.lock` (сейчас там отдельный
     `USERPROFILE`/`HOME`);
   * `ipatool_session_diag()` (≈3078) — печатать новую папку.
   Остальной код (`apple_store::load_ipatool_session`, `settings_transfer`, бэкапы по email, pty_login)
   уже ходит через `ipatool_data_dir()` / `apply_ipatool_child_env` и переедет сам.
2. **Подменять `HOME`/`USERPROFILE` только движку.** Блок «Force a consistent home» в
   `apply_ipatool_child_env` выполнять при `is_ipatool_engine_binary(program)`; ideviceinstaller, zsign
   и прочие помощники получают настоящий дом. (`HOMEDRIVE`/`HOMEPATH` — как сейчас.)
3. **Общий `~/.ipatool` Signum больше не пишет и не удаляет никогда:**
   * `uninstall.rs:196` — удалять `engine-home` (вместе с app_config_dir), а не `~/.ipatool`;
   * `settings_transfer.rs` — экспорт/импорт ходят в `ipatool_data_dir()`, то есть уже в свою папку;
     проверить, что архивы старого формата (`"ipatool"`) распаковываются туда же.
   Единственное оставшееся обращение к `~/.ipatool` — **чтение** при импорте (п. 4).
4. Ключ `--keychain-passphrase` и режимы «random/custom» оставляем как есть: в своей папке они никому
   не мешают, а все уже сохранённые сессии Signum зашифрованы именно им.

### Переезд при обновлении Signum (один раз, при старте, под `ipatool_lock`)

Если в `engine-home/.ipatool/account` пусто:

1. есть активный аккаунт (`active_account_email`) и его копия в `accounts/<email>/` →
   `restore_ipatool_session_for_account` (теперь он пишет в новую папку);
2. иначе, если `~/.ipatool/account` **расшифровывается ключом Signum** (`decrypt_ipatool_account` с
   `resolve_ipatool_keychain`) — это сессия Signum: **скопировать** `account`, `cookies`, `adi-state`
   в новую папку. Старый файл в `~/.ipatool` не трогаем (IPA_Downloader его всё равно не прочитает и
   сам почистит);
3. если `~/.ipatool/account` открывается пустым ключом — это аккаунт IPA_Downloader: ничего не
   делаем, на странице «Аккаунт» показываем предложение перенести его (п. 3).

Маркер `engine-home/.migrated-v1`, чтобы шаг не повторялся.

## 3. Перенос аккаунта из IPA_Downloader

Требование: активный аккаунт должен **остаться** в IPA_Downloader. Поэтому только копирование, без
записи в `~/.ipatool`.

### Откуда брать

* активный аккаунт: `~/.ipatool/{account, cookies, adi-state}`;
* сохранённые аккаунты мультиаккаунта IPA_Downloader: `~/.ipatool/<email>/{account, cookies, adi-state}`.

### Как открыть чужой `account`

Ключи пробуем по очереди через уже существующий `apple_store::decrypt_ipatool_account`:

1. `""` (по умолчанию в IPA_Downloader на всех ОС);
2. только Windows: GUID из `~/.ipatool/keychain-passphrase` (IPA_Downloader с `KeychainEnabled=True`),
   снять DPAPI через `CryptUnprotectData` (`windows-sys`, тот же пользователь). **Точный формат файла
   уточнить по `IPA_Downloader.ps1`** (вероятно, `ConvertFrom-SecureString`, hex DPAPI-блоба).

Email — из расшифрованного JSON (`email`), без запуска движка.

### Перешифровка под ключ Signum

Дописать в `apple_store.rs` `encrypt_ipatool_account(json, machine, passphrase)` — зеркало
`decrypt_ipatool_account`, формат v2 из `main.cpp`:

```
[0x02][salt_len=16 LE u32][salt 16][IV 12][GCM tag 16][ciphertext]
key = PBKDF2-SHA256(machine_id + "nice_key_is_nice" + passphrase, salt, 100000, 32)
```

Новые случайные salt и IV; тест: `decrypt(encrypt(x, k), k) == x` и что файл открывает сам движок
(`auth info` с ключом Signum).

### Шаги импорта

1. Под `ipatool_lock`: прочитать файлы из `~/.ipatool` (или `~/.ipatool/<email>/`) **только на чтение**.
2. Расшифровать (п. выше), перешифровать ключом Signum.
3. Записать в `accounts/<email>/{account, cookies, adi-state}` (через `copy_file_if_exists`/атомарную запись).
4. Если пользователь делает его активным — `restore_ipatool_session_for_account` в `engine-home`,
   затем `auth info` для проверки. Ошибка → удалить только то, что создали в `accounts/<email>/`.
5. В `~/.ipatool` не пишем ничего; IPA_Downloader продолжает работать с тем же аккаунтом.

`backup_ipatool_session_for_account` / `restore_ipatool_session_for_account` сейчас не копируют
`adi-state` — добавить: токен аккаунта и состояние ADI должны ехать вместе.

### UI

Страница «Аккаунт»: кнопка «Перенести из IPA Downloader», показывается, если в `~/.ipatool` нашёлся
хотя бы один расшифровываемый аккаунт. Список email → «Добавить» / «Добавить и сделать активным».
Подпись: «Аккаунт останется и в IPA Downloader».

## 4. Риски и что проверить руками

* **Одна сессия Apple в двух программах.** После импорта обе используют один `passwordToken`.
  Локальный `auth revoke` в ipatool-cpp сеть не трогает — Signum не выбьет IPA_Downloader. Но если
  Apple отзовёт токен (смена пароля, выход на всех устройствах), вылетят обе.
* **adi-state в двух копиях** (Windows/Linux): счётчики OTP расходятся. Ожидаемо безопасно (ADI
  провизия машинная), но проверить: импорт → загрузка в Signum → загрузка в IPA_Downloader →
  снова Signum, обе должны работать. Если Apple начнёт ругаться — импортировать без `adi-state` и
  дать движку пройти провизию заново. На macOS CoreADI живёт в `/Users/Shared/adi` — общая в любом случае.
* **macOS**: убедиться, что спутники kbsync/CommerceKit, если они запускаются с подменённым `HOME`,
  не ищут что-то в `~/Library` (п. 2 «только движку» это закрывает, если они не считаются движком).
* **Путь с кириллицей/пробелами** (`%APPDATA%`, `Application Support`): движок 1.3.7 читает
  `USERPROFILE` через wide API, плюс `windows_short_path`.
* **Android** не затрагивается (IPA_Downloader там нет, папку задаёт патч 0007).

## 5. Порядок работ

1. `ENGINE_HOME` + `ipatool_data_dir`/`ipatool_home_for_child`/`cookie_lock_path`, подмена дома
   только движку; `adi-state` в бэкапах по email.
2. Переезд при старте + исправление `uninstall.rs`.
3. `encrypt_ipatool_account` + тесты.
4. Команда `import_ipa_downloader_accounts` (список + импорт) и UI на странице «Аккаунт».
5. Ручная проверка на Windows и macOS по сценариям из п. 4 (оба приложения на одной машине:
   вход в Signum не выбивает IPA_Downloader и наоборот).
