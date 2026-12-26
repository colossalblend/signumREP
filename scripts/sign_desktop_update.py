"""Sign a finished release offline. This tool neither builds nor publishes it."""

import argparse
import hashlib
import os
from pathlib import Path
import re

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat


def main():
    parser = argparse.ArgumentParser(description="Подписать готовый пакет Signum для Desktop")
    parser.add_argument("file", type=Path)
    parser.add_argument("--target", required=True, choices=("windows-x64", "macos-universal", "macos-x64",
                                                             "macos-arm64", "linux-x64", "linux-arm64"))
    parser.add_argument("--slot", required=True, choices=("exe", "dmg", "appimage", "deb", "ipatool-v4",
                                                           "ipatool-v5", "sapsigner", "anisette"))
    parser.add_argument("--version", required=True)
    parser.add_argument("--build", type=int, default=0, help="Номер сборки приложения, 0 для компонентов")
    args = parser.parse_args()
    package = args.slot in {"exe", "dmg", "appimage", "deb"}
    if len(args.version) > 64 or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}" if package else r"[A-Za-z0-9._-]{1,64}", args.version):
        parser.error("Некорректная версия")
    if package:
        if args.build >= 2**64 or any(int(part) >= 2**32 for part in args.version.split('.')):
            parser.error("Версия или номер сборки выходят за допустимые пределы")
        targets = {"exe": ("windows-x64",), "dmg": ("macos-universal",),
                   "appimage": ("linux-x64", "linux-arm64"), "deb": ("linux-x64", "linux-arm64")}
        if args.target not in targets[args.slot] or args.build <= 0 or args.file.suffix.lower() != '.' + args.slot:
            parser.error("Проверьте платформу, тип файла и номер сборки приложения")
    elif args.build != 0 or args.target == "macos-universal":
        parser.error("Для инструмента укажите точную архитектуру без номера сборки")
    if not args.file.is_file() or args.file.is_symlink() or not args.file.stat().st_size:
        parser.error("Требуется непустой обычный файл")
    import win32crypt
    key_path = Path(os.environ["LOCALAPPDATA"]) / "SignumRelease/desktop-ed25519.dpapi"
    key = Ed25519PrivateKey.from_private_bytes(win32crypt.CryptUnprotectData(key_path.read_bytes(), None, None, None, 1)[1])
    pin = Path(__file__).resolve().parents[1] / "src-tauri/update-public-key.hex"
    if key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw) != bytes.fromhex(pin.read_text("ascii")):
        parser.error("Ключ не соответствует открытому ключу приложения")
    with args.file.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    message = f"signum-update-v1\n{args.target}\n{args.slot}\n{args.version}\n{args.build}\n{digest}\n"
    with Path(str(args.file) + ".sig").open("x", encoding="ascii", newline="\n") as out:
        out.write(key.sign(message.encode("ascii")).hex() + "\n")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()
