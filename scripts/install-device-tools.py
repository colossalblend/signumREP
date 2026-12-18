"""Overlay the pinned IPA_Downloader tools and the engine built for this commit."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = json.loads((ROOT / 'apple-tools' / 'SOURCE.json').read_text(encoding='utf-8'))
VERSION = SOURCE['ipa_downloader_version']
TARGETS = {
    'windows-x64': ('windows_amd64', 'ipatool.exe', 'libimobiledevice-1.0.dll', 'libplist-2.0.dll'),
    'macos-arm64': ('macOS_arm64', 'ipatool', 'libimobiledevice-1.0.6.dylib', 'libplist-2.0.12.dylib'),
    'macos-x64': ('macOS_amd64', 'ipatool', 'libimobiledevice-1.0.6.dylib', 'libplist-2.0.12.dylib'),
    'linux-x64': ('linux_amd64', 'ipatool-v5', 'libimobiledevice-1.0.so.6', 'libplist-2.0.so.12'),
}


def install(archive, target, artifacts):
    platform, engine, *libraries = TARGETS[target]
    linux = target == 'linux-x64'
    root = ROOT / 'linux_x64' if linux else ROOT / 'apple-tools' / target
    support = root if linux else root / 'support'
    suffix = '.exe' if target == 'windows-x64' else ''
    directory = artifacts / ('ipatool-cpp-signum-' + platform.replace('_', '-'))
    # download-artifact v6 extracts one match directly into the destination.
    # With several matches (universal macOS) it creates one folder per target.
    if not directory.is_dir() and (artifacts / 'SHA256SUMS').is_file():
        directory = artifacts
    digest, filename = (directory / 'SHA256SUMS').read_text(encoding='utf-8-sig').split()
    if filename != f'ipatool-cpp-{SOURCE["v5_upstream_version"]}-signum-{platform.replace("_", "-")}{suffix}':
        raise ValueError(f'Unexpected engine: {filename}')
    binary = directory / filename
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Checksum mismatch: {filename}')
    with binary.open('rb') as stream:
        magic = b'\x7fELF' if linux else (b'MZ' if suffix else b'\xcf\xfa\xed\xfe')
        if stream.read(len(magic)) != magic:
            raise ValueError(f'Unexpected executable format: {filename}')
    dest = root / engine if linux else root / 'v5' / engine
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(binary, dest)
    dest.chmod(0o755)
    for name in ['idevice_id' + suffix, 'ideviceinfo' + suffix, 'ideviceinstaller' + suffix, *libraries]:
        dest = (root / 'lib' if linux and name in libraries else support) / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(archive.read(f'IPA_Downloader_{VERSION}/MainApp/{platform}/{name}'))
        dest.chmod(0o755)
    print(f'{target}: {filename} {digest}, IPA_Downloader {VERSION}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifacts', type=Path)
    parser.add_argument('targets', choices=TARGETS, nargs='+')
    parser.add_argument('--archive', type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        path = args.archive or Path(temp) / f'IPA_Downloader_{VERSION}.zip'
        if not args.archive:
            subprocess.run(['gh', 'release', 'download', VERSION, '-R', 'kda2495/IPA_Downloader',
                            '-p', path.name, '-D', temp], check=True)
        if hashlib.sha256(path.read_bytes()).hexdigest() != SOURCE['ipa_downloader_sha256']:
            raise ValueError('IPA_Downloader archive checksum mismatch')
        with ZipFile(path) as archive:
            for target in args.targets:
                install(archive, target, args.artifacts)


if __name__ == '__main__':
    main()
