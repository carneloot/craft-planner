# Export your hosted inventory to Craft Planner

This experimental EMF Lua mod exports your backpack, your action bar, and nearby loaded storage chests to one JSON file. Install it only on the Windows PC that hosts the game. Friends do not need the mod.

The exporter does not move items, change components, request a save, or write game saves. Its only write is its own export file. It rejects chat commands, including commands from chat admins.

**No actual game session has been tested.** First validate the exporter in a disposable local world with a disposable local character. See the checklist below before relying on the quantities.

## Install the mod

1. Back up your saves before installing any framework or mod.
2. Install [EMF](https://github.com/matenm/emf-enshrouded) using its installation instructions for your game build. Use an EMF release with API 29 or later and the `lua` host version 1.21 or later.
3. Copy this directory into `<Enshrouded>\emf\mods\planner_inventory\`. Keep `mod.json`, `main.lua`, and the `export` subdirectory together. The installed folder name is `planner_inventory`, even though this repository calls it `enshrouded-inventory`.
4. Start the game and enable **Craft Planner inventory export** and **lua** in EMF's Mods tab.
5. Host your world. Do not join someone else's world or use a dedicated server for this exporter.

## Create and import a snapshot

1. Stand near the storage chests you want to count. Wait for their area to load.
2. In EMF's Mods tab, set **Export chest radius**. The default is 25 metres, with a range of 1 to 100 metres.
3. Ask friends to stop moving items while you export. Close inventory and crafting screens.
4. Open the host's local EMF console, normally with the key under Esc.
5. Run this command with no arguments:

   ```text
   planner_inventory.export
   ```

6. Check the console's success message. It reports the chest count, radius, and exact output path.
7. Open this file in Craft Planner's inventory importer:

   ```text
   <Enshrouded>\emf\mods\planner_inventory\export\inventory-YYYYMMDDTHHMMSSZ.json
   ```

8. Review the import and manually map names the catalog does not recognize.

The exporter prefers the game's localized item name, then the debug name, then `Item <numeric ID>`. The planner matches English names and translates known debug names with a bundled English lookup. Other localized names, unknown debug names, and items absent from the recipe catalog may need manual mapping.

Each export creates a timestamped file such as `inventory-20261207T034215Z.json`. The timestamp is UTC and matches `exportedAt` inside the file. If that name already exists, the exporter adds `-2`, `-3`, and so on, including after restarting the game. Older exports remain in the folder; choose the exact file named in the success message. The command accepts no output path and no player selector. Nothing uploads automatically.

If the command reports a write failure, do not import that file. A failed write can leave a partial file. If the command reports a read or encoding failure, it has not opened an output file. Check the next success message and the `exportedAt` timestamp before importing.

## Troubleshoot missing chests or unmatched names

Version 0.1.1 adds a `diagnostics` object to the same export file. It records entity scan counts and the first failed check for nearby inventory owners. Rejected candidates include their entity ID, distance, and placed-item name when available, but none of their inventory contents. The planner ignores this extra field. Attach the JSON when reporting missing chests so the scan can be investigated without guessing which filter rejected them.

Version 0.1.2 addressed a confirmed rejection of 25 placed chests in an EMF 0.6.23 diagnostic export. Those chests had no `UpgradeStorage` template. It added a list of six exact internal storage-item names, superseded by the family check below.

Version 0.1.3 replaces that six-name list with the internal storage family `Prop_Storage_<capacity>_T<tier>_<variant>`. Size, tier, magic, and cosmetic upgrades that keep this convention need no new entries. All existing exclusions still apply. This is a naming heuristic, not a guarantee for future or modded items with different names. See API.md for the exact rule and evidence.

If `language` is `unknown` and item names look like `Material_T1_Metal_Scraps`, EMF supplied internal debug names instead of game display names. The planner's bundled lookup translates known names, such as this one to `Metal Scraps`. You can reuse the existing JSON without reinstalling the mod. Items missing from either the lookup or the recipe catalog remain unmapped. Changing the game to English alone does not guarantee that EMF's name lookup works.

## Check the first export in game

Use only a disposable local character and local world for these checks.

- Put 2 logs in your backpack and 7 logs in your action bar. Confirm that the host backpack container has 9 logs.
- Equip a distinct item and put a different item in your bag. Confirm that equipped gear is absent and bag gear is present.
- Place two ordinary storage chests. Put 13 logs in one and 17 stones in the other. Confirm separate chest containers and counts.
- Empty one chest. Confirm that it still appears with `"items": []`.
- Test each chest tier you use, including magic chests and fully upgraded chests. A chest must have either the `UpgradeStorage` template or an internal item name matching the storage family described in API.md. Missing both causes a deliberate omission.
- Put a workstation and an animal feeder beside the chests. Confirm that neither appears.
- Have a friend hold 31 logs beside you. Confirm that the friend's bag is absent.
- Put distinct items in a villager inventory, an animal inventory, a tombstone, and a world loot chest. Confirm that none appears.
- Test a chest just inside and another just outside the radius. Include chests above or below you, since distance is a 3D sphere.
- Walk far enough away to unload a chest, then export again. Confirm that the file does not claim to include unloaded storage.
- Run the command from chat as an admin and as a regular friend. Confirm rejection and no file update.
- Join someone else's hosted world. Confirm rejection and no file update.
- Switch to another game language. Confirm the file's language code and localized item names, or the documented debug-name fallback.
- Compare every exported quantity with the game before and after export. Confirm that exporting changes no item or equipment quantity.

## Limitations

- Only the current host's backpack and action bar are included. Equipment, cosmetic slots, currency, virtual inventories, and every other player's backpack are excluded.
- Only currently loaded entities inside the host-centred radius can appear. This is not a full-world or save-file scan. A larger radius does not load distant chests.
- Chest detection is intentionally narrower than EMF's Quick Stack mod. It requires an initialized inventory, a nonzero `UsedItem.itemId`, and either an `UpgradeStorage` template or an internal item name matching the storage family. It excludes players, NPCs, animals, stations, and temporary loot. See [the API evidence and detection rationale](API.md).
- Coverage of every chest tier is not confirmed. Unknown storage types without `UpgradeStorage` are skipped. Do not broaden the predicate to all `InventorySetup` entities, since that includes stations and living inventories.
- Chest names come from the placed item type, plus the entity ID and current distance. Player-written chest labels are not read.
- Item IDs are stringified numeric game IDs. Container IDs are unique within a snapshot but are session entity IDs, not persistent cross-session chest identities.
- Gear held in the bag or a chest counts as an item. The file does not preserve gear level, perks, durability, or individual stack positions.
- Exports are manual snapshots, not live synchronization. Export again after changing your inventory or switching worlds. Do not add together overlapping snapshots as if they were independent inventories.
- The console is a trusted local interface. EMF's local debug bridge and local command-file mechanisms can also issue console commands if you enable those separately.

## Run the developer checks

Install Python 3 and Lua 5.4, then run these commands from the repository root:

```sh
luac -p mods/enshrouded-inventory/main.lua
luac -p mods/enshrouded-inventory/tests/test_export.lua
python3 mods/enshrouded-inventory/tests/validate.py
```

The checks validate the manifest and fixed export folder, execute the real Lua entry point against read-only mocked components, and parse its output independently with Python. Asymmetric fixtures cover category filtering, duplicate links, exclusions, a 3D radius boundary, empty inventories, names, maximum uint32 IDs, timestamp collisions across mod reloads, observed and synthetic upgraded storage types without upgrade markers, malformed near-matches, and failure paths. The mocks do not prove compatibility with a running game or a specific EMF release.

To uninstall, close the game and remove only `<Enshrouded>\emf\mods\planner_inventory\`. Keep a copy of the JSON snapshots in `export\` first if you need them.
