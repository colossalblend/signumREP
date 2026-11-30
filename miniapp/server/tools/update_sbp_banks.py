#!/usr/bin/env python3
"""Обновить справочник банков — участников СБП (signum_market/sbp_banks.json).

Источник — каталог НСПК https://qr.nspk.ru/proxyapp/c2bmembers.json (или локальный файл --from).
Данные извне считаются недоверенными: берутся только 12-значные id участника СБП, названия
обрезаются до 80 символов, управляющие символы вырезаются, дубли по id отбрасываются, порядок
источника сохраняется. Прежние названия (previousNames) и уже известные синонимы из текущего
файла становятся aliases. Если разобрано меньше 50 банков, файл НЕ перезаписывается.

    python tools/update_sbp_banks.py                       # скачать с qr.nspk.ru
    python tools/update_sbp_banks.py --from c2bmembers.json
    python tools/update_sbp_banks.py --dry-run             # только показать, что получилось

После обновления перезапустите сервис (справочник читается при старте).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SOURCE_URL = "https://qr.nspk.ru/proxyapp/c2bmembers.json"
TARGET = Path(__file__).resolve().parent.parent / "signum_market" / "sbp_banks.json"
MIN_BANKS = 50
MAX_NAME = 80
MAX_DOWNLOAD = 5 * 1024 * 1024
_ID_RE = re.compile(r"^\d{12}$")
_SCHEMA_RE = re.compile(r"^bank(\d{12})$")


def clean_name(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    text = "".join(ch if ch.isprintable() else " " for ch in value)
    text = " ".join(text.split())[:MAX_NAME].strip()
    return text or None


def _entries(data: Any) -> list[Any]:
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("dictionary", "banks", "members", "items"):
            if isinstance(data.get(key), list):
                return data[key]
    raise ValueError("не найден список банков")


def _bank_id(entry: dict[str, Any]) -> str | None:
    for key in ("id", "memberId", "bankId", "member_id"):
        value = entry.get(key)
        if isinstance(value, (str, int)) and _ID_RE.match(str(value)):
            return str(value)
    schema = entry.get("schema")
    if isinstance(schema, str):
        match = _SCHEMA_RE.match(schema.strip())
        if match:
            return match.group(1)
    return None


def parse(data: Any, known_aliases: dict[str, list[str]] | None = None) -> list[dict[str, Any]]:
    known_aliases = known_aliases or {}
    banks: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in _entries(data):
        if not isinstance(entry, dict):
            continue
        bank_id = _bank_id(entry)
        name = clean_name(entry.get("bankName", entry.get("name")))
        if bank_id is None or name is None or bank_id in seen:
            continue
        seen.add(bank_id)
        aliases: list[str] = []
        previous = entry.get("previousNames", entry.get("aliases")) or []
        for alias in [*(previous if isinstance(previous, list) else []), *known_aliases.get(bank_id, [])]:
            alias = clean_name(alias)
            if alias and alias != name and alias not in aliases:
                aliases.append(alias)
        item: dict[str, Any] = {"id": bank_id, "name": name}
        if aliases:
            item["aliases"] = aliases[:10]
        banks.append(item)
    return banks


def load_source(source: str | None) -> Any:
    if source:
        raw = Path(source).read_bytes()
    else:
        request = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "sbp-banks-updater/1.0",
                                                              "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=30) as resp:  # noqa: S310 — фиксированный https-адрес
            raw = resp.read(MAX_DOWNLOAD + 1)
    if len(raw) > MAX_DOWNLOAD:
        raise ValueError("слишком большой файл")
    return json.loads(raw.decode("utf-8-sig"))


def current_aliases(path: Path) -> dict[str, list[str]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return {str(b["id"]): list(b.get("aliases") or []) for b in data.get("banks", [])}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def write(path: Path, banks: list[dict[str, Any]], updated_at: str, origin: str) -> None:
    payload = {
        "_comment": f"Банки — участники СБП (справочник НСПК c2bmembers.json, {origin}). "
                    "id — идентификатор участника СБП. Обновлять: tools/update_sbp_banks.py",
        "updated_at": updated_at,
        "banks": banks,
    }
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".sbp_banks.", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Обновить справочник банков СБП")
    parser.add_argument("--from", dest="source", help="локальный c2bmembers.json вместо скачивания")
    parser.add_argument("--out", default=str(TARGET), help="куда записать (по умолчанию signum_market/sbp_banks.json)")
    parser.add_argument("--dry-run", action="store_true", help="не записывать файл")
    args = parser.parse_args(argv)
    out = Path(args.out)
    try:
        data = load_source(args.source)
        banks = parse(data, current_aliases(out))
    except (OSError, ValueError) as exc:
        print(f"Не получилось загрузить справочник: {exc}", file=sys.stderr)
        return 1
    if len(banks) < MIN_BANKS:
        print(f"Разобрано только {len(banks)} банков (нужно не меньше {MIN_BANKS}) — файл не изменён",
              file=sys.stderr)
        return 1
    updated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    origin = f"файл {Path(args.source).name}" if args.source else f"получен с qr.nspk.ru {updated_at}"
    if args.dry_run:
        print(json.dumps(banks[:5], ensure_ascii=False, indent=1))
        print(f"… всего {len(banks)} банков (не записано, --dry-run)")
        return 0
    write(out, banks, updated_at, origin)
    print(f"Готово: {len(banks)} банков → {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
