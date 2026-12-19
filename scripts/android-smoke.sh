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
# Окна «приложение не отвечает» системы эмулятора (лаунчер тормозит на
# программной отрисовке) закрывают собой экран — не показываем их.
adb shell settings put global hide_error_dialogs 1 || true
adb logcat -c || true
start_logcat() {
  adb logcat -v threadtime >> "$OUT/logcat.txt" 2>&1 &
  LOGCAT_PID=$!
}
start_logcat

if adb install -r -g "$APK" > "$OUT/install.txt" 2>&1; then
  echo "install=ok" >> "$OUT/status.txt"
else
  echo "install=failed" >> "$OUT/status.txt"
  cat "$OUT/install.txt"
  kill "$LOGCAT_PID" 2>/dev/null
  exit 0
fi

PKG=com.appbank.signum
echo "package=$PKG" >> "$OUT/status.txt"

# Используем установленный бинарник, а если политика SELinux не даёт shell читать
# /data/app, проверяем тот же файл из APK в каталоге shell на эмуляторе.
base_apk="$(adb shell pm path "$PKG" | tr -d '\r' | sed -n 's/^package:\(.*\/base\.apk\)$/\1/p')"
engine="${base_apk%/base.apk}/lib/x86_64/libipatool.so"
echo "engine=$engine" >> "$OUT/status.txt"
if [[ -n "$base_apk" ]] && timeout 30s adb shell "HOME=/data/local/tmp '$engine' help" > "$OUT/ipatool-help.txt" 2>&1 \
    && grep -Fq 'ipatool-cpp' "$OUT/ipatool-help.txt" && grep -Fq 'list-purchases' "$OUT/ipatool-help.txt"; then
  echo 'ipatool=ok' >> "$OUT/status.txt"
elif grep -qi 'permission denied' "$OUT/ipatool-help.txt" && adb shell su 0 test -x "$engine" \
    && unzip -p "$APK" lib/x86_64/libipatool.so > "$RUNNER_TEMP/ipatool-smoke" \
    && adb push "$RUNNER_TEMP/ipatool-smoke" /data/local/tmp/ipatool-smoke \
    && timeout 30s adb shell 'chmod 700 /data/local/tmp/ipatool-smoke && HOME=/data/local/tmp /data/local/tmp/ipatool-smoke help' >> "$OUT/ipatool-help.txt" 2>&1 \
    && grep -Fq 'ipatool-cpp' "$OUT/ipatool-help.txt" && grep -Fq 'list-purchases' "$OUT/ipatool-help.txt"; then
  echo 'ipatool=ok' >> "$OUT/status.txt"
  echo 'ipatool_executed_from=apk-copy' >> "$OUT/status.txt"
else
  echo 'ipatool=failed' >> "$OUT/status.txt"
fi

shot() { adb exec-out screencap -p > "$OUT/screen-$1.png" 2>/dev/null || true; }
alive() { adb shell pidof "$PKG" >/dev/null 2>&1; }

# Холодный запуск.
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 20
shot launch
if alive; then echo "launch=alive" >> "$OUT/status.txt"; else echo "launch=dead" >> "$OUT/status.txt"; fi

# Служба очереди установок: её запуск на Android 14+ — то место, где 1.2.5
# падал (тип connectedDevice без сопутствующего разрешения). Служба не
# экспортирована, поэтому запускаем из-под root (эмулятор userdebug).
# adb root перезапускает adbd — запись logcat в фоне обрывается, начинаем заново.
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
kill "$LOGCAT_PID" 2>/dev/null; start_logcat
if adb shell am start-foreground-service -n "$PKG/pw.appbank.signum.data.jobs.QueueService" > "$OUT/fgs.txt" 2>&1 \
    && ! grep -Eq 'Error:|Exception|Permission Denial' "$OUT/fgs.txt"; then
  sleep 12
  # Система перезапускает упавший процесс, поэтому «жив» — не доказательство:
  # смотрим, не было ли падения при создании службы.
  if grep -q "Unable to create service pw.appbank.signum" "$OUT/logcat.txt"; then
    echo "queue_service=app_dead" >> "$OUT/status.txt"
  elif alive; then
    echo "queue_service=alive" >> "$OUT/status.txt"
  else
    echo "queue_service=app_dead" >> "$OUT/status.txt"
  fi
else
  echo "queue_service=start_failed $(tr -d '\r' < "$OUT/fgs.txt" | head -c 200)" >> "$OUT/status.txt"
fi
# root оставляем до конца: сценарий читает журнал Signum из данных приложения.

# Сеть внутри эмулятора: без неё пустой каталог и молчащий вход ничего не значат.
{
  echo "dns1=$(adb shell getprop net.dns1 | tr -d '\r')"
  adb shell ping -c 2 -W 3 8.8.8.8 2>&1 | tail -n 2
  for h in api.appbank.pw itunes.apple.com; do
    echo "$h: $(adb shell "ping -c 1 -W 3 $h 2>&1 | head -n 1" | tr -d '\r')"
  done
} | sed 's/^/net: /' >> "$OUT/status.txt"

# Обучение, вкладки, каталог, поиск, форма Apple ID и отмена, повторный запуск.
if python3 "${GITHUB_WORKSPACE:-.}/scripts/android-ui-scenario.py" "$PKG" "$OUT" > "$OUT/scenario-console.txt" 2>&1; then
  sed -n 's/^\[[0-9:]*\] VERDICT /scenario /p' "$OUT/scenario.txt" >> "$OUT/status.txt"
else
  echo "scenario script failed" >> "$OUT/status.txt"
  tail -n 16 "$OUT/scenario-console.txt"
  kill "$LOGCAT_PID" 2>/dev/null
  exit 1
fi

# Физические клавиши отдельно от сенсорной нагрузки. В API 30 серии пакетных
# событий виртуального трекбола (source=0x10004) забивают очередь InputDispatcher.
adb shell input keyevent KEYCODE_TAB KEYCODE_DPAD_RIGHT KEYCODE_DPAD_LEFT KEYCODE_DPAD_DOWN KEYCODE_DPAD_UP
shot keyboard-focus
# Каждый проход останавливается на первом падении, следующий начинает с нового запуска.
run_seed() {
  local seed="$1" log="$2"
  adb shell am force-stop "$PKG"
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 8
  adb shell monkey -p "$PKG" -s "$seed" --throttle 120 \
    --pct-syskeys 0 --pct-appswitch 0 --pct-anyevent 0 --pct-trackball 0 --pct-nav 0 --pct-majornav 0 \
    -v -v "$EVENTS" > "$log" 2>&1 && grep -Eq "Events injected: $EVENTS[[:space:]]*$" "$log"
}
for seed in 11 22 33 44 55; do
  log="$OUT/monkey-$seed.txt"
  # A crash in Pixel Launcher stops monkey before it finishes. Save the original
  # failure and require a complete run of the same seed. Never retry a Signum ANR.
  if run_seed "$seed" "$log" || {
      grep -Eq '^// (CRASH|NOT RESPONDING): (com.google.android.apps.nexuslauncher|com.android.systemui) ' "$log" &&
      ! grep -Fq "$PKG (pid " "$log" &&
      mv "$log" "$OUT/monkey-$seed-system.txt" &&
      echo "system_interruption_seed=$seed" >> "$OUT/status.txt" &&
      run_seed "$seed" "$log"
    }; then
    echo "monkey_$seed=ok" >> "$OUT/status.txt"
  else
    echo "monkey_$seed=failed" >> "$OUT/status.txt"
  fi
  tail -n 3 "$OUT/monkey-$seed.txt" | tr -d '\r' | sed "s/^/seed $seed: /" >> "$OUT/status.txt"
  shot "seed-$seed"
done

sleep 3
kill "$LOGCAT_PID" 2>/dev/null
wait "$LOGCAT_PID" 2>/dev/null

# Падения только нашего процесса: блок FATAL EXCEPTION, где строка Process —
# наш пакет, и ANR нашего пакета. Падения лаунчера и сервисов Google на
# эмуляторе (их роняют случайные нажатия) сюда не попадают.
test -s "$OUT/logcat.txt" || { echo 'logcat=missing' >> "$OUT/status.txt"; exit 1; }
awk -v pkg="$PKG" '
  function flush() { if (blk != "" && mine) printf "%s", blk; blk = ""; mine = 0 }
  /AndroidRuntime: FATAL EXCEPTION/ { flush(); grab = 1; n = 0; blk = "-----\n" $0 "\n"; next }
  grab && /AndroidRuntime:/ { blk = blk $0 "\n"; if (index($0, "Process: " pkg)) mine = 1; if (++n > 80) { grab = 0; flush() } ; next }
  grab { grab = 0; flush() }
  END { flush() }
' "$OUT/logcat.txt" > "$OUT/crashes.txt" || exit 1
for f in "$OUT"/monkey-*.txt; do
  awk -v pkg="$PKG" 'index($0, "// CRASH: " pkg) { on = 1 } on { print; if (++n > 40) { on = 0; n = 0 } }' "$f" >> "$OUT/crashes.txt"
done
# Фиксируем ANR Signum, не приписывая ему зависания оболочки Android.
grep -hF -e "ANR in $PKG" -e "// NOT RESPONDING: $PKG" "$OUT/logcat.txt" "$OUT"/monkey-*.txt 2>/dev/null | sort -u > "$OUT/anr.txt"
echo "anr_lines=$(wc -l < "$OUT/anr.txt")" >> "$OUT/status.txt"

# Обратная трассировка по карте R8, если она пришла вместе с APK.
MAP="$(ls "$(dirname "$APK")"/mapping*.txt 2>/dev/null | head -n 1)"
RETRACE="$(find "${ANDROID_HOME:-/usr/local/lib/android/sdk}/cmdline-tools" -path '*/bin/retrace' -type f 2>/dev/null | sort -V | tail -n 1)"
if [ -s "$OUT/crashes.txt" ] && [ -n "$MAP" ] && [ -n "$RETRACE" ]; then
  "$RETRACE" "$MAP" "$OUT/crashes.txt" > "$OUT/crashes.retraced.txt" 2>&1 \
    && test -s "$OUT/crashes.retraced.txt" && cp "$OUT/crashes.retraced.txt" "$OUT/crashes.txt"
fi
echo "crash_lines=$(wc -l < "$OUT/crashes.txt")" >> "$OUT/status.txt"
exit 0
