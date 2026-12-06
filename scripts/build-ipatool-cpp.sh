#!/usr/bin/env bash
# Сборка движка v5 (ipatool-cpp) из вендорных исходников third_party/ipatool-cpp.
#
#   scripts/build-ipatool-cpp.sh [--static|--dynamic] [--arch arm64|x86_64]
#                                [--out DIR] [--jobs N] [-- <доп. аргументы cmake>]
#
# Что делает:
#   1. копирует third_party/ipatool-cpp/upstream (дерево тега как есть) в
#      build/ipatool-cpp/src — upstream в репозитории остаётся нетронутым;
#   2. накладывает по порядку third_party/ipatool-cpp/patches/*.patch;
#   3. собирает CMake'ом по рецепту upstream (.github/workflows/release.yml);
#   4. кладёт бинарь в --out (по умолчанию build/ipatool-cpp/out) и печатает SHA-256.
#
# --static  (по умолчанию) — рецепт релизов upstream: mbedTLS, curl и (на macOS)
#           unicorn собираются из исходников через ExternalProject. Нужен доступ к
#           github.com (mbedTLS, unicorn) и curl.se (исходники curl).
#           Linux: apt install build-essential cmake pkg-config python3 \
#                  libcurl4-openssl-dev libminizip-dev zlib1g-dev libbz2-dev
#           macOS: Xcode CLT + cmake, больше ничего.
#           Важно: libunicorn-dev ставить НЕ надо — если CMake найдёт системный
#           libunicorn.so, бинарь будет зависеть от него; без него unicorn
#           собирается из исходников и вшивается статически.
# --dynamic — быстрая проверочная сборка на системных библиотеках, без загрузок.
#           Linux: apt install cmake g++ libcurl4-openssl-dev libminizip-dev \
#                  libmbedtls-dev nlohmann-json3-dev libunicorn-dev zlib1g-dev
#           Бинарь зависит от .so системы — для поставки не годится.
#
# Windows: см. .github/workflows/build-ipatool-cpp.yml (MSVC + vcpkg).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENDOR="$ROOT/third_party/ipatool-cpp"
WORK="$ROOT/build/ipatool-cpp"
OUT="$WORK/out"
MODE=static
ARCH=""
JOBS="$( (command -v nproc >/dev/null && nproc) || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
EXTRA=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --static)  MODE=static ;;
    --dynamic) MODE=dynamic ;;
    --arch)    ARCH="$2"; shift ;;
    --out)     OUT="$2"; shift ;;
    --jobs)    JOBS="$2"; shift ;;
    --)        shift; EXTRA=("$@"); break ;;
    -h|--help) sed -n '2,25p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

[[ -f "$VENDOR/upstream/CMakeLists.txt" ]] || { echo "нет $VENDOR/upstream" >&2; exit 1; }

SRC="$WORK/src"
BLD="$WORK/build-$MODE${ARCH:+-$ARCH}"
echo "==> подготовка исходников: $SRC"
rm -rf "$SRC"
mkdir -p "$SRC" "$OUT"
cp -R "$VENDOR/upstream/." "$SRC/"

shopt -s nullglob
for p in "$VENDOR"/patches/*.patch; do
  echo "==> патч $(basename "$p")"
  # git apply работает и вне git-репозитория; patch(1) — запасной вариант.
  # GIT_CEILING_DIRECTORIES не даёт git найти сам репозиторий Signum выше $SRC:
  # иначе пути в патче считались бы от корня Signum и патч молча пропускался бы.
  if command -v git >/dev/null 2>&1; then
    (cd "$SRC" && GIT_CEILING_DIRECTORIES="$WORK" git apply --whitespace=nowarn "$p")
  else
    patch -d "$SRC" -p1 --forward < "$p"
  fi
done
shopt -u nullglob

ARGS=(-S "$SRC" -B "$BLD" -DCMAKE_BUILD_TYPE=Release)
[[ "$MODE" == static ]] && ARGS+=(-DSTATIC_BUILD=ON) || ARGS+=(-DSTATIC_BUILD=OFF)

case "$(uname -s)" in
  Darwin)
    [[ -z "$ARCH" ]] && ARCH="$(uname -m)"
    if [[ "$ARCH" == arm64 ]]; then TARGET=11.0; else TARGET=10.15; fi
    ARGS+=(-DCMAKE_OSX_ARCHITECTURES="$ARCH" -DCMAKE_OSX_DEPLOYMENT_TARGET="$TARGET")
    SUFFIX="macOS-$([[ "$ARCH" == arm64 ]] && echo arm64 || echo amd64)"
    ;;
  Linux)
    SUFFIX="linux-$([[ "$(uname -m)" == aarch64 ]] && echo arm64 || echo amd64)"
    ;;
  *) echo "неподдерживаемая ОС: $(uname -s); для Windows используйте workflow" >&2; exit 1 ;;
esac

# Генератор по умолчанию (Unix Makefiles): ExternalProject curl вызывает $(MAKE),
# под Ninja он ломается — так же делает upstream.
echo "==> cmake configure ($MODE${ARCH:+, $ARCH})"
cmake "${ARGS[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
echo "==> cmake build (-j$JOBS)"
cmake --build "$BLD" --parallel "$JOBS"

VERSION="$(grep -m1 -E 'project\(ipatool VERSION' "$SRC/CMakeLists.txt" \
           | sed -E 's/.*VERSION[[:space:]]+([0-9]+\.[0-9]+\.[0-9]+).*/\1/')"
NAME="ipatool-cpp-${VERSION}-signum-${SUFFIX}"
[[ "$MODE" == dynamic ]] && NAME="${NAME}-dynamic"
cp "$BLD/ipatool" "$OUT/$NAME"
chmod +x "$OUT/$NAME"

if command -v sha256sum >/dev/null 2>&1; then SUM="$(sha256sum "$OUT/$NAME" | cut -d' ' -f1)"
else SUM="$(shasum -a 256 "$OUT/$NAME" | cut -d' ' -f1)"; fi
echo "==> готово: $OUT/$NAME"
echo "    sha256 $SUM"
