#!/usr/bin/env python3
"""Сценарный тест Signum для Android на эмуляторе (через adb + uiautomator).

Проходит по приложению как человек: обучение, все вкладки, каталог, поиск в
App Store, вход в Apple ID с несуществующим аккаунтом (ждём внятный отказ
Apple, а не зависание и не падение), настройки. На каждом шаге пишет, какие
тексты видны на экране, снимает экран и проверяет, что процесс жив.

Результат: out/scenario.txt (читаемый журнал), out/scenario.json (шаги),
out/ui-*.png. Код выхода 0 всегда — вердикт выносит android-smoke.yml по
строкам VERDICT в журнале.

Запуск: python3 scripts/android-ui-scenario.py <package> <out-dir>
"""
import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PKG = sys.argv[1] if len(sys.argv) > 1 else "com.appbank.signum"
OUT = sys.argv[2] if len(sys.argv) > 2 else "out"

LOG = open(f"{OUT}/scenario.txt", "w", encoding="utf-8")
STEPS = []


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    LOG.write(line + "\n")
    LOG.flush()


def adb(*args, timeout=60):
    try:
        r = subprocess.run(["adb", *args], capture_output=True, text=True, timeout=timeout)
        return r.stdout
    except subprocess.TimeoutExpired:
        return ""


def alive():
    return bool(adb("shell", "pidof", PKG).strip())


def dump():
    """Узлы экрана: [{text, desc, cls, bounds(x1,y1,x2,y2), clickable}]."""
    for _ in range(4):
        adb("shell", "rm", "-f", "/sdcard/ui.xml")
        adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", timeout=40)
        raw = adb("shell", "cat", "/sdcard/ui.xml")
        if "<hierarchy" in raw:
            try:
                root = ET.fromstring(raw[raw.index("<hierarchy"):])
            except ET.ParseError:
                time.sleep(1)
                continue
            nodes = []
            for n in root.iter("node"):
                m = re.findall(r"\d+", n.get("bounds", ""))
                if len(m) != 4:
                    continue
                nodes.append({
                    "text": n.get("text", ""),
                    "desc": n.get("content-desc", ""),
                    "cls": n.get("class", ""),
                    "pkg": n.get("package", ""),
                    "bounds": tuple(int(v) for v in m),
                    "clickable": n.get("clickable") == "true",
                })
            return nodes
        time.sleep(1.5)
    return []


def texts(nodes):
    seen, out = set(), []
    for n in nodes:
        for t in (n["text"], n["desc"]):
            t = t.strip()
            if t and t not in seen:
                seen.add(t)
                out.append(t)
    return out


def center(b):
    return (b[0] + b[2]) // 2, (b[1] + b[3]) // 2


def tap(x, y):
    adb("shell", "input", "tap", str(x), str(y))


def find(nodes, label, exact=False):
    for n in nodes:
        for t in (n["text"], n["desc"]):
            if (t == label) if exact else (label in t):
                return n
    return None


def tap_label(label, exact=False, nodes=None):
    nodes = nodes if nodes is not None else dump()
    n = find(nodes, label, exact)
    if not n:
        return False
    tap(*center(n["bounds"]))
    return True


def edits(nodes):
    return [n for n in nodes if n["cls"].endswith("EditText")]


def type_text(s):
    adb("shell", "input", "text", s.replace(" ", "%s"))


def shot(name):
    with open(f"{OUT}/ui-{name}.png", "wb") as f:
        try:
            f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=30).stdout)
        except subprocess.TimeoutExpired:
            pass


def step(name, note=""):
    time.sleep(1)
    nodes = dump()
    ok = alive()
    shown = texts(nodes)
    foreign = sorted({n["pkg"] for n in nodes if n["pkg"] and n["pkg"] != PKG})
    shot(name)
    STEPS.append({"step": name, "alive": ok, "texts": shown, "note": note, "foreign": foreign})
    log(f"== {name} {'' if ok else '!!! ПРОЦЕСС МЁРТВ'} {note}")
    if foreign:
        log(f"   поверх: {', '.join(foreign)}")
    for t in shown[:60]:
        log(f"   | {t[:160]}")
    return nodes


def wait_until(pred, timeout, every=3):
    end = time.time() + timeout
    nodes = dump()
    while time.time() < end:
        if pred(nodes) or not alive():
            return nodes
        time.sleep(every)
        nodes = dump()
    return nodes


def restart():
    adb("shell", "am", "force-stop", PKG)
    adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
    time.sleep(8)


# ── Сценарий ────────────────────────────────────────────────────────────────

log(f"Android {adb('shell', 'getprop', 'ro.build.version.release').strip()} "
    f"(API {adb('shell', 'getprop', 'ro.build.version.sdk').strip()}), пакет {PKG}")

# 1. Первый запуск с чистыми данными: обучение.
adb("shell", "pm", "clear", PKG)
adb("shell", "pm", "grant", PKG, "android.permission.POST_NOTIFICATIONS")
restart()
step("01-first-launch")
for i in range(10):
    nodes = dump()
    if tap_label("Пропустить", exact=True, nodes=nodes) or tap_label("Начать", exact=True, nodes=nodes) \
            or tap_label("Далее", exact=True, nodes=nodes):
        time.sleep(1.5)
        continue
    break
# Системные окна (разрешения) — разрешаем.
for label in ("Allow", "Разрешить", "ALLOW"):
    tap_label(label, exact=True)
step("02-after-onboarding")

# 2. Каталог: ждём, пока загрузится витрина.
tap_label("Каталог", exact=True)
nodes = wait_until(lambda ns: len(texts(ns)) > 25, 40)
step("03-catalog", f"текстов на экране: {len(texts(nodes))}")

# 3. Поиск в App Store из каталога.
nodes = dump()
fields = edits(nodes)
if fields:
    tap(*center(fields[0]["bounds"]))
    time.sleep(1)
    type_text("telegram")
    adb("shell", "input", "keyevent", "66")
    time.sleep(2)
    # Вкладка поиска по App Store, если есть отдельный переключатель.
    for label in ("App Store", "Поиск"):
        tap_label(label, exact=True)
    nodes = wait_until(lambda ns: any("Telegram" in t for t in texts(ns)), 45)
    found = any("Telegram" in t for t in texts(nodes))
    step("04-search-telegram", "нашлось Telegram" if found else "Telegram НЕ найден")
else:
    step("04-search-telegram", "поле поиска не найдено")
adb("shell", "input", "keyevent", "4")
time.sleep(1)

# 4. Открыть карточку первого приложения витрины.
restart()
tap_label("Каталог", exact=True)
nodes = wait_until(lambda ns: len(texts(ns)) > 25, 30)
cards = [n for n in nodes if n["clickable"] and n["bounds"][1] > 400 and n["pkg"] == PKG]
if cards:
    tap(*center(cards[len(cards) // 2]["bounds"]))
    time.sleep(4)
    step("05-app-card")
    adb("shell", "input", "keyevent", "4")
    time.sleep(1)

# 5. Остальные вкладки.
for tab in ("Аккаунт", "Установки", "Очередь", "iPhone", "Устройства", "Файл", "Настройки"):
    if tap_label(tab, exact=True):
        time.sleep(3)
        step(f"06-tab-{tab}")

# 6. Вход в Apple ID с несуществующим аккаунтом: ждём ответ Apple.
tap_label("Аккаунт", exact=True)
time.sleep(2)
nodes = dump()
if not edits(nodes):
    tap_label("Войти в Apple ID")
    time.sleep(2)
    nodes = dump()
fields = edits(nodes)
if len(fields) >= 2:
    tap(*center(fields[0]["bounds"]))
    time.sleep(0.5)
    type_text("signum.smoke.nonexistent.user@icloud.com")
    tap(*center(fields[1]["bounds"]))
    time.sleep(0.5)
    type_text("WrongPassword123")
    adb("shell", "input", "keyevent", "111")  # Esc — убрать клавиатуру
    time.sleep(1)
    started = time.time()
    tap_label("Войти", exact=True)
    time.sleep(3)
    step("07-login-sent")
    # Ждём, пока кнопка перестанет крутиться: на экране появится сообщение.
    hints = ("невер", "Невер", "не удалось", "Не удалось", "пароль", "Apple ID", "ошиб", "Ошиб",
             "заблок", "код", "Код", "сеть", "Сеть", "время", "anisette")
    def answered(ns):
        ts = texts(ns)
        return any(any(h in t for h in hints) and len(t) > 25 for t in ts)
    nodes = wait_until(answered, 120, every=4)
    took = int(time.time() - started)
    step("08-login-result", f"через {took} с")
else:
    step("07-login-sent", f"полей ввода найдено: {len(fields)}")

# Журнал Signum (DiagLog): что приложение делало при каталоге, поиске и входе.
# Нужен root (эмулятор userdebug); при выходе из приложения файл отправляется
# и удаляется, поэтому читаем до перезапуска.
diag = adb("shell", f"cat /data/data/{PKG}/files/support-session.log", timeout=30)
with open(f"{OUT}/support-session.log", "w", encoding="utf-8") as f:
    f.write(diag)
log("== журнал Signum (support-session.log), последние строки:")
for line in diag.splitlines()[-150:]:
    log(f"   ~ {line[:300]}")

# 7. Повторный запуск после всего — приложение открывается.
restart()
step("09-relaunch")

dead = [s["step"] for s in STEPS if not s["alive"]]
log("VERDICT dead_steps=" + (",".join(dead) if dead else "none"))
with open(f"{OUT}/scenario.json", "w", encoding="utf-8") as f:
    json.dump(STEPS, f, ensure_ascii=False, indent=1)
