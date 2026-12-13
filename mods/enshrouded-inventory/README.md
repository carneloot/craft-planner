# Export your hosted inventory to Craft Planner

This experimental EMF Lua mod exports your backpack, your action bar, readable storage chests, and automated workstation storage to one JSON file. Select your main Flame Altar to keep the storage scan at your base instead of following you. Install it only on the Windows PC that hosts the game. Friends do not need the mod.

The exporter does not move items, change components, request a game save, or write game saves. It writes its own export files and saves the selected altar through EMF's separate per-world mod data. It rejects chat commands, including commands from chat admins.

The host has reported successful altar targeting and inventory scanning while far from the base with version 0.5.1. Exact item totals and build-area boundaries still need comparison with the game. First validate the exporter in a disposable local world with a disposable local character. See the checklist below before relying on the quantities.

## Install the mod

1. Back up your saves before installing any framework or mod.
2. Install [EMF](https://github.com/matenm/emf-enshrouded) using its installation instructions for your game build. Use an EMF release with API 29 or later and the `lua` host version 1.21 or later.
3. Copy this directory into `<Enshrouded>\emf\mods\planner_inventory\`. Keep `mod.json`, `main.lua`, `companion.py`, `start-companion.cmd`, and the `export` subdirectory together. The installed folder name is `planner_inventory`, even though this repository calls it `enshrouded-inventory`.
4. Start the game and enable **Craft Planner inventory export** and **lua** in EMF's Mods tab.
5. Host your world. Do not join someone else's world or use a dedicated server for this exporter.

## Choose your main altar base

With version 0.5.0, stand within 100 metres of your main Flame Altar and press **F8**. Choose its **Track Altar at…** button in the EMF window. Coordinates and distance distinguish nearby altars. Change **Choose inventory altar** in the mod's key settings if F8 conflicts with another binding.

EMF remembers the altar's persistent base GUID separately for each world. The scan resolves that altar again on every export and includes supported chests and automated workstation storage inside its build box, regardless of the host's position. Newly discovered containers join live sync automatically. The host backpack and action bar remain optional in the planner; exclude them for base-only counts. Friends' backpacks are exported only when **Include friends' backpacks** is on.

The default is still player-radius mode until you choose an altar. Press F8 and choose **Use player radius instead** to restore it. Changing the source changes the live session; disconnect and review a new browser connection. A missing or abandoned altar stops exports rather than falling back to your current position.

Version 0.5.1 fixes the picker failing with `Altar build-zone size unavailable`. The scan now uses the altar's box-trigger ranges as half-extents. Hosted-game diagnostics reported ranges of 80 metres for a base with a displayed build area of 160 × 160 × 160 metres. Unsupported shapes, nonzero trigger offsets, and missing bounds stop exports rather than guessing an area. Bounds are checked only for the selected altar, not while opening the picker.

**Remote availability can depend on the game session.** Scanning worked while the host was far from the selected base in the reported 0.5.1 test. The mod reads entities exposed by the server world and cannot force an area to load. This test does not establish that every chest remains readable in every loading state. Compare boundary chests with the actual build area before relying on complete base counts. See [the API evidence](API.md#altar-targeting-in-050).

If the picker or boundary scan fails, run `planner_inventory.altars` in the host's local EMF console and attach `emf/emf_core.log` to the report. This read-only command prints live altar IDs, positions, build-zone sizes, box-trigger ranges, offsets, and levels. It does not change your selection or inspect inventory contents.

## Create and import a snapshot

1. Choose your main altar as described above, or stand near the storage chests you want to count in player-radius mode.
2. For player-radius mode, set **Export storage radius (metres)** in EMF's Mods tab. The default is 25 metres, with a range of 1 to 100 metres. A selected altar ignores this radius.
3. Ask friends to stop moving items while you export. Close inventory and crafting screens.
4. Open the host's local EMF console, normally with the key under Esc.
5. Run this command with no arguments:

   ```text
   planner_inventory.export
   ```

6. Wait for the console's success message. Large scans first report `Inventory export started` and finish over subsequent server callbacks. The completion message reports the storage container count, radius, and exact output path. Do not run another export while one is pending.
7. Open this file in Craft Planner's inventory importer:

   ```text
   <Enshrouded>\emf\mods\planner_inventory\export\inventory-YYYYMMDDTHHMMSSZ.json
   ```

8. Review the import and manually map item IDs the catalog does not recognize.

The exporter prefers the game's localized item name, then the debug name, then `Item <numeric ID>`. The planner matches native numeric IDs, independently of these labels, and displays names from its bundled catalog. Unknown IDs and items absent from the recipe catalog may need manual mapping.

Each export creates a timestamped file such as `inventory-20261207T034215Z.json`. The timestamp is UTC and matches `exportedAt` inside the file. If that name already exists, the exporter adds `-2`, `-3`, and so on, including after restarting the game. Older exports remain in the folder; choose the exact file named in the success message. The command accepts no output path and no player selector. Nothing uploads automatically.

If the command reports a write failure, do not import that file. A failed write can leave a partial file. If the command reports a read or encoding failure, it has not opened an output file. Check the next success message and the `exportedAt` timestamp before importing.

### Recover from a scan timeout

Version 0.5.2 splits both the altar lookup and inventory scan across server callbacks instead of scanning the whole world at once. Each batch stops at 1,024 entities or a checked 5 ms CPU-time budget. The mod publishes only completed scans. A world, selected source, host, or radius change cancels a pending scan. Manual exports take priority over live scans.

Version 0.5.3 applies the same budget to the F8 picker and `planner_inventory.altars`. Only one picker, diagnostic scan, or manual export runs at a time; these operations take priority over live scans. Selection checks the chosen altar directly instead of rescanning every entity. A picker from an earlier world or source cannot change the current selection. Ordinary errors, including selection-save and error-reporting failures, no longer escape these callbacks. Losing the host or selected altar during a scan cancels publication. Correct the problem and retry the command; live export retries at its configured interval.

Version 0.5.4 fixes a backpack export that stopped after its first three rows. An equipped backpack's extra rows sit behind the game's Virtual inventory links, which earlier versions skipped. The exporter now follows those links, as the game does, and still reads only their Generic inventories. `diagnostics.hostLinks` lists the host's linked inventory entities with their category and parent, without item contents.

To update a paused script without closing the game, replace the installed `main.lua` and `mod.json` with the current version. Keep the `export` folder and its generation file. EMF reloads changed Lua files automatically. Run `lua.status` to confirm that `planner_inventory` is running. The browser resumes automatically when the game process, world, base, and transport still match. `lua.reload` checks for changed files; it does not force an unchanged paused script to restart.

Scans now read containers over multiple callbacks, not at one instant. Avoid moving items during a manual scan. The UTC timestamp records when the scan started, so a long scan cannot make old readings look fresh. Live counts can expire while a slow scan finishes. Individual framework calls, JSON encoding, and file writes still run synchronously; the batch budget cannot interrupt a single slow native call.

## Keep inventory counts live

Version 0.3.0 supports two live transports. **Live inventory export** is the master switch and is off by default. **Live transport** defaults to `folder`. Both modes use the same read-only inventory scan while you host. In version 0.3.1, **Live sync interval (seconds)** sets the scan interval from 1 to 60 whole seconds, default 2. The browser follows that setting, with no second interval to configure. The mod never starts a process. API mode needs a companion that you start yourself.

### Connect through the planner link

Version 0.6.0 adds a third transport, `link`, used with the `planner_link` DLL mod shipped in the same download. Copy `planner_link` beside `planner_inventory` in `<Enshrouded>\emf\mods\` and enable it. Host your world and open **Set up live sync** in Craft Planner: the page finds the game, and connecting switches **Live inventory export** on with the `link` transport. No folder, Python, or token is needed. Allow local network access if the browser asks.

In link mode the mod writes `export\inventory-link.json`, which `planner_link` sends to the page. Every link snapshot lists the active altars the scan found, nearest first, with their distance from you. The page can send two commands, which `planner_link` writes to `export\link-command.txt` and this mod reads once a second and then deletes:

- `sync` starts the next scan now instead of waiting for the interval.
- `altar <id>` selects an altar from the last scan, as the F8 picker does; `altar nearby` returns to player-radius mode. The choice is saved for the world. Unknown altars, abandoned altars, and other text are refused and logged.

`planner_link` also shows what the plan still needs to gather on your screen and removes it when the page closes. Its settings switch the list off or move it. Its DLL has not yet been tested in a running game.

### Connect through the export folder

1. In EMF's Mods tab, enable **Live inventory export**.
2. Leave **Live transport** set to `folder`.
3. Host your world. Choose your main altar with F8, or stand near your storage in player-radius mode.
4. In Craft Planner, click **Set up live sync** and choose the installed mod's `export` folder. Use desktop Chrome or Edge with folder access support.
5. Press **OK**. All readable storage joins automatically. Your backpack is included and can be turned off after connecting. Item matching is optional; unmapped items are skipped.

Folder mode needs no companion or Python installation. The browser reads `export\inventory-live.json` and asks for folder permission. Grant access only to this export folder, not your saves or the whole game directory.

### Connect through the companion API

1. Install Python 3 from [python.org](https://www.python.org/downloads/windows/) on the host PC. Enable its launcher or PATH option during installation. No DLL, compiler, build step, or Python package installation is needed.
2. In EMF's Mods tab, enable **Live inventory export** and set **Live transport** to `api`.
3. Host your world. Choose your main altar with F8, or stand near your storage in player-radius mode.
4. Double-click `start-companion.cmd` inside the installed `planner_inventory` folder. Keep its console window open beside the game.
5. In Craft Planner, choose the companion API connection. Paste the pairing token printed in that local console into the token field. The default endpoint is `http://127.0.0.1:43189/v1/inventory`.
6. If the browser asks for local-network or nearby-device access for Craft Planner, allow it for this site. This permission lets the browser contact the loopback companion. It does not grant access to your save files.
7. Press **OK** to sync all readable containers. Use **Item matches (optional)** before connecting if you need to map an unknown item.

The companion reads only `export\inventory-api.json` beside its own installed script, regardless of the console's working directory. It listens only on IPv4 loopback, never on your LAN. Keep the token private. Do not put it in a URL, screenshot, bug report, or command-line argument. Each companion launch creates a new token, so paste the new token after a restart. Nothing sends inventory to a remote inventory server.

To start from a console instead, run:

```bat
py -3 "C:\path\to\Enshrouded\emf\mods\planner_inventory\companion.py"
```

If another program uses port 43189, add `--port 43190` and use that port in the planner. For local website development, add an exact website origin, for example `--origin http://localhost:5173`. The production origin `https://craft.carneloot.com` is always allowed. Origins have no path or trailing slash. An extra origin does not bypass token authentication. The launcher forwards these options too.

Press Ctrl+C in the companion console to stop it. The launcher then waits for a key before closing. If Python is missing, install Python 3 and reopen the launcher. If the browser blocks loopback requests or does not offer a local-network permission, use folder mode in a compatible browser or import a manual export. Do not disable browser security, expose the companion through a tunnel, or open a firewall port.

### Review live counts and mode changes

The mod starts a scan on its first eligible server callback and overwrites the selected mode's file only when that scan completes. It waits the configured interval in wall-clock seconds after completion before starting another scan. It writes heartbeats even when counts have not changed. Changing the interval starts a fresh scan without changing the session. The browser adopts the new interval on its next poll, which can still wait for the old interval. Failed reads retry after two seconds. The selected altar or player radius applies to live and manual exports. The private `planner_inventory.export` command still creates a separate timestamped snapshot and never overwrites an older manual export.

On the first tick after a Lua load or an effective mode change, the mod replaces **both** live JSON files with `{"disabled":true}` before publishing another heartbeat. This includes disabling live export. This invalid document prevents a recently written other-mode file from remaining usable. A failure to clear either file blocks publication in the new mode and retries after two seconds. A locked old file can remain readable until it expires, but the mod never publishes a new-mode heartbeat while that clear has failed. Closing the game without another tick cannot clear files; the last heartbeat expires after three configured intervals, with a minimum of 10 seconds.

Both consumers must reject tombstones, malformed or partial files, wrong transport metadata, snapshots older than the expiry limit, and snapshots more than 5 seconds in the future. A 60-second interval gives an expiry limit of 180 seconds. Missing interval metadata from an older mod uses the 2-second default. Mode changes are not a fallback mechanism. Folder mode never reads `inventory-api.json`, and the companion never reads `inventory-live.json`. See [the full API contract](API.md#companion-http-api-in-030).

Each live snapshot has a session string and a sequence number. A mod reload changes the session string and resets the sequence. The browser resumes automatically only when it recognizes a newer reload in the same game process, world, base, and transport. Backpack preferences and item matches stay unchanged. Unknown session formats, older reloads, and actual world or source changes require reconnecting.

Each fresh export replaces the browser's item counts and container list. New, replaced, and returning containers join automatically. Removed or unloaded containers leave the totals without pausing sync or retaining cached quantities. Counts can temporarily drop when storage unloads. Player-radius mode can lose containers when you walk away; altar mode does not filter by your distance. Neither mode can read unloaded inventories. These are readable snapshots, not a transaction with crafting or item movement.

The browser keeps its last valid counts during a partial write or a temporary Windows file lock and retries. Stale exports pause updates until fresh data returns. Changing the source or game session still requires reconnecting.

To stop writing heartbeats, turn off **Live inventory export** or close the game. Stop the companion separately if you started it. Manual exports remain available.

The mod also maintains `export\inventory-live-generation.txt` to distinguish reloads even within the same second. Keep that file with the installed mod. A corrupt or inaccessible generation file stops live export without stopping manual export. To reset a corrupt generation file, first disconnect the browser, stop the companion, and close the game completely. Then delete `inventory-live-generation.txt`, `inventory-live.json`, and `inventory-api.json`, restart the game, and review a new connection. Do not reset the generation while the same game process is running.

Live failures appear in EMF's log as `Live inventory export failed`. Identical repeated failures are logged once until a successful heartbeat. Check folder permissions and disk space. A failed live write can leave partial JSON until the next successful attempt.

## Sync workstation storage and production states

Version 0.4.0 includes placed automated workstations with initialized storage, `Crafting`, and `FactoryStation`. The same altar or radius, interval, transport, and selection rules apply as for chests. Ordinary workbenches without automated production are not included.

To upgrade, disconnect live sync and close the companion before replacing the mod files. Keep `export/inventory-live-generation.txt`. Restart the companion if you use API mode, then reconnect and review the newly available workstation containers.

Altar mode includes all supported workstations in the base. In radius mode, select each workstation whose stored items you want to count. Its input and output inventories contribute actual stored quantities, including completed output that you have not collected. Duplicate links within a container count once. The exporter does not reserve ingredients, add expected output, or move items. Ingredients already consumed by the game are no longer owned. A running batch contributes nothing until its output appears in storage.

While connected, the Inventory panel lists each selected workstation as **Idle**, **Missing materials**, **Paused**, **Stopped**, **Crafting**, or **Output full**. The gather section also shows how many selected workstations are crafting. A paused sync labels the displayed states as last known, rather than claiming production is still active.

Running and paused stations can include the game's numeric recipe ID. The browser resolves known IDs to English output names with a bundled game catalog. Inventory labels each named output as **In this plan** or **Not in this plan**. Matching Graph and Steps cards show a separate striped activity bar labeled **Crafting** or **Paused**. This bar indicates activity, not a measured completion percentage, and never changes the owned-quantity bar. Steps cards and open graph cards list the stations, including multiple stations crafting the same item. Plan edits update these matches without reconnecting. Matching uses the output item, not the exact wiki recipe or station variant. Unknown IDs stay visible in Inventory and do not match a plan item.

When sync pauses, the plan labels activity as last known. Disconnecting clears workstation activity but retains stored item counts. EMF's inspected Lua API exposes no suitable elapsed game clock, so remaining time is unavailable. The exporter never infers the active recipe from leftover inputs, stored output, or `nextRecipe`.

Version 0.4.1 distinguishes owned stock from crafting-accessible stock during live sync. Items in the host backpack or chests with the game's crafting-stock marker count as accessible. Normal chests and workstation storage still count as owned, but Graph and Steps cards show **Collect from storage** when you have enough in total and need to collect some first. Open a graph card or view Steps to see the quantities and source containers. The warning clears after you move enough stock into your backpack or a crafting-stock chest. It does not guarantee that a specific workstation can pull from those chests or check base boundaries.

Upgrade the mod to 0.4.1 for magic-chest detection. Older exports lack the access marker, so their chests conservatively require collection. Manual inventory counts have no container-access information. A paused connection labels collection warnings as last known.

Workstation detection and quantities have automated mock coverage but still need validation in your hosted game. Check the input and output counts, all production states you use, and unloading behavior before relying on them.

## Sync world flame strength

Version 0.4.2 exports world flame strength in `diagnostics.serverProgress`. Live sync and confirmed manual imports use this reading to mark all catalogued Flame levels through your current strength as achieved. Manual imports show these changes in the replacement review. No mod update beyond 0.4.2 is needed. The reading does not depend on your selected containers or the **Include backpack** toggle.

Missing, zero, or conflicting readings preserve the last known Flame progress. Flame strength and an altar's build-area upgrade are different progressions, so `Altar Level N` entries remain manual.

## Troubleshoot missing chests or unmatched items

Version 0.1.1 adds a `diagnostics` object to the same export file. It records entity scan counts and the first failed check for nearby inventory owners. Rejected candidates include their entity ID, distance, and placed-item name when available, but none of their inventory contents. The planner ignores storage-scan diagnostics. Attach the JSON when reporting missing chests so the scan can be investigated without guessing which filter rejected them.

Version 0.1.2 addressed a confirmed rejection of 25 placed chests in an EMF 0.6.23 diagnostic export. Those chests had no `UpgradeStorage` template. It added a list of six exact internal storage-item names, superseded by the family check below.

Version 0.1.3 replaces that six-name list with the internal storage family `Prop_Storage_<capacity>_T<tier>_<variant>`. Size, tier, magic, and cosmetic upgrades that keep this convention need no new entries. All existing exclusions still apply. This is a naming heuristic, not a guarantee for future or modded items with different names. See API.md for the exact rule and evidence.

If `language` is `unknown` and item names look like `Material_T1_Metal_Scraps`, EMF supplied internal debug names instead of game display names. The planner uses the numeric item ID to match the item and look up its display name, such as `Metal Scraps`. You can reuse the existing JSON without reinstalling the mod. IDs absent from the planner's recipes remain unmapped. Changing the game to English is not necessary for ID matching.

## Check the first export in game

Use only a disposable local character and local world for these checks.

- Put 2 logs in your backpack and 7 logs in your action bar. Confirm that the host backpack container has 9 logs.
- Equip a distinct item and put a different item in your bag. Confirm that equipped gear is absent and bag gear is present.
- Place two ordinary storage chests. Put 13 logs in one and 17 stones in the other. Confirm separate chest containers and counts.
- Empty one chest. Confirm that it still appears with `"items": []`.
- Test each chest tier you use, including magic chests and fully upgraded chests. A chest must have either the `UpgradeStorage` template or an internal item name matching the storage family described in API.md. Missing both causes a deliberate omission.
- Put an automated workstation and an animal feeder beside the chests. Confirm that the workstation appears separately and that the feeder does not.
- Put distinct quantities in the workstation's input and output slots. Compare each exported quantity, including uncollected finished output, with the game. Start a craft and confirm that consumed inputs disappear without counting unfinished output.
- Pause, stop, and resume production. Exhaust ingredients and fill the output slots. Confirm the corresponding state in Inventory. A configured recipe without an active batch must not say Crafting.
- Have a friend hold 31 logs beside you. Confirm that the friend's bag is absent with **Include friends' backpacks** off. Turn it on and confirm a container named after the friend with 31 logs, also when they stand 2 km away, and no equipped gear. Have them log off and confirm that the container leaves the next snapshot.
- Put distinct items in a villager inventory, an animal inventory, a tombstone, and a world loot chest. Confirm that none appears.
- Test a chest just inside and another just outside the radius. Include chests above or below you, since distance is a 3D sphere.
- Press F8 near an altar and choose it. Check distinct chests at the centre, corners, and each face of its actual build area, plus chests just outside. Include vertical boundaries and repeat after a build-area upgrade.
- Walk or teleport at least 2 km away. Have a friend transfer items at the base, then have everyone leave it. Check fresh timestamps and exact quantities in both cases. Storage absent from a fresh export must leave the totals without retaining cached quantities. An entirely unreadable altar must stop exports, never follow you.
- Add a chest and an automated workstation while base sync is connected. Confirm that both join the totals automatically. Remove or replace a container and confirm that the next fresh export updates the totals without reconnecting.
- Reload the mod and confirm that browser sync resumes automatically for the same world and altar, even with a reset sequence. Reload the world and confirm that reconnecting is required. Load a different world and confirm that its selection is independent. Change or abandon the selected altar and confirm that the existing browser connection cannot silently adopt another base.
- Walk far enough away to unload a chest, then export again. Confirm that the file does not claim to include unloaded storage.
- Run the command from chat as an admin and as a regular friend. Confirm rejection and no file update.
- Join someone else's hosted world. Confirm rejection and no file update.
- Switch to another game language. Confirm the file's language code and localized item names, or the documented debug-name fallback.
- Compare every exported quantity with the game before and after export. Confirm that exporting changes no item or equipment quantity.
- Enable live export and leave counts unchanged. Confirm that `inventory-live.json` receives a fresh timestamp and increasing sequence at the configured interval. Change the interval between 1 and 60 seconds while connected and confirm that counts continue updating without a reconnect.
- Switch **Live transport** to `api`. Confirm that `inventory-live.json` becomes `{"disabled":true}` before `inventory-api.json` receives a heartbeat. Start the companion, pair it, and compare its counts with folder mode.
- Switch back to `folder` within 10 seconds. Confirm that the companion reports unavailable instead of returning its previous fresh API snapshot. Disable live export and confirm that both live files become tombstones on the next tick.
- Move items between the selected containers. Confirm that the browser replaces counts rather than adding repeated snapshots together.
- Walk out of range of a chest and confirm that its contents leave the totals. Return and confirm that they reappear automatically. Reload the mod or switch worlds and confirm that the changed session requires reconnecting.
- Disable live export, quit the world, and join someone else's world. Confirm that no fresh live heartbeat appears and that stale browser counts freeze.

## Limitations

- The host's backpack and action bar are included, including the extra rows of an equipped backpack. Other players' bags and action bars are included only with **Include friends' backpacks** (0.7.0), only while they are connected, and are not crafting stock for the host. Reading them from the server world follows EMF's Quick Stack mod, but has not been checked in a live game. Equipment, cosmetic slots, and currency are excluded for everyone.
- Only readable entities in the selected altar's build box or the host-centred radius can appear. This is not a save-file scan. Selecting an altar does not force its entities to load. Remote readability and the build-box interpretation still need runtime validation.
- Chest detection is intentionally narrower than EMF's Quick Stack mod. It requires an initialized inventory, a nonzero `UsedItem.itemId`, and either an `UpgradeStorage` template or an internal item name matching the storage family. It excludes players, NPCs, animals, stations, and temporary loot. See [the API evidence and detection rationale](API.md).
- Coverage of every chest tier is not confirmed. Unknown storage types without `UpgradeStorage` are skipped. Do not broaden the predicate to all `InventorySetup` entities, since that includes stations and living inventories.
- Chest and workstation names come from the placed item type, plus the entity ID and current distance. Player-written labels are not read.
- Item IDs are stringified numeric game IDs. Container IDs are unique within a snapshot but are session entity IDs, not persistent cross-session chest identities.
- Gear held in the bag or a chest counts as an item. The file does not preserve gear level, perks, durability, or individual stack positions.
- Manual exports remain snapshots. Optional live export polls loaded inventories at the configured interval, not after each item change. Do not add together overlapping snapshots as if they were independent inventories.
- The console is a trusted local interface. EMF's local debug bridge and local command-file mechanisms can also issue console commands if you enable those separately.

## Run the developer checks

Install Python 3 and Lua 5.4, then run these commands from the repository root:

```sh
luac -p mods/enshrouded-inventory/main.lua
luac -p mods/enshrouded-inventory/tests/test_export.lua
python3 mods/enshrouded-inventory/tests/validate.py
python3 mods/planner-link/tests/test_link.py
```

`test_link.py` needs a C++17 compiler (`g++`). It builds the planner link's server natively and checks it over real sockets: the WebSocket handshake against RFC 6455's example key, rejected origins and hosts, snapshot pushes and partial writes, command validation and handoff, the HUD list's limits, and the connection limit. The Windows DLL itself, its EMF calls, and the browser's local network prompt are not exercised.

The checks validate the manifest and fixed export folder, execute the real Lua entry point against read-only mocked components, and parse its output independently with Python. Asymmetric fixtures cover category filtering, duplicate links, exclusions, a 3D radius boundary, empty inventories, names, maximum uint32 IDs, timestamp collisions across mod reloads, observed and synthetic upgraded storage types without upgrade markers, malformed near-matches, and failure paths. Altar checks cover the F8 picker, a host 2 km away, an asymmetric build box, new containers, per-world persistence, entity renumbering, abandoned altars, missing inventories, source changes, and failed selection saves. Live checks cover the disabled default, unchanged-count heartbeats, throttled world reads and retries, disappearing containers, world changes, reloads at the same timestamp, shutdown, clock rollback, corrupt generation state, transport changes, recovery after encoding or file failures, and the planner link's altar list, `sync`, altar choices, and refused commands.

`validate.py` also runs `tests/test_companion.py`. These tests copy the companion to a disposable installed folder and launch its actual CLI on an ephemeral loopback port. Real HTTP requests cover authentication, exact origins, rebinding Host rejection, preflight, methods, paths, size limits, stale and partial data, disabled and wrong transport, recovery, token rotation, idle sockets, and shutdown. No game, browser permission, or Windows launcher behavior is verified by these tests.

To uninstall, close the game and remove only `<Enshrouded>\emf\mods\planner_inventory\`. Keep a copy of the JSON snapshots in `export\` first if you need them.
