# Export format and upstream API evidence

The inspected upstream revision is [`32f0ac97949101b01be2c93ff3616d604bfa1280`](https://github.com/matenm/emf-enshrouded/tree/32f0ac97949101b01be2c93ff3616d604bfa1280). The exporter uses its documented Lua API, not raw memory access or guessed bindings.

## Snapshot contract

```json
{
	"version": 1,
	"game": "enshrouded",
	"exportedAt": "2026-12-07T12:34:56Z",
	"language": "en_us",
	"radius": 25,
	"containers": [
		{
			"id": "backpack:7",
			"name": "Host backpack and action bar",
			"kind": "backpack",
			"items": [{ "id": "101", "name": "Wood Logs", "qty": 9 }]
		},
		{
			"id": "chest:20",
			"name": "Chest #20 (5.0 m)",
			"kind": "chest",
			"items": []
		}
	]
}
```

The IDs and names above are illustrative. `exportedAt` is an ISO 8601 UTC timestamp from `os.date("!%Y-%m-%dT%H:%M:%SZ")`. `language` is the framework language code or `unknown`. `radius` is the selected radius in world metres. Container names include distance because the fixed format has no separate distance field.

`containers` and every `items` field are JSON arrays, including empty arrays. Each container aggregates positive stack counts by numeric item ID. IDs are strings. The `backpack:` and `chest:` prefixes prevent collisions between kinds. Entity and inventory links are deduplicated within their traversal. Item types retain the game's numeric identity, but IDs and name mappings may change with game updates.

Exporter 0.1.1 also writes an optional `diagnostics` object. It contains the exporter version, unique non-host entity counts (`scanned`, `no_position`, `outside_radius`, `nearby`, `accepted`), rejection counts keyed by first failed check, and `candidates` keyed by rejected nearby inventory-owner entity ID. Candidate values contain `reason`, `distance`, and `placedItem`, not inventory contents. Empty maps encode as `{}`. These fields are diagnostic metadata, not additional containers or item quantities; the planner's version-1 decoder ignores them.

## Read-only inventory traversal

- [`inventory.hpp`, lines 4-6 and 33-48](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/inventory.hpp#L4-L48) describes owner inventories and the linked inventory entities. The SDK reads each `Inventory.slots` stack's item ID and `data.count`, then follows `InventorySetup.linksEntities`.
- [Generated inventory types, lines 12843-12940](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L12843-L12940) define eight inventory slots, sixteen links, parallel `linksCategories`, and `isInitialized`. `InventoryCategory.Generic` is **4**, Equipment is 2, Customization is 1, Currency is 3, and Virtual is 5.
- [Quick Stack's `carried`, lines 33-62](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/quick_stack/qs_glue.h#L33-L62) selects only Generic links for backpack and action bar. The exporter follows that selection instead of the SDK's unrestricted owner traversal. It does not read the player's own `Inventory` component or non-Generic linked inventories.
- [Lua scalar unwrapping and arrays, lines 52-100 and 149-169](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/bindings.cpp#L52-L169) unwrap `HashKey32` and `EntityId` single-scalar structs and use Lua's 1-based array indices. Thus Lua reads `stack.id`, `stack.data.count`, and `setup.linksEntities[i]`, not C++'s `stack.id.value` or `link.id`.

## Conservative placed-chest detection

[Quick Stack's `is_chest`, lines 22-31](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/quick_stack/qs_glue.h#L22-L31) requires initialized inventories and excludes PlayerState, AnimalSaved, DestroyOnLoot, LifeTime, CreateItemLoot, and ActiveNpcState templates. That predicate is too broad for this exporter's scope. [Quick Stack's own README, lines 98-101](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/quick_stack/README.md#L98-L101) explicitly includes crafting stations and feeders as storage.

The exporter adds a positive storage marker and a placement marker, then excludes `Crafting` components and `AnimalTarget` templates as well.

- [`UpgradeStorage` and `UsedItem`, lines 21320-21358](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L21320-L21358) are actual components. `UpgradeStorage` contains size-upgrade and enchant configurations. `UsedItem` has `itemId`.
- [The engine's player UI program description](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/ecs_programs.md#L566) lists `UpgradeStorage` under other-template access. The exporter therefore uses `world:template("UpgradeStorage", id)`, not a guessed runtime-only component lookup.
- [The framework's placed-object checks, lines 43-48 and 102-105](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/core/remove_building.cpp#L43-L105) read `UsedItem.itemId` and reject zero as not placed by a player. The exporter only reads this marker. It never calls removal functions.
- [Loot Magnet's storage exclusions, lines 131-137](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/loot_magnet/sweep_glue.h#L131-L137) also distinguish `UsedItem`, `UpgradeStorage`, and `AnimalTarget` from world loot.

An EMF 0.6.23 diagnostic export supplied during testing confirmed that all 25 nearby placed storage chests lacked `UpgradeStorage`. Their six distinct internal item names all followed `Prop_Storage_<capacity>_T<tier>_<variant>`, for example `Prop_Storage_24_T1_Box_Magic`, `Prop_Storage_40_T3_Box`, and `Prop_Storage_56_T4_Magic`.

Version 0.1.3 replaces the six-name list introduced in 0.1.2 with a family check on `emf.item_info(UsedItem.itemId).name`. The Lua pattern is `^Prop_Storage_%d+_T%d+_[%w_]+$`. Capacities and tiers can have any number of digits; variants can contain letters, digits, and underscores. A size, tier, magic, or cosmetic upgrade that retains this naming convention needs no new entry. This uses internal names, not translations. The `UpgradeStorage` template remains an alternative positive signal.

All exclusions and the initialized-inventory, placement, and radius checks still apply. The tests cover the observed names, synthetic higher-tier/larger-capacity variants, malformed near-matches, and excluded entities with valid storage names. This is still a naming-convention heuristic, not an engine-provided chest classification: unknown naming schemes without the template are rejected as `unrecognized_storage`. Neither every chest tier nor the updated exported quantities have been verified in game. Do not replace the positive check with all `InventorySetup` entities, since that would include stations, collection displays, and living inventories.

## Names, language, commands, and files

- [Lua item and language bindings, lines 349-414](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/bindings.cpp#L349-L414) define `emf.item_info(id).name`, `emf.item_name(id, "game")`, and `emf.language()`. `item_name` returns name plus a localized boolean, or a debug fallback with false. The exporter keeps either usable name and explicitly falls back when the call returns no name. `"game"` requests the actual game-language text even when EMF's own overlay cannot draw it.
- [Lua API version history, lines 82-87](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L82-L87) places JSON in Lua 1.18 and names/language in Lua 1.21, API 29. The manifest requires Lua 1.21 and API 29.
- [Command registration and sender bindings, lines 538-617](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/host.cpp#L538-L617) define the default private command flag and `emf.sender().chat`. Omitting `{players = true}` is not enough because chat admins may still run commands. The exporter explicitly rejects every chat sender, requires a server world, and requires a nonzero local player with PlayerState.
- [JSON documentation, lines 273-291](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L273-L291) and [encoder source, lines 187-201](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/lua_json.cpp#L187-L201) establish that an empty table encodes as `{}`. The exporter explicitly writes the two array boundaries and encodes all scalar/object content through `emf.json.encode`. Encoder errors return `nil, message`, which aborts before the file opens.
- [Own-file documentation, lines 1050-1060](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L1050-L1060) documents `io.open` under `emf.dir`. The exporter uses only `<mod directory>\export\inventory-YYYYMMDDTHHMMSSZ.json`, with the export directory shipped in the package. The UTC timestamp comes from the snapshot's `exportedAt`. Existing files are checked with `io.open(path, "rb")`; collisions get numeric suffixes starting at `-2`, including after a mod reload. Only the chosen new export is opened for writing. No caller-supplied path is accepted.
- [World access and position documentation, lines 910-921](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L910-L921) defines server/client checks, entity enumeration, components, templates, and positions in metres. The exporter uses Euclidean 3D distance and never retains component proxies beyond the callback.
