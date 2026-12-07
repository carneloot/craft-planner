"""Real HTTP tests of the installed companion CLI, using only the standard library."""

from contextlib import contextmanager
import datetime
import http.client
import json
from pathlib import Path
import queue
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRATCH = ROOT.parents[1] / ".amp" / "in" / "orb-backup"
ORIGIN = "https://craft.carneloot.com"
DEV_ORIGIN = "http://localhost:5173"
MAX_BODY = 5 * 1024 * 1024


@contextmanager
def launch(directory):
    process = subprocess.Popen(
        [sys.executable, "-B", str(directory / "companion.py"), "--port", "0", "--origin", DEV_ORIGIN],
        cwd=SCRATCH, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    lines = queue.Queue()
    reader = threading.Thread(target=lambda: [lines.put(line) for line in process.stdout], daemon=True)
    reader.start()
    try:
        startup = [lines.get(timeout=5) for _ in range(4)]
        endpoint = startup[1].strip().removeprefix("Endpoint: ")
        token = startup[2].strip().removeprefix("Pairing token: ")
        if not endpoint.startswith("http://127.0.0.1:") or len(token) < 40:
            raise AssertionError("invalid startup contract")
        yield process, int(endpoint.split(":")[2].split("/")[0]), token
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=3)
            raise AssertionError("companion shutdown hung")
        reader.join(timeout=3)
        # Startup is deliberately local. Request logging must be entirely absent.
        if not lines.empty() or process.stderr.read():
            raise AssertionError("companion unexpectedly logged a request or error")
        process.stdout.close()
        process.stderr.close()


class CompanionHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        SCRATCH.mkdir(parents=True, exist_ok=True)
        cls.temporary = tempfile.TemporaryDirectory(prefix="companion-test-", dir=SCRATCH)
        cls.installed = Path(cls.temporary.name)
        shutil.copyfile(ROOT / "companion.py", cls.installed / "companion.py")
        (cls.installed / "export").mkdir()
        cls.path = cls.installed / "export" / "inventory-api.json"
        cls.running = launch(cls.installed)
        cls.process, cls.port, cls.token = cls.running.__enter__()

    @classmethod
    def tearDownClass(cls):
        try:
            cls.running.__exit__(None, None, None)
        finally:
            cls.temporary.cleanup()

    def snapshot(self, offset=0):
        return {
            "version": 1, "game": "enshrouded",
            "exportedAt": (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=offset)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "language": "en_us", "radius": 25,
            "live": {"session": "fixture-session:api", "sequence": 0, "transport": "api"},
            "containers": [{"id": "backpack:7", "name": "Bag", "kind": "backpack", "items": [{"id": "101", "name": "Wood ö", "qty": 9}]}],
        }

    def write(self, value=None):
        body = json.dumps(value if value is not None else self.snapshot(), ensure_ascii=False).encode()
        self.path.write_bytes(body)
        return body

    def request(self, method="GET", path="/v1/inventory", headers=None, port=None, token=None):
        defaults = {"Host": "127.0.0.1:" + str(port or self.port), "Origin": ORIGIN, "Authorization": "Bearer " + (token or self.token)}
        for key, value in (headers or {}).items():
            if value is None:
                defaults.pop(key, None)
            else:
                defaults[key] = value
        connection = http.client.HTTPConnection("127.0.0.1", port or self.port, timeout=4)
        try:
            connection.request(method, path, headers=defaults)
            response = connection.getresponse()
            body = response.read()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertEqual(response.getheader("Pragma"), "no-cache")
            self.assertIsNone(response.getheader("Set-Cookie"))
            self.assertIsNone(response.getheader("Access-Control-Allow-Credentials"))
            return response.status, dict(response.getheaders()), body
        finally:
            connection.close()

    def test_authenticated_retrieval_and_development_origin(self):
        body = self.write()
        status, headers, received = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(received, body)
        self.assertEqual(headers["Access-Control-Allow-Origin"], ORIGIN)
        self.assertEqual(self.request(headers={"Origin": DEV_ORIGIN})[0], 200)
        self.assertEqual(self.request(headers={"If-None-Match": '"anything"'})[0], 200)

    def test_base_scope_is_preserved_and_validated(self):
        value = self.snapshot()
        value["base"] = {"id": "main-base", "name": "Main altar base"}
        body = self.write(value)
        self.assertEqual(self.request()[::2], (200, body))
        for base in [None, {}, {"id": "main-base"}, {"id": 42, "name": "Base"}]:
            value["base"] = base
            self.write(value)
            self.assertEqual(self.request()[0], 503)

    def test_authorization_required_exactly_in_header(self):
        self.write()
        for authorization in [None, "", "Bearer wrong", "Basic " + self.token, "Bearer " + self.token + "x", "Bearer é"]:
            with self.subTest(authorization_present=authorization is not None):
                self.assertEqual(self.request(headers={"Authorization": authorization})[0], 401)
        self.assertEqual(self.request(path="/v1/inventory?token=" + self.token, headers={"Authorization": None})[0], 404)

    def test_workstation_storage_and_states(self):
        value = self.snapshot()
        station = {"id": "workstation:20", "name": "Kiln", "kind": "workstation",
                   "items": [{"id": "202", "name": "Charcoal", "qty": 13}],
                   "workstation": {"state": "running", "recipeId": "12345"}}
        value["containers"].append(station)
        for accessible in [True, False]:
            station["craftingAccessible"] = accessible
            expected = self.write(value)
            self.assertEqual(self.request()[::2], (200, expected))
        for accessible in [1, "true", None]:
            station["craftingAccessible"] = accessible
            self.write(value)
            self.assertEqual(self.request()[0], 503)
        del station["craftingAccessible"]
        for state in ["idle", "missing-materials", "paused", "stopped", "running", "output-full"]:
            station["workstation"]["state"] = state
            expected = self.write(value)
            status, _, received = self.request()
            self.assertEqual((status, received), (200, expected))
        for metadata in [None, {}, {"state": "unknown"}, {"state": "running", "recipeId": 12345}]:
            station["workstation"] = metadata
            self.write(value)
            self.assertEqual(self.request()[0], 503)
        del station["workstation"]
        self.write(value)
        self.assertEqual(self.request()[0], 503)
        station["kind"] = "chest"
        station["workstation"] = {"state": "running"}
        self.write(value)
        self.assertEqual(self.request()[0], 503)

    def test_origin_and_host_rebinding_rejected(self):
        self.write()
        for origin in [None, "null", "https://evil.example", ORIGIN + ".evil.example", ORIGIN + "/", DEV_ORIGIN + "0"]:
            with self.subTest(origin=origin):
                status, headers, _ = self.request(headers={"Origin": origin})
                self.assertEqual(status, 403)
                self.assertNotIn("Access-Control-Allow-Origin", headers)
        for host in ["evil.example", "localhost:" + str(self.port), "127.0.0.1:1", "127.0.0.1", "[::1]:" + str(self.port)]:
            with self.subTest(host=host):
                self.assertEqual(self.request(headers={"Host": host})[0], 403)

    def test_duplicate_security_headers_rejected(self):
        self.write()
        for duplicate in ["Host", "Origin", "Authorization"]:
            connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
            try:
                connection.putrequest("GET", "/v1/inventory", skip_host=True)
                for key, value in {"Host": "127.0.0.1:" + str(self.port), "Origin": ORIGIN, "Authorization": "Bearer " + self.token}.items():
                    connection.putheader(key, value)
                    if key == duplicate:
                        connection.putheader(key, value)
                connection.endheaders()
                response = connection.getresponse()
                self.assertEqual(response.status, 401 if duplicate == "Authorization" else 403)
                response.read()
            finally:
                connection.close()

    def test_only_fixed_path_and_read_methods(self):
        original = self.write()
        for path in ["/", "/companion.py", "/export/inventory-api.json", "/../mod.json", "//v1/inventory", "/v1/inventory/", "/v1/inventory?x=1", "http://127.0.0.1/v1/inventory"]:
            self.assertEqual(self.request(path=path)[0], 404)
        for method in ["POST", "PUT", "DELETE", "PATCH", "HEAD", "TRACE", "CONNECT"]:
            self.assertEqual(self.request(method=method)[0], 405)
        self.assertEqual(self.request(method="BREW")[0], 501)
        self.assertEqual(self.request(headers={"Content-Length": "1"})[0], 400)
        self.assertEqual(self.request(headers={"Transfer-Encoding": "chunked"})[0], 400)
        self.assertEqual(self.path.read_bytes(), original)

    def test_authorization_preflight(self):
        preflight = {"Authorization": None, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization", "Access-Control-Request-Private-Network": "true"}
        status, headers, body = self.request(method="OPTIONS", headers=preflight)
        self.assertEqual((status, body), (204, b""))
        self.assertEqual(headers["Access-Control-Allow-Origin"], ORIGIN)
        self.assertEqual(headers["Access-Control-Allow-Headers"], "Authorization")
        self.assertEqual(headers["Access-Control-Allow-Methods"], "GET")
        self.assertEqual(headers["Access-Control-Allow-Private-Network"], "true")
        for changed in [{"Origin": "https://evil.example"}, {"Access-Control-Request-Method": "POST"}, {"Access-Control-Request-Headers": "authorization, x-write"}, {"Access-Control-Request-Headers": None}]:
            self.assertIn(self.request(method="OPTIONS", headers={**preflight, **changed})[0], {400, 403})

    def test_partial_missing_malformed_stale_and_recovery(self):
        for body in [b"", b'{"version":1', b"{}", b"null", b"[]", b"\xff", b'{"version":1,"version":1}']:
            self.path.write_bytes(body)
            self.assertEqual(self.request()[0], 503)
            self.write()
            self.assertEqual(self.request()[0], 200)
        self.path.unlink()
        self.assertEqual(self.request()[0], 503)
        for offset in [-11, 6]:
            self.write(self.snapshot(offset))
            self.assertEqual(self.request()[0], 503)
        for offset in [0, 5, -7]:
            self.write(self.snapshot(offset))
            self.assertEqual(self.request()[0], 200)

    def test_configured_interval_controls_expiry(self):
        for interval, age, expected in [(60, 61, 200), (60, 179, 200), (60, 181, 503), (1, 9, 200), (1, 11, 503)]:
            snapshot = self.snapshot(-age)
            snapshot["live"]["intervalSeconds"] = interval
            self.write(snapshot)
            self.assertEqual(self.request()[0], expected)
        for interval in [0, 61, 1.5, "60", True, None]:
            snapshot = self.snapshot()
            snapshot["live"]["intervalSeconds"] = interval
            self.write(snapshot)
            self.assertEqual(self.request()[0], 503)

    def test_schema_and_transport_switching(self):
        invalid = [
            ("version", 2), ("version", True), ("game", "other-game"),
            ("live", None), ("live", {"session": "x", "sequence": 0}),
            ("live", {"session": "x", "sequence": 0, "transport": "folder"}),
            ("live", {"session": "", "sequence": 0, "transport": "api"}),
            ("live", {"session": "x", "sequence": True, "transport": "api"}),
            ("live", {"session": "x", "sequence": -1, "transport": "api"}),
            ("live", {"session": "x", "sequence": 2**53, "transport": "api"}),
            ("live", {"session": "x", "sequence": 0, "transport": "api", "enabled": False}),
            ("disabled", True), ("radius", float("nan")), ("radius", True),
            ("exportedAt", "2026-99-99T00:00:00Z"), ("containers", {}),
            ("containers", [{"id": "x", "name": "Bag", "kind": "backpack", "items": [{"id": "i", "name": "Wood", "qty": -1}]}]),
        ]
        for key, value in invalid:
            snapshot = self.snapshot()
            snapshot[key] = value
            self.write(snapshot)
            self.assertEqual(self.request()[0], 503, key)
        self.write()
        self.assertEqual(self.request()[0], 200)
        # Same tombstone Lua publishes when disabling or moving to folder mode.
        self.write({"disabled": True})
        folder = self.snapshot()
        folder["live"]["transport"] = "folder"
        (self.installed / "export" / "inventory-live.json").write_text(json.dumps(folder))
        self.assertEqual(self.request()[0], 503, "never fall back to folder transport")
        self.write()
        self.assertEqual(self.request()[0], 200, "new API heartbeat recovers")

    def test_body_size_bound(self):
        base = self.snapshot()
        base["padding"] = ""
        length = len(json.dumps(base, ensure_ascii=False).encode())
        base["padding"] = "x" * (MAX_BODY - length)
        self.assertEqual(len(self.write(base)), MAX_BODY)
        self.assertEqual(self.request()[0], 200)
        base["padding"] += "x"
        self.assertGreater(len(self.write(base)), MAX_BODY)
        self.assertEqual(self.request()[0], 503)
        self.write()
        self.assertEqual(self.request()[0], 200)

    def test_fresh_launch_token_and_shutdown_with_idle_socket(self):
        with launch(self.installed) as (process, port, token):
            self.assertNotEqual(token, self.token)
            self.write()
            self.assertEqual(self.request(port=port)[0], 401)
            self.assertEqual(self.request(port=port, token=token)[0], 200)
            idle = socket.create_connection(("127.0.0.1", port), timeout=3)
            try:
                process.send_signal(signal.SIGINT)
                process.wait(timeout=3)
                self.assertEqual(process.returncode, 0)
            finally:
                idle.close()

    def test_idle_socket_timeout_and_recovery(self):
        connection = socket.create_connection(("127.0.0.1", self.port), timeout=4)
        try:
            connection.sendall(b"GET /v1/inventory HTTP/1.1\r\n")
            self.assertEqual(connection.recv(1), b"", "idle partial headers must time out")
        finally:
            connection.close()
        self.write()
        self.assertEqual(self.request()[0], 200)


if __name__ == "__main__":
    unittest.main()
