"""Справочник банков — участников СБП (по каталогу НСПК c2bmembers).

Данные — в sbp_banks.json рядом; обновляются скриптом tools/update_sbp_banks.py.
id — 12-значный идентификатор участника СБП.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_DATA = json.loads((Path(__file__).with_name("sbp_banks.json")).read_text(encoding="utf-8"))

UPDATED_AT: str = str(_DATA["updated_at"])
BANKS: list[dict[str, Any]] = []
for _bank in _DATA["banks"]:
    _item: dict[str, Any] = {"id": str(_bank["id"]), "name": str(_bank["name"])}
    if _bank.get("aliases"):
        _item["aliases"] = [str(a) for a in _bank["aliases"]]
    BANKS.append(_item)
_BY_ID = {b["id"]: b for b in BANKS}


def get(bank_id: str) -> dict[str, Any] | None:
    return _BY_ID.get(bank_id)


def catalog() -> list[dict[str, Any]]:
    return [dict(b, aliases=list(b["aliases"])) if "aliases" in b else dict(b) for b in BANKS]
