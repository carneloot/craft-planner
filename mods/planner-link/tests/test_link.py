"""Builds the link server natively and drives it with real sockets, as the planner page would."""

import base64
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://craft.carneloot.com"
DEV_ORIGIN = "http://localhost:5173"
# RFC 6455 section 1.3's example: an independent expectation for SHA-1 and Base64.
RFC_KEY, RFC_ACCEPT = "dGhlIHNhbXBsZSBub25jZQ==", "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Client:
    def __init__(self, port, origin=ORIGIN, host=None, path="/v1/link", extra=""):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=3)
        self.sock.sendall((
            f"GET {path} HTTP/1.1\r\nHost: {host or f'127.0.0.1:{port}'}\r\n"
            + (f"Origin: {origin}\r\n" if origin else "")
            + f"Upgrade: websocket\r\nConnection: keep-alive, Upgrade\r\nSec-WebSocket-Version: 13\r\n"
            f"Sec-WebSocket-Key: {RFC_KEY}\r\n{extra}\r\n"
        ).encode())
        self.buffer = b""
        while b"\r\n\r\n" not in self.buffer:
            chunk = self.sock.recv(4096)
            if not chunk:
                break
            self.buffer += chunk
        head, _, self.buffer = self.buffer.partition(b"\r\n\r\n")
        self.response = head.decode()
        self.status = int(self.response.split(" ")[1]) if self.response else 0

    def send(self, payload, opcode=0x1, mask=True, fin=True):
        data = payload.encode() if isinstance(payload, str) else payload
        header = bytes([(0x80 if fin else 0) | opcode])
        n = len(data)
        bit = 0x80 if mask else 0
        if n < 126:
            header += bytes([bit | n])
        elif n <= 0xFFFF:
            header += bytes([bit | 126]) + struct.pack(">H", n)
        else:
            header += bytes([bit | 127]) + struct.pack(">Q", n)
        if mask:
            key = os.urandom(4)
            data = key + bytes(b ^ key[i % 4] for i, b in enumerate(data))
        self.sock.sendall(header + data)

    def _need(self, n):
        while len(self.buffer) < n:
            chunk = self.sock.recv(1 << 20)
            if not chunk:
                raise EOFError
            self.buffer += chunk

    def frame(self):
        self._need(2)
        opcode, n = self.buffer[0] & 0x0F, self.buffer[1] & 0x7F
        assert self.buffer[0] & 0x80 and not self.buffer[1] & 0x80, "server frames are final and unmasked"
        offset = 2
        if n == 126:
            self._need(4)
            n, offset = struct.unpack(">H", self.buffer[2:4])[0], 4
        elif n == 127:
            self._need(10)
            n, offset = struct.unpack(">Q", self.buffer[2:10])[0], 10
        self._need(offset + n)
        payload, self.buffer = self.buffer[offset:offset + n], self.buffer[offset + n:]
        return opcode, payload

    def text(self):
        opcode, payload = self.frame()
        assert opcode == 0x1, opcode
        return payload.decode()

    def silent(self, seconds=0.6):
        self.sock.settimeout(seconds)
        try:
            self._need(1)
            return False
        except socket.timeout:
            return True
        finally:
            self.sock.settimeout(3)

    def close(self):
        self.sock.close()


class LinkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build = Path(tempfile.mkdtemp())
        cls.binary = cls.build / "host"
        subprocess.run(["g++", "-std=c++17", "-O1", "-Wall", "-Werror", "-o", str(cls.binary),
                        str(ROOT / "tests" / "host.cpp"), str(ROOT / "src" / "link_server.cpp")], check=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.build)

    def setUp(self, **env):
        self.export = Path(tempfile.mkdtemp())
        self.port = free_port()
        self.process = subprocess.Popen([str(self.binary), str(self.export), str(self.port), f"{DEV_ORIGIN} not-an-origin"],
                                        stdout=subprocess.PIPE, text=True, env={**os.environ, **env})
        self.events = []
        threading.Thread(target=self._read_events, daemon=True).start()
        self.wait_event(lambda e: e.startswith("LOG Listening"))

    def tearDown(self):
        self.process.kill()
        self.process.wait()
        self.process.stdout.close()
        shutil.rmtree(self.export)

    def restart(self, **env):
        """Starts the game again with other installed mods, such as FRIEND_BACKPACKS=1 for inventory 0.7.0."""
        self.tearDown()
        self.setUp(**env)

    def _read_events(self):
        for line in self.process.stdout:
            self.events.append(line.rstrip("\n"))

    def wait_event(self, match, after=0):
        deadline = time.time() + 3
        while time.time() < deadline:
            found = [e for e in self.events[after:] if match(e)]
            if found:
                return found[-1]
            time.sleep(0.02)
        self.fail(f"no matching event in {self.events[after:]}")

    def connect(self, **options):
        client = Client(self.port, **options)
        self.assertEqual(client.status, 101, client.response)
        self.assertIn(f"Sec-WebSocket-Accept: {RFC_ACCEPT}", client.response)
        self.assertEqual(client.text(), '{"link":"hello","version":"0.2.0"}')
        client.settings = json.loads(client.text())
        self.assertEqual(client.settings["link"], "settings")
        return client

    def write_snapshot(self, text):
        (self.export / "inventory-link.json").write_text(text)

    def test_rejects_other_sites_and_hosts_before_upgrading(self):
        port = self.port
        for options, status in [
            ({"origin": "https://evil.example"}, 403),
            ({"origin": None}, 403),
            ({"origin": "https://craft.carneloot.com/"}, 403),
            ({"origin": "null"}, 403),
            ({"origin": "not-an-origin"}, 403),
            ({"extra": f"Origin: {ORIGIN}\r\n"}, 403),
            ({"host": f"attacker.example:{port}"}, 403),
            ({"host": f"127.0.0.1:{port + 1}"}, 403),
            ({"path": "/"}, 404),
            ({"extra": "Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n"}, 400),
        ]:
            client = Client(port, **options)
            self.assertEqual(client.status, status, options)
            client.close()
        self.assertFalse(any(e.startswith("SET") for e in self.events), "a rejected page changed settings")
        # Each distinct refusal is logged once, naming the website, so a user can fix the setting.
        refusals = [e for e in self.events if e.startswith("LOG Refused a page: website https://evil.example ")]
        self.assertEqual(len(refusals), 1, self.events)

    def test_connecting_turns_on_link_sync_and_pushes_snapshots(self):
        self.write_snapshot('{"version":1,"seq":0}\n')
        client = self.connect(host=f"localhost:{self.port}")
        self.assertEqual(client.text(), '{"version":1,"seq":0}', "a new page gets the latest snapshot at once")
        self.wait_event(lambda e: e == f"LOG Planner connected from {ORIGIN}")
        self.wait_event(lambda e: e == "SET planner_inventory.live_export=true")
        self.wait_event(lambda e: e == "SET planner_inventory.live_transport=link")
        # A partial write is held back until the file ends as the mod writes it.
        self.write_snapshot('{"version":1,"seq":1')
        self.assertTrue(client.silent())
        big = '{"version":1,"seq":2,"pad":"' + "x" * 200_000 + '"}'
        self.write_snapshot(big + "\n")
        self.assertEqual(client.text(), big)
        # Rewriting identical content sends nothing; a tombstone is passed on for the page to read.
        os.utime(self.export / "inventory-link.json", (1, 1))
        self.assertTrue(client.silent())
        self.write_snapshot('{"disabled":true}\n')
        self.assertEqual(client.text(), '{"disabled":true}')
        client.close()

    def test_commands_reach_the_lua_mod_and_the_game(self):
        client = self.connect(origin=DEV_ORIGIN)
        command = self.export / "link-command.txt"
        client.send("sync")
        deadline = time.time() + 2
        while not command.exists() and time.time() < deadline:
            time.sleep(0.02)
        self.assertEqual(command.read_bytes(), b"sync\n")
        altar = "01234567-89ab-CDEF-0123-456789abcdef"
        client.send(f"altar {altar}")
        time.sleep(0.2)
        self.assertEqual(command.read_bytes(), f"altar {altar}\n".encode(), "a newer command replaces an unread one")
        for bad in ["altar ../../x", "altar 01234567-89ab-cdef-0123-456789abcdeg", "altar nearby\nsync", "rm -rf /"]:
            client.send(bad)
            self.assertIn('"link":"error"', client.text(), bad)
        self.assertEqual(command.read_bytes(), f"altar {altar}\n".encode())
        client.send("altar nearby")
        time.sleep(0.2)
        self.assertEqual(command.read_bytes(), b"altar nearby\n")
        self.assertFalse((self.export / "link-command.tmp").exists())

        # The old interval command is gone; settings go through "set".
        client.send("interval 60")
        self.assertIn("Unknown command", client.text())

        mark = len(self.events)
        long = "é" * 81  # 162 bytes: the last whole character that fits is the 80th
        lines = ["Metal Scraps 12 / 40", "Bell\x07 tower", "", long] + [f"Item {i}" for i in range(10)]
        client.send("hud\n" + "\n".join(lines))
        hud = self.wait_event(lambda e: e.startswith("HUD "), mark)
        shown = hud.split("|")[1:]
        self.assertEqual(shown[:3], ["Metal Scraps 12 / 40", "Bell tower", "é" * 80])
        self.assertEqual(len(shown), 8)
        self.assertEqual(hud.split("|")[0], "HUD 8")

        # Closing the last page removes the list from the screen.
        mark = len(self.events)
        client.close()
        self.wait_event(lambda e: e == "HUD 0", mark)

    def test_protocol_limits_and_control_frames(self):
        client = self.connect()
        client.send(b"abc", opcode=0x9)
        self.assertEqual(client.frame(), (0xA, b"abc"))
        client.send("sync", mask=False)
        self.assertEqual(client.frame(), (0x8, struct.pack(">H", 1002)))
        client.close()
        client = self.connect()
        client.send("x" * 16385)
        self.assertEqual(client.frame(), (0x8, struct.pack(">H", 1009)))
        client.close()
        client = self.connect()
        client.send("sy", fin=False)
        self.assertEqual(client.frame(), (0x8, struct.pack(">H", 1003)))
        client.close()

    def test_limits_simultaneous_pages(self):
        pages = [self.connect() for _ in range(4)]
        extra = Client(self.port)
        self.assertEqual(extra.status, 503)
        extra.close()
        pages[0].close()
        time.sleep(0.4)
        self.connect().close()
        for page in pages[1:]:
            page.close()

    def test_reads_and_changes_only_listed_settings(self):
        self.restart(FRIEND_BACKPACKS="1")
        client = self.connect()
        self.assertEqual(client.settings, {"link": "settings", "radius": 25, "liveInterval": 2,
                                           "friendBackpacks": False, "showHud": True, "hudPlace": "top right"})
        other = self.connect()
        mark = len(self.events)
        client.send("set friendBackpacks true")
        self.wait_event(lambda e: e == "SET planner_inventory.friend_backpacks=true", mark)
        # Every page hears the change, including the one that made it.
        for page in (client, other):
            self.assertIs(json.loads(page.text())["friendBackpacks"], True)
        client.send("set hudPlace bottom left")
        self.assertEqual(json.loads(client.text())["hudPlace"], "bottom left")
        client.send("set radius 100")
        self.assertEqual(json.loads(client.text())["radius"], 100)
        client.send("set liveInterval 1")
        self.assertEqual(json.loads(client.text())["liveInterval"], 1)
        mark = len(self.events)
        for bad in ["set radius 0", "set radius 101", "set radius 050", "set radius -5", "set radius 2.5",
                    "set liveInterval 61", "set friendBackpacks 1", "set friendBackpacks yes",
                    "set hudPlace top left", "set hudPlace", "set live_export false", "set extraOrigins http://x",
                    "set radius 25\nset radius 5"]:
            client.send(bad)
            reply = json.loads(client.text())
            self.assertEqual(reply["link"], "error", bad)
        time.sleep(0.2)
        self.assertFalse(any(e.startswith("SET") for e in self.events[mark:]), self.events[mark:])
        # Setting the current value again changes nothing for the pages.
        client.send("set radius 100")
        self.assertTrue(client.silent())
        client.close()
        other.close()

    def test_old_inventory_mod_leaves_its_new_setting_out(self):
        client = self.connect()
        self.assertNotIn("friendBackpacks", client.settings)
        client.send("set friendBackpacks true")
        self.assertIn("Update the planner_inventory mod", client.text())
        client.close()


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0], *sys.argv[1:]])
