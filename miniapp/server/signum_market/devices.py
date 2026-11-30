"""Список iPhone и версий iOS для выбора покупателем (от новых к старым).

Данные — в devices.json рядом: тот же файл читает демо-режим мини-аппа,
поэтому списки не расходятся. При выходе новых iPhone или iOS правьте только JSON.
"""

from __future__ import annotations

import json
from pathlib import Path

_DATA = json.loads((Path(__file__).with_name("devices.json")).read_text(encoding="utf-8"))

MODELS: list[str] = list(_DATA["models"])
IOS_VERSIONS: list[str] = list(_DATA["ios_versions"])


def catalog() -> dict[str, list[str]]:
    return {"models": list(MODELS), "ios_versions": list(IOS_VERSIONS)}
