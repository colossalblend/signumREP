"""Offline Signum support log reader. Python 3.10+, standard library only."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
import sys


HEADER = re.compile(
    r"^\[\d{4}-\d\d-\d\dT[0-9:.+Z-]+\] (windows|macos|linux|android|ios) "
    r"([0-9.]{1,24}) \((\d{1,9})\) [\w-]+[ \t\r]*$", re.M | re.I
)
SESSION = re.compile(r"^\d+ \[session\] start version=([0-9.]{1,24}) build=(\d{1,9}) os=(windows|macos|linux|android|ios)\b", re.M)
LINE = re.compile(r"^(?:(\d{1,12}) )?\[(\w+)\] (.*)$")
TASK = re.compile(r"job=(j[0-9a-f]{16}) event=(start|phase|begin|ok|error|done|failed|cancelled) (.*)")
IOS = re.compile(r"(?:0x[0-9a-f]{8}|(?:MIInstaller|IXUserPresentable|IX|NSCocoa|NSPOSIX|MobileInstallation)ErrorDomainCode=-?\d{1,10})", re.I)
TERMINAL = {"done", "failed", "cancelled"}
LIMIT = 16 * 1024 * 1024


def sessions(text):
    text = text.lstrip("\ufeff \t\r\n")
    meta = ("unknown", "?", "?")
    if text.startswith("{"):
        doc = json.loads(text)
        text = doc.get("log")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("missing log")
        platform, version, build = (str(doc.get(k, "")) for k in ("platform", "version", "build"))
        if (platform in {"windows", "macos", "linux", "android", "ios"}
                and re.fullmatch(r"[0-9.]{1,24}", version) and re.fullmatch(r"\d{1,9}", build)):
            meta = (platform, version, build)
    headers = list(HEADER.finditer(text))
    if headers:
        for i, header in enumerate(headers):
            end = headers[i + 1].start() if i + 1 < len(headers) else len(text)
            yield header.groups(), text[header.end():end]
    else:
        start = SESSION.search(text)
        if start:
            version, build, platform = start.groups()
            yield (platform, version, build), text
        elif any(LINE.match(line) for line in text.splitlines()):
            yield meta, text
        else:
            raise ValueError("unknown format")


def numeric(value):
    return value if re.fullmatch(r"[1-9][0-9]{0,19}", value) else None


def task_event(active, tasks, at, match):
    key, event, fields = match.groups()
    attrs = dict(re.findall(r"(?:^| )([a-z]+)=([^ ]+)", fields))
    if event == "start" or key not in active:
        task = {"kind": "unknown", "status": "unknown", "events": []}
        active[key] = task
        tasks.append(task)
    task = active[key]
    if event == "start":
        kind = attrs.get("kind")
        if kind in {"catalog", "export", "local", "sign", "folder", "manifest"}:
            task["kind"] = kind
        for field in ("store", "version"):
            value = numeric(attrs.get(field, ""))
            if value:
                task[field] = value
    entry = {"event": event, "at": at}
    step = attrs.get("step", "")
    if re.fullmatch(r"[a-z_]{1,40}", step):
        entry["step"] = step
    code = attrs.get("code", "")
    if re.fullmatch(r"[A-Z][A-Z_0-9]{1,60}", code):
        entry["code"] = code
    ios = [n for n in attrs.get("ios", "").split(",") if IOS.fullmatch(n)]
    if ios:
        entry["ios"] = ios[:3]
    task["events"].append(entry)
    if event in TERMINAL:
        task["status"] = "shared" if event == "done" and step == "shared" else event
    elif step == "parked" and task["status"] == "unknown":
        task["status"] = "parked"


def observations(tag, body, counts):
    # Count the process record only: [app] proc ... excerpt= repeats its output.
    lower = body.lower()
    if tag == "proc":
        for needle, key in (("no device found", "device_missing"), ("must purchase", "not_purchased"),
                            ("afc write error", "afc_write"), ("pairing dialog response pending", "trust_pending"),
                            ("app not found", "store_missing"), ("apiinternalerror", "ios_api_internal")):
            if needle in lower:
                counts[key] += 1
    elif tag == "app" and lower.startswith("timeout program="):
        seconds = re.search(r"\bsecs=(\d{1,5})\b", body)
        name = "ipatool" if lower.startswith("timeout program=ipatool") else "helper"
        counts[f"{name}_timeout_{seconds[1]}s" if seconds else f"{name}_timeout"] += 1
    elif tag == "http":
        if " fail " in lower:
            counts["dns" if "dns error" in lower else "http_failure"] += 1
        elif status := re.search(r" -> ([45]\d\d)\b", body):
            counts[f"http_{status[1]}"] += 1
    elif tag == "install" and lower.startswith("no output for 30s"):
        counts["installer_silent_30s"] += 1
    elif tag == "auto":
        if failure := re.match(r"install failed phase=(auth|download|verify|device|install)\b", body):
            counts[f"android_failed_{failure[1]}"] += 1
        elif body.strip() == "DEVICE_TRUST":
            counts["android_device_trust"] += 1


def analyze(meta, text):
    platform, version, build = meta
    counts = Counter()
    tasks, active, legacy = [], {}, []
    current = None
    for line in text.splitlines():
        row = LINE.match(line)
        if not row:
            continue
        stamp, tag, body = row.groups()
        at = int(stamp) if stamp else None
        observations(tag, body, counts)
        if tag == "task" and (match := TASK.fullmatch(body)):
            task_event(active, tasks, at, match)
        # Old logs have no job key. Keep these windows separate from actual
        # task outcomes. A list-versions failure need not concern this download.
        if tag == "app" and body.startswith("spawn program=") and re.search(r"args=\[.*?\bdownload\s+-", body):
            current = {"at": at, "download": "unknown", "preflight_seen": False}
            for field, flag in (("store", r"-i|--app-id"), ("version", "--external-version-id")):
                if found := re.search(rf" (?:{flag})[ =]([1-9][0-9]{{0,19}})(?= |\]|$)", body):
                    current[field] = found[1]
            legacy.append(current)
        elif tag == "proc" and current and re.match(r"ipatool\S* exit=0 ", body) and "output=" in body and "success=false" not in body:
            current["download"] = "exit_0"
        elif tag == "install" and body.startswith("preflight:") and current and current["download"] == "exit_0":
            current["preflight_seen"] = True
    return {"platform": platform.lower(), "version": version, "build": build,
            "truncated": text.rstrip().endswith("…"), "observations": dict(counts),
            "tasks": tasks, "legacy_windows": [] if tasks else legacy}


def parse(text):
    return [analyze(meta, body) for meta, body in sessions(text)]


def summary(reports):
    counts, results, failures, old = Counter(), Counter(), Counter(), Counter()
    for report in reports:
        counts.update(report["observations"])
        for task in report["tasks"]:
            results[task["status"]] += 1
            for entry in task["events"]:
                if entry["event"] == "failed":
                    failures[entry.get("step", "?") + "/" + entry.get("code", "?")] += 1
        for window in report["legacy_windows"]:
            if window["download"] == "exit_0" and not window["preflight_seen"]:
                old[window.get("store", "?")] += 1
    return {"sessions": len(reports), "truncated": sum(r["truncated"] for r in reports),
            "observations": dict(counts), "results": dict(results), "failures": dict(failures),
            "legacy_without_preflight": dict(old)}


def describe(data):
    total = data["summary"]
    print(f"Сеансов: {total['sessions']}. Обрезано: {total['truncated']}.")
    for title, field in (("Итоги задач", "results"), ("Этап и причина отказа", "failures"),
                         ("Наблюдения (включая повторы)", "observations"),
                         ("Старые логи: exit=0 без отметки preflight по Store ID (итог неизвестен)", "legacy_without_preflight")):
        if total[field]:
            print(title + ": " + ", ".join(f"{name}: {n}" for name, n in total[field].items()))
    for i, report in enumerate(data["sessions"], 1):
        print(f"#{i} {report['platform']} {report['version']} ({report['build']})" + (" …" if report['truncated'] else ""))
        for task in report["tasks"]:
            print(f"  {task['kind']} {task.get('store', '-')} / {task.get('version', '-')} -> {task['status']}")
            for e in task["events"]:
                print("   ", e["at"] or "-", e["event"], e.get("step", ""), e.get("code", ""), *e.get("ios", []))
        for w in report["legacy_windows"]:
            seen = "есть" if w["preflight_seen"] else "нет"
            print(f"  {w['at']} {w.get('store', '?')} / {w.get('version', '-')} {w['download']} preflight: {seen}")


def main():
    parser = argparse.ArgumentParser(description="Офлайн-разбор диагностических отчётов Signum")
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--json", action="store_true", help="Вывести структурированную сводку")
    args = parser.parse_args()
    reports = []
    rejected = 0
    for index, path in enumerate(args.files, 1):
        try:
            with path.open("rb") as stream:
                raw = stream.read(LIMIT + 1)
            if len(raw) > LIMIT:
                raise ValueError("too large")
            reports.extend(parse(raw.decode("utf-8-sig", errors="replace")))
        except (OSError, ValueError, RecursionError):
            print(f"Файл №{index}: не удалось прочитать отчёт (формат, доступ или лимит 16 МиБ).", file=sys.stderr)
            rejected += 1
    data = {"summary": summary(reports), "sessions": reports, "rejected": rejected}
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        describe(data)
    return 1 if rejected else 0


if __name__ == "__main__":
    raise SystemExit(main())
