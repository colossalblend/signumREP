#!/usr/bin/env bash
# Прогон APK на эмуляторе (вызывается из .github/workflows/android-smoke.yml
# внутри android-emulator-runner): установка, запуск, monkey по всем экранам,
# logcat, снимки экрана, выжимка падений в out/crashes.txt.
set -u
OUT="${GITHUB_WORKSPACE:-.}/out"
mkdir -p "$OUT"
: > "$OUT/status.txt"
: > "$OUT/crashes.txt"
EVENTS="${EVENTS:-4000}"

adb wait-for-device
adb shell getprop ro.product.cpu.abilist | tee -a "$OUT/status.txt"
adb logcat -c || true
adb logcat -v threadtime > "$OUT/logcat.txt" 2>&1 &
LOGCAT_PID=$!

if adb install -r -g "$APK" > "$OUT/install.txt" 2>&1; then
  echo "install=ok" >> "$OUT/status.txt"
else
  echo "install=failed" >> "$OUT/status.txt"
  cat "$OUT/install.txt"
  kill "$LOGCAT_PID" 2>/dev/null
  exit 0
fi

PKG="$(adb shell pm list packages | tr -d '\r' | grep -o 'com\.appbank\.signum[^ ]*' | head -n 1)"
echo "package=$PKG" >> "$OUT/status.txt"

shot() { adb exec-out screencap -p > "$OUT/screen-$1.png" 2>/dev/null || true; }
alive() { adb shell pidof "$PKG" >/dev/null 2>&1; }

# Холодный запуск.
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 20
shot launch
if alive; then echo "launch=alive" >> "$OUT/status.txt"; else echo "launch=dead" >> "$OUT/status.txt"; fi

# Несколько проходов monkey с разными зёрнами: каждый останавливается на
# первом падении, следующий начинает с нового запуска.
for seed in 11 22 33 44 55; do
  adb shell am force-stop "$PKG"
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 8
  adb shell monkey -p "$PKG" -s "$seed" --throttle 120 \
    --pct-syskeys 0 --pct-appswitch 2 --pct-anyevent 0 \
    -v -v "$EVENTS" > "$OUT/monkey-$seed.txt" 2>&1
  tail -n 3 "$OUT/monkey-$seed.txt" | tr -d '\r' | sed "s/^/seed $seed: /" >> "$OUT/status.txt"
  shot "seed-$seed"
done

sleep 3
kill "$LOGCAT_PID" 2>/dev/null
wait "$LOGCAT_PID" 2>/dev/null

# Падения приложения: FATAL EXCEPTION с трассировкой и ANR.
awk -v pkg="$PKG" '
  /FATAL EXCEPTION/ { grab = 1; n = 0; print "-----" }
  /ANR in / && index($0, pkg) { print "-----"; print; next }
  grab { print; n++; if (n > 80) grab = 0; next }
' "$OUT/logcat.txt" > "$OUT/crashes.raw.txt"
# Только падения нашего процесса.
if grep -q "Process: $PKG" "$OUT/crashes.raw.txt" || grep -q "ANR in" "$OUT/crashes.raw.txt"; then
  cp "$OUT/crashes.raw.txt" "$OUT/crashes.txt"
fi
grep -h "// CRASH\|// NOT RESPONDING" -A40 "$OUT"/monkey-*.txt >> "$OUT/crashes.txt" 2>/dev/null || true

# Обратная трассировка по карте R8, если она пришла вместе с APK.
MAP="$(ls "$(dirname "$APK")"/mapping*.txt 2>/dev/null | head -n 1)"
RETRACE="$(find "${ANDROID_HOME:-/usr/local/lib/android/sdk}/cmdline-tools" -path '*/bin/retrace' -type f 2>/dev/null | sort -V | tail -n 1)"
if [ -s "$OUT/crashes.txt" ] && [ -n "$MAP" ] && [ -n "$RETRACE" ]; then
  "$RETRACE" "$MAP" "$OUT/crashes.txt" > "$OUT/crashes.retraced.txt" 2>&1 \
    && cp "$OUT/crashes.retraced.txt" "$OUT/crashes.txt"
fi
echo "crash_lines=$(wc -l < "$OUT/crashes.txt")" >> "$OUT/status.txt"
exit 0
