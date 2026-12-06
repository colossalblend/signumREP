# Аудит зависимостей Rust — декабрь 2026

Проверка `cargo audit` (база RustSec на 2026-12-06) для `src-tauri` и `src-setup`.

## Закрыто

| Крейт | Было | Стало | Advisory |
|---|---|---|---|
| `zip` | 8.6.0 | 9.9.0 | 8 advisory, исправленных в 9.x |

`zip` обновлён во всех манифестах: `src-tauri/Cargo.toml`, `src-setup/Cargo.toml`,
`src-tauri/vendor/isideload/isideload/Cargo.toml` (у upstream isideload 0.6.0 тоже `zip ^9.9`).
В zip 9 `ZipFile::name()`, `ZipArchive::file_names()` и `name_for_index()` возвращают
`Result` (имя записи может быть не в UTF-8), код адаптирован:

- поиск `Payload/*.app/Info.plist` (`apple_signing::parse_ipa_metadata`, `ipa_inspect`,
  `install_server`, `main.rs`) пропускает записи с нечитаемыми именами;
- `repack_ipa` и распаковка в установщике (`src-setup`) на такой записи завершаются ошибкой,
  а не теряют файл молча;
- `extract_ipa_safely` по-прежнему опирается на `by_index` / `enclosed_name` /
  `is_symlink` / `unix_mode`; в zip 9 `enclosed_name()` для имени не в UTF-8 возвращает
  `None`, и такая запись отклоняется как недопустимый путь. Тесты
  `extract_ipa_safely_tests` и `repack_tests` проходят.

## Остаётся: нет исправленных версий upstream

### RUSTSEC-2023-0071 — `rsa` 0.9.10 (Marvin Attack)

Путь в дерево зависимостей: `apple-codesign-quick 0.1.0`, `cms 0.2.3` (через
apple-codesign-quick), `idevice 0.1.68`, `isideload` (вендоренный 0.5.2).

Исправленных версий нет:

- `isideload` 0.6.0 (последний релиз и ветка main) — `rsa ^0.9.9`;
- `apple-codesign-quick` 0.1.0 (единственный релиз) — `rsa ^0.9.9`, `cms ^0.2.3`;
- `cms` с `rsa 0.10` есть только как 0.3.0-rc (пре-релиз, несовместимый `der 0.8` /
  `x509-cert 0.3`), а apple-codesign-quick требует `cms 0.2`;
- `idevice` 0.1.68 (последний релиз и ветка master) — `rsa 0.9`.

Обновление требует перехода всей цепочки на `rsa 0.10` + `der 0.8` + `x509-cert 0.3`;
форка, который бы это делал и которому можно доверять, нет, поэтому `[patch]` не применяется.

**Фактическая угроза — низкая.** Marvin — это утечка закрытого ключа по времени
выполнения операции RSA с закрытым ключом, которое атакующий может многократно измерять
по сети (классически — оракул расшифровки PKCS#1 v1.5 на сервере). В Signum закрытые
ключи RSA используются только локально:

- генерация ключа и CSR сертификата разработчика (`cert_identity.rs` в isideload);
- подпись CMS (PKCS#1 v1.5, SHA-256) при подписании приложения (`apple-codesign-quick`);
- подпись/выпуск сертификатов пары в `idevice` (`ca.rs`, `remote_pairing`).

Расшифровки RSA по запросам извне нет, сетевой службы, отвечающей операцией с закрытым
ключом на произвольные данные атакующего, тоже нет. Подписи создаются по команде
пользователя над его же данными, время операции наружу не публикуется. Шифрование в
приложении (настройки, история, `apple_store`) — AES-GCM, не RSA.

### RUSTSEC-2026-0620 — `curve25519-dalek` 4.1.3 (ошибка в AVX-512 бэкенде)

Путь: `ed25519-dalek 2.2.0` и `x25519-dalek 2.0.1` ← `idevice 0.1.68`.

Исправление — `curve25519-dalek 5.1` (через `ed25519-dalek 3` / `x25519-dalek 3`).
В ветке master idevice уже переведён на `ed25519-dalek 3` / `x25519-dalek 3`, но релиза
на crates.io нет (0.1.68 от 2026-09-15 — последний). Неопубликованный master (с прочими
изменениями API и непротестированным кодом) через `[patch]` не подключаем.

**Фактическая угроза — нет для наших сборок.** По тексту advisory версии 4.0.0–4.1.3
задействуют AVX-512 бэкенд только при сборке **nightly**-компилятором (и CPU с
`avx512ifma` + `avx512vl`). Все сборки Signum (`.github/workflows/build-*.yml`) идут на
`dtolnay/rust-toolchain@stable`, `rust-toolchain`-файла и `RUSTFLAGS` с
`target-cpu=native` нет — используется serial/AVX2 бэкенд, который не затронут.
Кроме того, x-only умножение `x25519-dalek` не затронуто вовсе, а для `ed25519-dalek`
худший случай — ложный отказ проверки подписи, не утечка.

Условие сохранения: не собирать на nightly и не добавлять `-C target-cpu=native` /
`target_feature=+avx512ifma`.

## Предупреждения (не уязвимости)

`unmaintained`: `chrono` (RUSTSEC-2026-0543; также в `src-setup`), `zbus_names`,
`zvariant`, `zvariant_derive` (транзитивно через Tauri/Linux D-Bus). Исправленных
версий нет, действий не требуется.

## Что сделать, когда выйдут релизы

- `idevice` ≥ 0.1.69 с `ed25519-dalek 3` / `x25519-dalek 3` — обновить в
  `vendor/isideload/isideload/Cargo.toml`, это закроет RUSTSEC-2026-0620.
- Релиз `apple-codesign-quick` на `cms 0.3` / `rsa 0.10` вместе с `isideload` и
  `idevice` на `rsa 0.10` — закроет RUSTSEC-2023-0071.
- Повторить `cargo audit` в `src-tauri` и `src-setup`.
