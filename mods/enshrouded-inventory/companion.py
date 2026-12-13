#!/usr/bin/env python3
"""Craft Planner 0.4.2: manually launched, loopback-only inventory reader."""

import argparse
import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import re
import secrets
import signal
import threading
import time
from urllib.parse import urlsplit

VERSION = "0.7.0"
MAX_BODY = 5 * 1024 * 1024
MAX_INTEGER = 2**53 - 1
EXPORT_PATH = Path(__file__).resolve().parent / "export" / "inventory-api.json"
PRODUCTION_ORIGIN = "https://craft.carneloot.com"


def origin_argument(value):
    """Only serialized website origins, never prefixes, paths or wildcards."""
    try:
        parsed = urlsplit(value)
        valid = (
            parsed.scheme in {"http", "https"}
            and parsed.hostname
            and parsed.username is None
            and parsed.password is None
            and not parsed.path
            and not parsed.query
            and not parsed.fragment
            and value == parsed.scheme + "://" + parsed.netloc
            and "*" not in value
            and not re.search(r"[\s\\]", value)
        )
        if not valid or parsed.port == 0:
            raise ValueError()
    except ValueError:
        raise argparse.ArgumentTypeError("use an exact http(s) website origin, without a trailing slash")
    return value


def safe_integer(value, minimum=0):
    return type(value) is int and minimum <= value <= MAX_INTEGER


def nonempty(value):
    return isinstance(value, str) and bool(value)


def validate_snapshot(value):
    if not isinstance(value, dict):
        raise ValueError()
    live = value.get("live")
    if (
        type(value.get("version")) is not int or value["version"] != 1
        or value.get("game") != "enshrouded"
        or not isinstance(live, dict)
        or live.get("transport") != "api"
        or live.get("enabled", True) is not True
        or value.get("disabled", False) is not False
        or not nonempty(live.get("session"))
        or not safe_integer(live.get("sequence"))
        or not isinstance(value.get("language"), str)
        or type(value.get("radius")) not in {int, float}
        or not math.isfinite(value["radius"]) or not 1 <= value["radius"] <= 100
        or not isinstance(value.get("containers"), list)
    ):
        raise ValueError()
    if "base" in value:
        base = value["base"]
        if not isinstance(base, dict) or not nonempty(base.get("id")) or not nonempty(base.get("name")):
            raise ValueError()
    interval = live.get("intervalSeconds", 2)
    if not safe_integer(interval, 1) or interval > 60:
        raise ValueError()
    timestamp = value.get("exportedAt")
    if not isinstance(timestamp, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", timestamp):
        raise ValueError()
    exported_at = datetime.datetime.strptime(timestamp, "%Y-%m-%dT%H:%M:%SZ").replace(
        tzinfo=datetime.timezone.utc
    ).timestamp()
    if not -5 <= time.time() - exported_at <= max(10, interval * 3):
        raise ValueError()
    ids, total = set(), 0
    for container in value["containers"]:
        if (
            not isinstance(container, dict)
            or not nonempty(container.get("id")) or container["id"] in ids
            or not nonempty(container.get("name"))
            or container.get("kind") not in {"backpack", "chest", "workstation"}
            or ("craftingAccessible" in container and type(container["craftingAccessible"]) is not bool)
            or ("friend" in container and (container["friend"] is not True or container["kind"] != "backpack"))
            or not isinstance(container.get("items"), list)
        ):
            raise ValueError()
        ids.add(container["id"])
        if container["kind"] == "workstation":
            station = container.get("workstation")
            if (
                not isinstance(station, dict)
                or station.get("state") not in {"idle", "missing-materials", "paused", "stopped", "running", "output-full"}
                or ("recipeId" in station and not nonempty(station["recipeId"]))
            ):
                raise ValueError()
        elif "workstation" in container:
            raise ValueError()
        for item in container["items"]:
            if (
                not isinstance(item, dict)
                or not nonempty(item.get("id")) or not nonempty(item.get("name"))
                or not safe_integer(item.get("qty"), 1)
            ):
                raise ValueError()
            total += item["qty"]
            if total > MAX_INTEGER:
                raise ValueError()


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError()
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError()


def read_snapshot():
    # No caller-controlled path, fallback file, cache or last-known-good response.
    with EXPORT_PATH.open("rb") as file:
        body = file.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        raise ValueError()
    value = json.loads(body.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=reject_constant)
    validate_snapshot(value)
    return body


class InventoryServer(ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False
    request_queue_size = 8

    def __init__(self, port, origins):
        self.token = secrets.token_urlsafe(32)
        self.origins = {PRODUCTION_ORIGIN, *origins}
        self.slots = threading.BoundedSemaphore(8)
        super().__init__(("127.0.0.1", port), InventoryHandler)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(2)
        return connection, address

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        # No request tracebacks, request paths, authorization headers or tokens in logs.
        pass


class InventoryHandler(BaseHTTPRequestHandler):
    server_version = "CraftPlanner/" + VERSION

    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Pragma", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Vary", "Origin")
        self.send_header("Connection", "close")
        super().end_headers()

    def respond(self, status, body=b"", preflight=False):
        self.close_connection = True
        self.send_response(status)
        origin = self.headers.get("Origin")
        if len(self.headers.get_all("Origin", [])) == 1 and origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            if preflight:
                self.send_header("Access-Control-Allow-Methods", "GET")
                self.send_header("Access-Control-Allow-Headers", "Authorization")
                if self.headers.get("Access-Control-Request-Private-Network") == "true":
                    self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        self.respond(code)

    def dispatch(self):
        # Exact IPv4 authority prevents DNS rebinding; localhost aliases are not accepted.
        expected_host = "127.0.0.1:" + str(self.server.server_port)
        if self.headers.get_all("Host", []) != [expected_host]:
            self.respond(403)
            return
        origins = self.headers.get_all("Origin", [])
        if len(origins) != 1 or origins[0] not in self.server.origins:
            self.respond(403)
            return
        # BaseHTTPRequestHandler normalizes leading //; require the raw target too.
        if self.path != "/v1/inventory" or self.requestline.split()[1] != "/v1/inventory":
            self.respond(404)
            return
        if self.command not in {"GET", "OPTIONS"}:
            self.respond(405)
            return
        if self.headers.get("Transfer-Encoding") or self.headers.get_all("Content-Length", []) not in ([], ["0"]):
            self.respond(400)
            return
        if self.command == "OPTIONS":
            methods = self.headers.get_all("Access-Control-Request-Method", [])
            requested = self.headers.get_all("Access-Control-Request-Headers", [])
            if methods != ["GET"] or len(requested) != 1 or requested[0].strip().lower() != "authorization":
                self.respond(400)
                return
            self.respond(204, preflight=True)
            return
        expected = ("Bearer " + self.server.token).encode("utf-8")
        authorization = self.headers.get_all("Authorization", [])
        if len(authorization) != 1 or not secrets.compare_digest(authorization[0].encode("utf-8"), expected):
            self.respond(401)
            return
        try:
            body = read_snapshot()
        except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError):
            self.respond(503)
            return
        self.respond(200, body)

    do_GET = dispatch
    do_OPTIONS = dispatch
    do_POST = dispatch
    do_PUT = dispatch
    do_PATCH = dispatch
    do_DELETE = dispatch
    do_HEAD = dispatch
    do_TRACE = dispatch
    do_CONNECT = dispatch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=43189, help="loopback port (default 43189; 0 chooses a free port)")
    parser.add_argument("--origin", action="append", type=origin_argument, default=[], help="extra exact development website origin")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("port must be between 0 and 65535")
    try:
        server = InventoryServer(args.port, args.origin)
    except OSError:
        parser.exit(1, "Cannot bind the companion port. Close another companion or choose --port.\n")
    print("Craft Planner companion " + VERSION, flush=True)
    print("Endpoint: http://127.0.0.1:" + str(server.server_port) + "/v1/inventory", flush=True)
    print("Pairing token: " + server.token, flush=True)
    print("Keep this token private; paste it into the planner, never a URL. Ctrl+C stops the companion.", flush=True)
    signal.signal(signal.SIGINT, signal.default_int_handler)
    try:
        server.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
