#!/usr/bin/env bash
# Нативный движок ipatool-cpp для локальной сборки APK без NDK.
#
#   scripts/fetch-ipatool-android.sh [RUN_ID] [--abi arm64-v8a|x86_64] [--branch BRANCH]
#
# Берёт исполняемый файл из артефакта workflow «Build ipatool-cpp (engine v5)»
# (.github/workflows/build-ipatool-cpp.yml, задание android-<ABI>), сверяет
# SHA256SUMS и кладёт в android/app/src/main/jniLibs/<ABI>/libipatool.so — в git
# этот файл не попадает (.gitignore). Без RUN_ID — последний завершённый запуск
# ветки, в котором есть нужный артефакт. Нужен gh с доступом к репозиторию:
# артефакты Actions скачиваются только с токеном.
#
# CI (build-android.yml) движок не скачивает, а собирает тем же
# scripts/build-ipatool-cpp.sh --android arm64-v8a --install-jnilibs. Собрать
# локально с NDK можно той же командой. Подробности — android/ENGINE.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="${GH_REPO:-colossalblend/signumREP}"
ABI=arm64-v8a
RUN=""
BRANCH=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --abi)    ABI="$2"; shift ;;
    --branch) BRANCH="$2"; shift ;;
    -h|--help) sed -n '2,16p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) RUN="$1" ;;
  esac
  shift
done

case "$ABI" in arm64-v8a|x86_64) ;; *) echo "ABI: arm64-v8a или x86_64" >&2; exit 2 ;; esac
command -v gh >/dev/null || { echo "нужен gh (GitHub CLI)" >&2; exit 1; }
[[ -n "$BRANCH" ]] || BRANCH="$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
NAME="ipatool-cpp-signum-android-$ABI"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fetch() {
  rm -rf "$TMP/a"
  gh run download "$1" -R "$REPO" -n "$NAME" -D "$TMP/a" >/dev/null 2>"$TMP/err"
}

if [[ -n "$RUN" ]]; then
  fetch "$RUN" || { echo "не удалось скачать $NAME из запуска $RUN:" >&2; cat "$TMP/err" >&2; exit 1; }
else
  # Запуск может быть «failure» из-за другого задания (Windows, macOS) — тогда
  # Android-артефакт в нём всё равно есть. Перебираем последние завершённые.
  found=""
  for id in $(gh run list -R "$REPO" --workflow build-ipatool-cpp.yml --branch "$BRANCH" \
                --status completed --limit 15 --json databaseId -q '.[].databaseId'); do
    if fetch "$id"; then RUN="$id"; found=1; break; fi
  done
  [[ -n "$found" ]] || {
    echo "нет запуска ветки $BRANCH, из которого скачался бы $NAME; последняя ошибка gh:" >&2
    cat "$TMP/err" >&2 2>/dev/null; exit 1; }
fi

(cd "$TMP/a" && sha256sum -c SHA256SUMS)
BIN="$(ls "$TMP"/a/ipatool-cpp-*-signum-android-* | head -n1)"
DEST="$ROOT/android/app/src/main/jniLibs/$ABI/libipatool.so"
mkdir -p "$(dirname "$DEST")"
install -m 755 "$BIN" "$DEST"
echo "==> run $RUN: $(basename "$BIN") -> ${DEST#"$ROOT"/}"
echo "    sha256 $(sha256sum "$DEST" | cut -d' ' -f1)"
