"""Список iPhone и версий iOS для выбора покупателем (от новых к старым)."""

from __future__ import annotations

MODELS = [
    "iPhone 17 Pro Max", "iPhone 17 Pro", "iPhone Air", "iPhone 17", "iPhone 16e",
    "iPhone 16 Pro Max", "iPhone 16 Pro", "iPhone 16 Plus", "iPhone 16",
    "iPhone 15 Pro Max", "iPhone 15 Pro", "iPhone 15 Plus", "iPhone 15",
    "iPhone 14 Pro Max", "iPhone 14 Pro", "iPhone 14 Plus", "iPhone 14",
    "iPhone 13 Pro Max", "iPhone 13 Pro", "iPhone 13", "iPhone 13 mini",
    "iPhone 12 Pro Max", "iPhone 12 Pro", "iPhone 12", "iPhone 12 mini",
    "iPhone SE (3-го поколения)", "iPhone 11 Pro Max", "iPhone 11 Pro", "iPhone 11",
    "iPhone SE (2-го поколения)", "iPhone XS Max", "iPhone XS", "iPhone XR", "iPhone X",
    "iPhone 8 Plus", "iPhone 8",
]

IOS_VERSIONS = [
    "26.1", "26.0",
    "18.7", "18.6", "18.5", "18.4", "18.3", "18.2", "18.1", "18.0",
    "17.7", "17.6", "17.5", "17.4", "17.3", "17.2", "17.1", "17.0",
    "16.7", "16.6", "16.5", "16.4", "16.3", "16.2", "16.1", "16.0",
    "15.8", "15.7", "15.6", "15.5", "15.4", "15.3", "15.2", "15.1", "15.0",
]


def catalog() -> dict[str, list[str]]:
    return {"models": list(MODELS), "ios_versions": list(IOS_VERSIONS)}
