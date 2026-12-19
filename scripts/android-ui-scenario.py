#!/usr/bin/env python3
"""Сценарный тест Signum для Android на эмуляторе (через adb + uiautomator).

Проходит по приложению как человек: обучение, все вкладки, каталог, поиск в
App Store, ввод и отмена Apple ID без отправки данных в Apple, настройки.
На каждом шаге пишет, какие
тексты видны на экране, снимает экран и проверяет, что процесс жив.

Результат: out/scenario.txt (читаемый журнал), out/scenario.json (шаги),
out/ui-*.png. Ошибки сценария и VERDICT проверяет android-smoke.yml.

Запуск: python3 scripts/android-ui-scenario.py <package> <out-dir>
"""
import hashlib
import json
import io
import os
import pathlib
import plistlib
import re
import subprocess
import sys
import time
import zipfile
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
    """Узлы экрана без системных окон «не отвечает» (их закрываем «Wait»)."""
    for _ in range(4):
        nodes = _dump()
        anr = [n for n in nodes if "isn't responding" in n["text"] or "не отвечает" in n["text"]]
        if not anr:
            return nodes
        waiter = next((n for n in nodes if n["text"] in ("Wait", "Подождать")), None)
        log(f"   (системное окно: {anr[0]['text']} — жмём «Wait»)")
        if waiter:
            tap(*center(waiter["bounds"]))
        else:
            adb("shell", "input", "keyevent", "4")
        time.sleep(2)
    return _dump()


def _dump():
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
                m = re.findall(r"-?\d+", n.get("bounds", ""))
                if len(m) != 4:
                    continue
                nodes.append({
                    "text": n.get("text", ""),
                    "desc": n.get("content-desc", ""),
                    "cls": n.get("class", ""),
                    "pkg": n.get("package", ""),
                    "id": n.get("resource-id", ""),
                    "enabled": n.get("enabled") == "true",
                    "focused": n.get("focused") == "true",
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


def screen_size():
    m = re.search(r"(\d+)x(\d+)", adb("shell", "wm", "size").split("Override")[-1])
    return (int(m.group(1)), int(m.group(2))) if m else (1080, 2400)


W, H = screen_size()


def swipe_up():
    x = W // 2
    adb("shell", "input", "swipe", str(x), str(int(H * 0.75)), str(x), str(int(H * 0.3)), "400")
    time.sleep(1.5)


def layout(tag):
    """Все элементы экрана с координатами — видно, есть ли карточки без текста."""
    nodes = dump()
    log(f"-- {tag}: элементов {len(nodes)}")
    for n in nodes:
        if n["pkg"] != PKG:
            continue
        b = n["bounds"]
        if (b[2] - b[0]) * (b[3] - b[1]) < 2000:
            continue
        label = (n["text"] or n["desc"])[:60]
        cls = n["cls"].rsplit(".", 1)[-1]
        log(f"   [{b[0]},{b[1]}-{b[2]},{b[3]}] {cls}{' click' if n['clickable'] else ''} {label}")


def diag_tail(tag, last=80):
    diag = adb("shell", f"cat /data/data/{PKG}/files/support-session.log", timeout=30)
    with open(f"{OUT}/support-{tag}.log", "w", encoding="utf-8") as f:
        f.write(diag)
    log(f"-- журнал Signum после «{tag}»:")
    for line in diag.splitlines()[-last:]:
        log(f"   ~ {line[:600]}")


def hide_keyboard():
    """«Назад» только при открытой клавиатуре: иначе он закрывает Signum."""
    if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
        adb("shell", "input", "keyevent", "4")
        time.sleep(1)


def restart():
    """Холодный запуск; ждём процесс и экран Signum, при неудаче — ещё раз."""
    for attempt in range(3):
        adb("shell", "am", "force-stop", PKG)
        adb("shell", "am", "start", "-W", "-n", f"{PKG}/pw.appbank.signum.MainActivity", timeout=90)
        end = time.time() + 40
        while time.time() < end:
            if alive() and any(n["pkg"] == PKG for n in _dump()):
                time.sleep(3)
                return True
            time.sleep(3)
        log(f"   (запуск {attempt + 1}: экран Signum не появился, повторяем)")
    return False


def share_fixture():
    """Use DocumentsUI and the installed APK's real server, without a Store account or iPhone."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("Payload/Fixture.app/Info.plist", plistlib.dumps({
            "CFBundleIdentifier": "org.example.signum.fixture", "CFBundleName": "Signum Fixture",
            "CFBundleExecutable": "Fixture", "CFBundleShortVersionString": "1.5", "MinimumOSVersion": "16.1",
        }))
        z.writestr("Payload/Fixture.app/Fixture", os.urandom(170000))
    data = buf.getvalue()
    name = "Fixture.ipa"
    fixture = pathlib.Path(os.environ["RUNNER_TEMP"]) / name
    fixture.write_bytes(data)
    remote = f"/storage/emulated/0/Download/{name}"
    subprocess.run(["adb", "push", str(fixture), remote], check=True, timeout=30)
    adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{remote}")
    adb("shell", "content", "call", "--uri", "content://media", "--method", "scan_file", "--arg", remote)
    if not tap_label("Файл", exact=True):
        raise RuntimeError("Нет вкладки Файл")
    nodes = wait_until(lambda ns: find(ns, "Выбрать файл"), 15)
    if not tap_label("Выбрать файл", nodes=nodes):
        raise RuntimeError("Нет выбора IPA")
    def document(ns):
        # Match the title only, not the adjacent Preview button or text in Signum.
        return next((n for n in ns if n["pkg"].endswith(".documentsui") and n["enabled"]
                     and n["text"] in (name, fixture.stem) and n["bounds"][3] > n["bounds"][1]), None)

    nodes = wait_until(document, 12, every=1)
    if not document(nodes):
        for label in ("Show roots", "Показать корневые каталоги", "Open navigation drawer", "Открыть панель навигации"):
            if tap_label(label, nodes=nodes):
                break
        roots = dump()
        for label in ("Downloads", "Загрузки", "Скачанные файлы"):
            if tap_label(label, nodes=roots):
                break
        nodes = wait_until(document, 15, every=1)
    if not document(nodes):
        step("08b-picker-missing")
        raise RuntimeError("DocumentsUI не показал тестовый IPA")
    for attempt in range(2):
        row = document(nodes)
        if not row:
            break
        x, y = center(row["bounds"])
        log(f"DocumentsUI: {row['id']} {row['bounds']}, выбор {name}, попытка {attempt + 1}")
        if attempt == 0:
            tap(x, y)
        else:
            # API 30's adb tap has TOOL_TYPE_UNKNOWN. Some DocumentsUI versions
            # accept only finger/stylus taps; focus the actual row and use Enter.
            for _ in range(24):
                row = document(nodes)
                if not row:
                    break
                x, y = center(row["bounds"])
                focused = next((n for n in nodes if n["focused"] and n["pkg"] == row["pkg"]), None)
                if focused:
                    l, t, r, b = focused["bounds"]
                    log(f"DocumentsUI focus: {focused['id']} {(l, t, r, b)}")
                    if l <= x < r and t <= y < b and b-t <= H//4:
                        adb("shell", "input", "keyevent", "KEYCODE_ENTER")
                        break
                adb("shell", "input", "keyevent", "KEYCODE_TAB")
                nodes = dump()
        nodes = dump()
        if any(n["pkg"] == PKG for n in nodes):
            break
        for label in ("OPEN", "Open", "Открыть", "ОТКРЫТЬ"):
            button = find(nodes, label, exact=True)
            if button and button["pkg"].endswith(".documentsui") and button["enabled"]:
                tap(*center(button["bounds"]))
                nodes = dump()
                break
    wait_until(lambda ns: find(ns, "org.example.signum.fixture") and find(ns, "Установить на iPhone"), 20, every=1)
    nodes = step("08b-ipa-import")
    size = f"{len(data) // 1024} КБ"
    if not find(nodes, size):
        raise RuntimeError(f"В карточке импортированного IPA нет размера {size}")
    if not find(nodes, "org.example.signum.fixture") or not tap_label("Установить на iPhone", nodes=nodes):
        raise RuntimeError("Не удалось импортировать IPA")
    wifi = "Передача IPA по Wi-Fi"
    nodes = wait_until(lambda ns: find(ns, wifi), 12, every=1)
    step("08c-method")
    if not tap_label(wifi, nodes=nodes):
        raise RuntimeError("Окно выбора способа передачи не открылось")
    def endpoint(ns):
        return next((m for t in texts(ns) if (m := re.search(r'http://(10\.0\.2\.\d+):(\d{1,5})/([a-f0-9-]{36})', t))), None)
    nodes = wait_until(endpoint, 24, every=1)
    nodes = step("08d-ipa-wifi")
    match = endpoint(nodes)
    if not match:
        raise RuntimeError("Нет адреса передачи IPA")
    if not find(nodes, size):
        raise RuntimeError(f"Размер на экране передачи не совпадает с импортированным IPA: {size}")
    host, port, session = match.groups()
    # Read the device's own LAN socket. The emulator's console redirection uses
    # Ethernet even if Signum bound the Wi-Fi interface, so run the client in Android.
    def get(path, offset=None):
        headers = f"Range: bytes={offset}-\r\n" if offset is not None else ""
        req = f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n{headers}\r\n"
        # Android 11 toybox nc stops on POLLHUP even when response bytes remain.
        # Keep the request side open until the server closes, like Safari does.
        with subprocess.Popen(["timeout", "20s", "adb", "shell", "-T", "toybox", "nc", host, port],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as client:
            client.stdin.write(req.encode())
            client.stdin.flush()
            response = client.stdout.read()
            assert client.wait() == 0, 'HTTP client failed'
        head, sep, body = response.partition(b"\r\n\r\n")
        assert sep and head.startswith(b"HTTP/1.1 200 " if offset is None else b"HTTP/1.1 206 "), head[:150]
        length = int(re.search(rb"(?im)^Content-Length: (\d+)", head).group(1))
        resource = 'page' if session in path.split('/')[-1] else path.split('/')[-1] or 'help'
        log(f"HTTP {head.split()[1].decode()} {resource}: {len(body)}/{length} bytes")
        if resource == 'app.ipa':
            expected = data[offset or 0:]
            log(f"Fixture: expected {len(expected)} bytes, SHA-256 {hashlib.sha256(expected).hexdigest()}, received {hashlib.sha256(body).hexdigest()}")
            if offset is not None:
                assert f"Content-Range: bytes {offset}-{len(data)-1}/{len(data)}".encode() in head
        assert len(body) == length, 'HTTP body truncated'
        return body
    try:
        help_page = get("/").decode()
        assert "Откройте ссылку целиком" in help_page and session not in help_page
        page = get(f"/{session}").decode()
        assert '/app.ipa' in page and 'itms-services:' not in page and 'Перейти к установке' in page
        assets = plistlib.loads(get(f"/{session}/manifest.plist"))["items"][0]["assets"]
        assert assets[0]["url"] == f"http://{host}:{port}/{session}/app.ipa"
        assert get(f"/{session}/app.ipa") == data
        assert get(f"/{session}/app.ipa", 65536) == data[65536:]
        events = adb("shell", f"cat /data/data/{PKG}/files/support-session.log")
        for event in ("WIFI_READY", "WIFI_WRONG_LINK", "WIFI_PAGE", "WIFI_MANIFEST", "WIFI_IPA_GET", "WIFI_IPA_RANGE", "WIFI_IPA_SENT"):
            assert event in events, f"Missing diagnostic event {event}"
        assert all(value not in events for value in (host, session, name, "smoke@example.invalid", "FixtureOnly"))
        log("Wi-Fi diagnostics include transfer stages and exclude fixture identifiers: OK")
        log("IPA import, manifest, full and resumed delivery: OK")
        if not find(nodes, "Перейти к установке"):
            swipe_up()
            nodes = dump()
        assert tap_label("Перейти к установке", nodes=nodes), 'No QR handoff action'
        nodes = wait_until(lambda ns: find(ns, "Установка готового IPA"), 12, every=1)
        assert find(nodes, "Установка готового IPA") and find(nodes, "Установка по USB")
        assert not find(nodes, wifi) and not find(nodes, "Установка по Wi-Fi", exact=True)
        step("08e-ipa-install-handoff")
        adb("shell", "input", "keyevent", "4")
        nodes = wait_until(endpoint, 12, every=1)
        assert endpoint(nodes) and endpoint(nodes).groups() == match.groups(), 'QR link changed after cancellation'
        assert get(f"/{session}/app.ipa", 65536) == data[65536:]
        log("QR to device chooser, cancellation and reuse of the same IPA: OK")
    finally:
        adb("shell", "input", "keyevent", "4")
        adb("shell", "rm", "-f", remote)


# ── Сценарий ────────────────────────────────────────────────────────────────

log(f"Android {adb('shell', 'getprop', 'ro.build.version.release').strip()} "
    f"(API {adb('shell', 'getprop', 'ro.build.version.sdk').strip()}), экран {W}x{H}, пакет {PKG}")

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
layout("каталог, верх")
swipe_up()
step("03b-catalog-scrolled")
layout("каталог после прокрутки")
diag_tail("каталог", 30)

# 3. Поиск в App Store из каталога (с верха экрана: поле поиска в шапке).
restart()
tap_label("Каталог", exact=True)
time.sleep(2)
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
    hide_keyboard()
    time.sleep(6)
    found = False
    for _ in range(6):
        nodes = dump()
        if any("Telegram" in t for t in texts(nodes)):
            found = True
            break
        swipe_up()
    step("04-search-telegram", "нашлось Telegram" if found else "Telegram НЕ найден")
    diag_tail("поиск", 30)
else:
    step("04-search-telegram", "поле поиска не найдено")

# 4. Открыть карточку первого приложения витрины.
restart()
tap_label("Каталог", exact=True)
nodes = wait_until(lambda ns: len(texts(ns)) > 25, 30)
# Карточка — по её признакам: строка версии «v… · iOS» или бейдж.
marker = next((n for n in nodes if re.match(r"v\d", n["text"]) or n["text"].upper() in ("ИЗ ПОКУПОК", "НОВОЕ")), None)
if marker:
    tap(*center(marker["bounds"]))
    time.sleep(5)
    step("05-app-card", "открыта карточка приложения")
else:
    step("05-app-card", "карточка не найдена")
restart()

# 5. Переходим именно по элементам навигации и проверяем содержимое каждой вкладки.
for tab, marker in (("Аккаунт", "Войти в Apple ID"), ("Очередь", "Очередь пуста"), ("iPhone", "iPhone не найден"),
                    ("Файл", "Выбрать файл"), ("Настройки", "Оформление")):
    nodes = wait_until(lambda ns: find(ns, tab, exact=True), 12, every=1)
    if not tap_label(tab, exact=True, nodes=nodes):
        raise RuntimeError(f"Не найдена вкладка {tab}")
    nodes = wait_until(lambda ns: find(ns, marker), 15, every=1)
    step(f"06-tab-{tab}")
    if not find(nodes, marker):
        raise RuntimeError(f"Вкладка {tab}: нет {marker}")

# Signum по умолчанию использует тёмную тему независимо от системной.
if tap_label("Светлая", exact=True):
    time.sleep(2)
    step("06-light-settings")
    if tap_label("Каталог", exact=True):
        time.sleep(3)
        step("06-light-catalog")
else:
    raise RuntimeError("Переключатель светлой темы не найден")

# 6. Проверяем форму и сброс полей. Сам протокол с 2FA проверяет NativeEngineFlowTest.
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
    type_text("smoke@example.invalid")
    hide_keyboard()
    fields = edits(dump())
    tap(*center(fields[1]["bounds"]))
    time.sleep(0.5)
    type_text("FixtureOnly")
    hide_keyboard()
    form = step("07-login-form")
    if not find(form, "Отмена", exact=True):
        swipe_up()
    if not tap_label("Отмена", exact=True):
        raise RuntimeError("Кнопка отмены входа не найдена")
    wait_until(lambda ns: not find(ns, "Отмена", exact=True) and len(edits(ns)) >= 2, 10, every=1)
    cleared = step("08-login-cancelled")
    if find(cleared, "Отмена", exact=True) or len(edits(cleared)) < 2 or find(cleared, "smoke@example.invalid"):
        raise RuntimeError("Форма входа не сбросилась после отмены")
else:
    step("07-login-missing", f"полей ввода найдено: {len(fields)}")
    raise RuntimeError("Нет формы входа Apple ID")

# Журнал Signum (DiagLog): что приложение делало при каталоге, поиске и входе.
# Нужен root (эмулятор userdebug); при выходе из приложения файл отправляется
# и удаляется, поэтому читаем до перезапуска.
diag_tail("вход", 60)

share_fixture()

# 7. Повторный запуск после всего — приложение открывается.
restart()
step("09-relaunch")

dead = [s["step"] for s in STEPS if not s["alive"]]
log("VERDICT dead_steps=" + (",".join(dead) if dead else "none"))
with open(f"{OUT}/scenario.json", "w", encoding="utf-8") as f:
    json.dump(STEPS, f, ensure_ascii=False, indent=1)
