"""Static mod checks plus executable Lua mocks and independent JSON contract assertions."""

import datetime
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
source = (ROOT / "main.lua").read_text()
manifest = json.loads((ROOT / "mod.json").read_text())
assert manifest["id"] == "planner_inventory"
assert manifest["version"] == "0.7.0"
assert 'VERSION = "0.7.0"' in (ROOT / "companion.py").read_text()
assert (ROOT / "start-companion.cmd").is_file()
assert manifest["emf"] >= 29 and manifest["depends"]["lua"] == ">=1.21"
assert (ROOT / manifest["main"]).is_file()
assert (ROOT / "export" / "README.txt").is_file()
assert 'local GENERIC, VIRTUAL = 4, 5' in source
assert 'emf.dir .. "\\\\export\\\\"' in source
assert len(re.findall(r"io\.open\(", source)) == 4
live_setting = next(s for s in manifest["settings"] if s["key"] == "live_export")
assert live_setting["type"] == "bool" and live_setting["default"] is False and live_setting["live"] is True
transport_setting = next(s for s in manifest["settings"] if s["key"] == "live_transport")
assert transport_setting["type"] == "select" and transport_setting["default"] == "folder"
assert transport_setting["options"] == ["folder", "api", "link"] and transport_setting["live"] is True
interval_setting = next(s for s in manifest["settings"] if s["key"] == "live_interval")
assert interval_setting["type"] == "slider" and interval_setting["live"] is True
assert [interval_setting[key] for key in ["min", "max", "step", "default"]] == [1, 60, 1, 2]
assert not re.search(r"\{\s*players\s*=\s*true", source)
assert set(re.findall(r"emf\.(\w+)\s*\(", source)) <= {
    "item_name", "item_info", "sender", "local_player", "setting", "language", "reply", "command",
    "session", "session_token", "on_tick",
    "on_world_data", "save_world_data", "on_key", "window", "window_close", "log",
}
assert set(re.findall(r"world:(\w+)\s*\(", source)) <= {
    "get", "template", "is_server", "position", "entities", "character_name", "name",
}
friend_setting = next(s for s in manifest["settings"] if s["key"] == "friend_backpacks")
assert friend_setting["type"] == "bool" and friend_setting["default"] is False and friend_setting["live"] is True
assert set(re.findall(r"os\.(\w+)\s*\(", source)) == {"date", "time", "clock", "remove"}
assert source.count("os.remove(") == 1 and "os.remove(COMMAND_PATH)" in source
print("Static manifest, fixed-folder, private-command, and read-only API checks passed")

lua = shutil.which("lua5.4") or shutil.which("lua")
assert lua, "Install Lua 5.4 to run the contract mocks; static checks alone are not sufficient"
result = subprocess.run(
    [lua, str(ROOT / "tests" / "test_export.lua"), str(ROOT)],
    check=True, capture_output=True, text=True,
)
print(result.stderr, end="")
snapshots = [json.loads(line) for line in result.stdout.splitlines()]
friends = snapshots.pop()
bags = {c["id"]: c for c in friends["containers"] if c["kind"] == "backpack"}
assert set(bags) == {"backpack:7", "backpack:8", "backpack:9", "backpack:10"}, "joining and unloaded players are skipped"
assert "friend" not in bags["backpack:7"] and bags["backpack:7"]["craftingAccessible"] is True
assert [bags[f"backpack:{i}"]["name"] for i in (8, 9, 10)] == [
    "Ember's backpack and action bar", "steam_bjorn's backpack and action bar", "Player #10's backpack and action bar"]
for i in (8, 9, 10):
    assert bags[f"backpack:{i}"]["friend"] is True and bags[f"backpack:{i}"]["craftingAccessible"] is False
# 5 km away still counts; the equipped backpack's row adds 6 more wood; worn equipment (909) never appears.
assert {item["id"]: item["qty"] for item in bags["backpack:8"]["items"]} == {"101": 10, "606": 1}
assert {item["id"]: item["qty"] for item in bags["backpack:9"]["items"]} == {"202": 5}
assert bags["backpack:10"]["items"] == []
assert friends["diagnostics"]["scanned"] == 1, "players are not storage candidates when their bags are exported"
print("Friends' backpack JSON checks passed: every connected player's bag, names, no equipment, skipped loading players")
base_manual, base_live, radius_live = snapshots[-3:]
del snapshots[-3:]
assert base_manual["base"]["id"] == "01234567-89ab-cdef-0123-456789abcdef"
assert base_manual["base"]["size"] == {"x": 40, "y": 60, "z": 80}
assert {c["id"] for c in base_manual["containers"]} == {"backpack:7", "chest:20", "chest:21", "chest:22"}
assert base_live["base"]["id"] == base_manual["base"]["id"]
# The host stands 3.6 km away: altars are listed wherever they are, nearest first.
altars = base_manual["altars"]
assert {a["id"] for a in altars} == {"01234567-89ab-cdef-0123-456789abcdef", "11111111-2222-3333-4444-555555555555"}
assert all(set(a) == {"id", "name", "distance"} and a["distance"] > 3000 for a in altars)
assert [a["distance"] for a in altars] == sorted(a["distance"] for a in altars)
assert altars[0]["id"] == "11111111-2222-3333-4444-555555555555", "the nearer altar must come first"
assert "base" not in radius_live
assert base_live["live"]["session"] != radius_live["live"]["session"]
print("Altar JSON checks passed: pinned base metadata, complete discovered storage and source identity changes")
progress = snapshots.pop()
assert progress["diagnostics"]["serverProgress"] == {
    "7": {"level": 0, "currentAltarCount": 3, "currentHighestAltarLevel": 2},
    "22": {"level": 7, "currentAltarCount": 4, "currentHighestAltarLevel": 1},
    "46": {"level": 5, "currentAltarCount": 2, "currentHighestAltarLevel": 3},
}
workstations = snapshots.pop()
stations = [c for c in workstations["containers"] if c["kind"] == "workstation"]
assert len(stations) == 6
assert {c["id"] for c in workstations["containers"]} == {"backpack:7", "chest:20", "chest:21"} | {f"workstation:{500 + state}" for state in range(6)}
for state, station in enumerate(stations):
    assert station["craftingAccessible"] is False
    assert station["workstation"]["state"] == ["idle", "missing-materials", "paused", "stopped", "running", "output-full"][state]
    assert station["workstation"].get("recipeId") == ("12345" if state in {2, 4} else None)
    assert {item["id"]: item["qty"] for item in station["items"]} == {"101": state + 1, "202": state + 11}
print("Workstation JSON checks passed: real storage only, all six states, running vs configured recipes")
assert len(snapshots) == 22
for snapshot in snapshots:
    assert set(snapshot) == {"version", "game", "exportedAt", "language", "radius", "containers", "altars", "diagnostics"} | ({"live"} if "live" in snapshot else set())
    assert snapshot["version"] == 1 and snapshot["game"] == "enshrouded"
    assert snapshot["radius"] == 5
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", snapshot["exportedAt"])
    timestamp = datetime.datetime.fromisoformat(snapshot["exportedAt"].replace("Z", "+00:00"))
    assert timestamp.tzinfo == datetime.timezone.utc
    if "live" not in snapshot:
        assert timestamp == datetime.datetime(2026, 12, 31, 23, 59, 59, tzinfo=datetime.timezone.utc)
    else:
        assert set(snapshot["live"]) == {"session", "sequence", "transport", "intervalSeconds"}
        assert type(snapshot["live"]["intervalSeconds"]) is int and 1 <= snapshot["live"]["intervalSeconds"] <= 60
        assert snapshot["live"]["transport"] in {"folder", "api"}
        assert isinstance(snapshot["live"]["session"], str) and snapshot["live"]["session"]
        assert type(snapshot["live"]["sequence"]) is int and 0 <= snapshot["live"]["sequence"] <= 2**53 - 1
    assert isinstance(snapshot["containers"], list)
    ids = [c["id"] for c in snapshot["containers"]]
    assert len(ids) == len(set(ids))
    for container in snapshot["containers"]:
        assert set(container) == {"id", "name", "kind", "items", "craftingAccessible"}
        assert container["craftingAccessible"] is (container["kind"] == "backpack" or container["id"] == "chest:21")
        assert isinstance(container["id"], str) and isinstance(container["name"], str)
        assert container["kind"] in {"backpack", "chest"}
        assert isinstance(container["items"], list)
        for item in container["items"]:
            assert set(item) == {"id", "name", "qty"}
            assert isinstance(item["id"], str) and isinstance(item["name"], str)
            assert type(item["qty"]) is int and item["qty"] > 0

full, empty, known_storage = snapshots[:3]
assert progress["containers"] == full["containers"], "diagnostics must never invent progression inventory"
assert full["diagnostics"]["serverProgress"] == {}, "no component must not become flame strength zero"
print("Independent world-progress JSON checks passed: unfiltered raw readings, no guessed flame level or inventory changes")
diagnostics = full["diagnostics"]
assert diagnostics["exporterVersion"] == manifest["version"]
assert diagnostics["scanned"] == diagnostics["nearby"] + diagnostics["no_position"] + diagnostics["outside_radius"]
assert diagnostics["nearby"] == diagnostics["accepted"] + sum(diagnostics["rejected"].values())
assert diagnostics["accepted"] == 2
assert diagnostics["outside_radius"] == 1 and diagnostics["no_position"] == 1
assert diagnostics["rejected"]["unrecognized_storage"] == 1
assert diagnostics["candidates"]["44"] == {
    "reason": "unrecognized_storage", "distance": 0, "placedItem": "Truhe",
}
assert diagnostics["candidates"]["42"]["reason"] == "missing_UsedItem"
assert "47" not in diagnostics["candidates"]
assert empty["diagnostics"]["scanned"] == 0 and empty["diagnostics"]["candidates"] == {}
assert full["language"] == "de_de"
containers = {c["id"]: c for c in full["containers"]}
assert set(containers) == {"backpack:7", "chest:20", "chest:21"}
bag = {item["id"]: item for item in containers["backpack:7"]["items"]}
# 505 sits in a Generic inventory behind the host's Virtual link (an equipped backpack's extra rows).
assert {key: value["qty"] for key, value in bag.items()} == {"101": 9, "202": 11, "4294967295": 3, "505": 23}
assert diagnostics["hostLinks"]["76"] == {"category": 5, "parent": "7"}
assert diagnostics["hostLinks"]["77"] == {"category": 4, "parent": "76"}
assert diagnostics["hostLinks"]["78"] == {"category": 2, "parent": "76"}
assert bag["101"]["name"] == 'Holz "alt"\\neu\nö'
assert bag["202"]["name"] == "debug_stone"
assert bag["4294967295"]["name"] == "Item 4294967295"
chest = {item["id"]: item for item in containers["chest:20"]["items"]}
assert {key: value["qty"] for key, value in chest.items()} == {"101": 13, "202": 17, "404": 19}
assert chest["404"]["name"] == "debug_fiber"
assert containers["chest:20"]["name"] == "Truhe #20 (5.0 m)"
assert containers["chest:21"]["items"] == []
assert empty["language"] == "unknown"
assert len(empty["containers"]) == 1 and empty["containers"][0]["items"] == []
storage_chests = [c for c in known_storage["containers"] if c["kind"] == "chest"]
assert [c["id"] for c in storage_chests] == [f"chest:{i}" for i in range(301, 310)]
assert [c["items"] for c in storage_chests] == [
    [{"id": "101", "name": 'Holz "alt"\\neu\nö', "qty": i}] for i in range(11, 20)
]
assert known_storage["diagnostics"]["rejected"] == {
    "unrecognized_storage": 7, "excluded_AnimalSaved": 1, "excluded_Crafting": 1, "missing_UsedItem": 1,
}
assert known_storage["diagnostics"]["outside_radius"] == 1
print("Independent JSON contract checks passed: categories, exclusions, quantities, IDs, Unicode, UTC, empty arrays")

live = snapshots[3:]
assert len(live) == 19
assert live[0]["containers"] == live[1]["containers"], "unchanged inventories still need a heartbeat"
assert [s["live"]["sequence"] for s in live[:5]] == [0, 1, 2, 0, 0]
assert live[0]["live"]["session"] == live[2]["live"]["session"]
assert live[2]["live"]["session"] != live[3]["live"]["session"] != live[4]["live"]["session"]
assert live[3]["exportedAt"] == live[4]["exportedAt"], "reload test must not rely on time changing"
assert [c["id"] for c in live[2]["containers"]] == ["backpack:7", "chest:20"]
assert [s["live"]["sequence"] for s in live[5:9]] == [3, 5, 7, 9], "failed attempts must not reuse sequences"
assert live[9]["live"]["sequence"] == 10
assert live[10]["live"]["session"] != live[9]["live"]["session"]
assert live[10]["live"]["sequence"] == 0
times = [datetime.datetime.fromisoformat(s["exportedAt"].replace("Z", "+00:00")) for s in live[:4]]
assert times[0].timestamp() == 1798761599, "heartbeat UTC must match the mocked wall clock"
assert [(b - a).total_seconds() for a, b in zip(times, times[1:])] == [2, 2, 2]
print("Independent live JSON checks passed: heartbeat, 2-second spacing, disappearing IDs, world/reload identities, safe sequences and failure recovery")
assert [s["live"]["transport"] for s in live[11:14]] == ["api", "folder", "api"]
assert [s["live"]["sequence"] for s in live[11:14]] == [0, 0, 0]
assert len({s["live"]["session"] for s in live[11:14]}) == 3, "switching back must not reuse a session with reset sequences"
print("Transport checks passed: fresh other-mode invalidation, disabled tombstones, locked-file refusal and recovery")
assert [s["live"]["intervalSeconds"] for s in live[-5:]] == [60, 60, 1, 1, 2]
assert len({s["live"]["session"] for s in live[-5:]}) == 1, "interval changes must not disconnect the browser"
assert [s["live"]["sequence"] for s in live[-5:]] == [1, 2, 3, 4, 5]
interval_times = [datetime.datetime.fromisoformat(s["exportedAt"].replace("Z", "+00:00")) for s in live[-5:]]
assert [(b - a).total_seconds() for a, b in zip(interval_times, interval_times[1:])] == [60, 0, 1, 6]
print("Configurable interval checks passed: 1/60-second boundaries, immediate live changes, stable session and invalid settings")
subprocess.run([sys.executable, "-B", str(ROOT / "tests" / "test_companion.py"), "-v"], check=True)
