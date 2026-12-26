"""Serve exactly the device IPA to this runner's simulator using Signum Desktop's QR routes."""
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import uuid


def runner_address():
    interfaces = subprocess.check_output(['/sbin/ifconfig'], text=True)
    private = [ipaddress.ip_network(cidr) for cidr in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')]
    for candidate in re.findall(r'\binet (\d+\.\d+\.\d+\.\d+)\b', interfaces):
        if any(ipaddress.ip_address(candidate) in network for network in private):
            return candidate
    raise RuntimeError('No private IPv4 interface for the desktop transfer test')


class DesktopFixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.client_address[0] not in {host, '127.0.0.1'} or self.path != f'/{session}/app.ipa':
            self.send_error(404)
            return
        with package.open('rb') as stream:
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Disposition', 'attachment; filename="app.ipa"')
            self.send_header('Content-Length', str(package.stat().st_size))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            shutil.copyfileobj(stream, self.wfile)
            served.set()


if __name__ == '__main__':
    if os.environ.get('GITHUB_ACTIONS') != 'true' or sys.argv[1:2] != ['xcodebuild']:
        raise SystemExit('For the isolated macOS CI runner only')
    package = Path('build/Signum-iOS-unsigned.ipa')
    fixture = Path('SignumUITests/TransferFixture.json')
    session = uuid.uuid4()
    served = threading.Event()
    host = runner_address()
    with ThreadingHTTPServer((host, 0), DesktopFixture) as server:
        fixture.write_text(json.dumps({
            'link': f'http://{host}:{server.server_port}/{session}',
            'sha256': hashlib.sha256(package.read_bytes()).hexdigest(),
        }))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            subprocess.run([Path(os.environ['RUNNER_TEMP'])/'generator/xcodegen/bin/xcodegen', 'generate'], check=True)
            subprocess.run(sys.argv[1:], check=True)
            if not served.is_set():
                raise RuntimeError('The simulator did not download the IPA')
            print('Signum Desktop transfer: the simulator received the actual arm64 build')
        finally:
            server.shutdown()
            fixture.unlink(missing_ok=True)
