"""Static mod checks plus executable Lua mocks and independent JSON contract assertions."""

import datetime
import json
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
source = (ROOT / "main.lua").read_text()
manifest = json.loads((ROOT / "mod.json").read_text())
assert manifest["id"] == "planner_inventory"
assert manifest["emf"] >= 29 and manifest["depends"]["lua"] == ">=1.21"
assert (ROOT / manifest["main"]).is_file()
assert (ROOT / "export" / "README.txt").is_file()
assert 'local GENERIC = 4' in source
assert 'emf.dir .. "\\\\export\\\\"' in source
assert len(re.findall(r"io\.open\(", source)) == 2
assert not re.search(r"\{\s*players\s*=\s*true", source)
assert set(re.findall(r"emf\.(\w+)\s*\(", source)) <= {
    "item_name", "item_info", "sender", "local_player", "setting", "language", "reply", "command",
}
assert set(re.findall(r"world:(\w+)\s*\(", source)) <= {
    "get", "template", "is_server", "position", "entities",
}
assert set(re.findall(r"os\.(\w+)\s*\(", source)) == {"date"}
print("Static manifest, fixed-folder, private-command, and read-only API checks passed")

lua = shutil.which("lua5.4") or shutil.which("lua")
assert lua, "Install Lua 5.4 to run the contract mocks; static checks alone are not sufficient"
result = subprocess.run(
    [lua, str(ROOT / "tests" / "test_export.lua"), str(ROOT)],
    check=True, capture_output=True, text=True,
)
print(result.stderr, end="")
snapshots = [json.loads(line) for line in result.stdout.splitlines()]
assert len(snapshots) == 3
for snapshot in snapshots:
    assert set(snapshot) == {"version", "game", "exportedAt", "language", "radius", "containers", "diagnostics"}
    assert snapshot["version"] == 1 and snapshot["game"] == "enshrouded"
    assert snapshot["radius"] == 5
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", snapshot["exportedAt"])
    timestamp = datetime.datetime.fromisoformat(snapshot["exportedAt"].replace("Z", "+00:00"))
    assert timestamp == datetime.datetime(2026, 12, 31, 23, 59, 59, tzinfo=datetime.timezone.utc)
    assert isinstance(snapshot["containers"], list)
    ids = [c["id"] for c in snapshot["containers"]]
    assert len(ids) == len(set(ids))
    for container in snapshot["containers"]:
        assert set(container) == {"id", "name", "kind", "items"}
        assert isinstance(container["id"], str) and isinstance(container["name"], str)
        assert container["kind"] in {"backpack", "chest"}
        assert isinstance(container["items"], list)
        for item in container["items"]:
            assert set(item) == {"id", "name", "qty"}
            assert isinstance(item["id"], str) and isinstance(item["name"], str)
            assert type(item["qty"]) is int and item["qty"] > 0

full, empty, known_storage = snapshots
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
assert {key: value["qty"] for key, value in bag.items()} == {"101": 9, "202": 11, "4294967295": 3}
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
