#!/usr/bin/env bash
# Сборка движка v5 (ipatool-cpp) из вендорных исходников third_party/ipatool-cpp.
#
#   scripts/build-ipatool-cpp.sh [--static|--dynamic] [--arch arm64|x86_64]
#                                [--out DIR] [--jobs N] [-- <доп. аргументы cmake>]
#   scripts/build-ipatool-cpp.sh --android arm64-v8a|x86_64 [--ndk DIR] [--api N]
#                                [--install-jnilibs] [--out DIR] [-- <доп. аргументы cmake>]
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
# --android ABI — кросс-сборка NDK (r27+; патч 0007, проект upstream/android):
#           все зависимости из исходников тем же тулчейном, один PIE-исполняемый
#           файл со статическим libc++. NDK: --ndk, иначе $ANDROID_NDK_HOME,
#           $ANDROID_NDK_ROOT или $ANDROID_NDK_LATEST_HOME. API по умолчанию 26.
#           Нужны cmake, ninja или make, python3. Без сети — исходники
#           зависимостей через `-- -DIPATOOL_DEPS_DIR=<каталог>` (см. android/CMakeLists.txt).
#           --install-jnilibs кладёт результат в
#           android/app/src/main/jniLibs/<ABI>/libipatool.so (в git не попадает):
#           Signum запускает его из nativeLibraryDir (android/ENGINE.md).
#
# Windows: см. .github/workflows/build-ipatool-cpp.yml (MSVC + vcpkg).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENDOR="$ROOT/third_party/ipatool-cpp"
WORK="$ROOT/build/ipatool-cpp"
OUT="$WORK/out"
MODE=static
ARCH=""
ANDROID_ABI=""
ANDROID_API=26
NDK="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-${ANDROID_NDK_LATEST_HOME:-}}}"
INSTALL_JNILIBS=0
JOBS="$( (command -v nproc >/dev/null && nproc) || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
EXTRA=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --static)  MODE=static ;;
    --dynamic) MODE=dynamic ;;
    --arch)    ARCH="$2"; shift ;;
    --android) MODE=android; ANDROID_ABI="$2"; shift ;;
    --ndk)     NDK="$2"; shift ;;
    --api)     ANDROID_API="$2"; shift ;;
    --install-jnilibs) INSTALL_JNILIBS=1 ;;
    --out)     OUT="$2"; shift ;;
    --jobs)    JOBS="$2"; shift ;;
    --)        shift; EXTRA=("$@"); break ;;
    -h|--help) sed -n '2,37p' "${BASH_SOURCE[0]}"; exit 0 ;;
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

VERSION="$(grep -m1 -E 'project\(ipatool VERSION' "$SRC/CMakeLists.txt" \
           | sed -E 's/.*VERSION[[:space:]]+([0-9]+\.[0-9]+\.[0-9]+).*/\1/')"

if [[ "$MODE" == android ]]; then
  case "$ANDROID_ABI" in
    arm64-v8a) SUFFIX=android-arm64 ;;
    x86_64)    SUFFIX=android-x86_64 ;;
    *) echo "--android: ABI arm64-v8a или x86_64, получено «$ANDROID_ABI»" >&2; exit 2 ;;
  esac
  [[ -n "$NDK" && -f "$NDK/build/cmake/android.toolchain.cmake" ]] || {
    echo "не найден Android NDK: укажите --ndk DIR или ANDROID_NDK_HOME" >&2; exit 1; }
  [[ -f "$SRC/android/CMakeLists.txt" ]] || { echo "нет $SRC/android/CMakeLists.txt (патч 0007)" >&2; exit 1; }
  BLD="$WORK/build-android-$ANDROID_ABI"
  GEN=(); command -v ninja >/dev/null 2>&1 && GEN=(-G Ninja)
  echo "==> cmake configure (android $ANDROID_ABI, API $ANDROID_API, NDK $NDK)"
  cmake -S "$SRC/android" -B "$BLD" ${GEN[@]+"${GEN[@]}"} -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
        -DANDROID_ABI="$ANDROID_ABI" -DANDROID_PLATFORM="android-$ANDROID_API" \
        -DANDROID_STL=c++_static -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON ${EXTRA[@]+"${EXTRA[@]}"}
  echo "==> cmake build (-j$JOBS)"
  cmake --build "$BLD" --parallel "$JOBS"
  NAME="ipatool-cpp-${VERSION}-signum-${SUFFIX}"
  cp "$BLD/ipatool" "$OUT/$NAME"
  chmod +x "$OUT/$NAME"
  if [[ "$INSTALL_JNILIBS" == 1 ]]; then
    JNI="$ROOT/android/app/src/main/jniLibs/$ANDROID_ABI"
    mkdir -p "$JNI"
    cp "$BLD/ipatool" "$JNI/libipatool.so"
    echo "==> jniLibs: $JNI/libipatool.so"
  fi
  if command -v sha256sum >/dev/null 2>&1; then SUM="$(sha256sum "$OUT/$NAME" | cut -d' ' -f1)"
  else SUM="$(shasum -a 256 "$OUT/$NAME" | cut -d' ' -f1)"; fi
  echo "==> готово: $OUT/$NAME"
  echo "    sha256 $SUM"
  exit 0
fi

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

NAME="ipatool-cpp-${VERSION}-signum-${SUFFIX}"
[[ "$MODE" == dynamic ]] && NAME="${NAME}-dynamic"
cp "$BLD/ipatool" "$OUT/$NAME"
chmod +x "$OUT/$NAME"

if command -v sha256sum >/dev/null 2>&1; then SUM="$(sha256sum "$OUT/$NAME" | cut -d' ' -f1)"
else SUM="$(shasum -a 256 "$OUT/$NAME" | cut -d' ' -f1)"; fi
echo "==> готово: $OUT/$NAME"
echo "    sha256 $SUM"
