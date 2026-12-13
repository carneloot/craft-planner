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

The IDs and names above are illustrative. `exportedAt` is an ISO 8601 UTC timestamp from `os.date("!%Y-%m-%dT%H:%M:%SZ")`. `language` is the framework language code or `unknown`. `radius` is the configured player radius in world metres; it does not constrain altar-mode snapshots. Container names include distance from the scan centre.

`containers` and every `items` field are JSON arrays, including empty arrays. Each container aggregates positive stack counts by numeric item ID. IDs are strings. The `backpack:` and `chest:` prefixes prevent collisions between kinds. Entity and inventory links are deduplicated within their traversal. Item types retain the game's numeric identity, but IDs and name mappings may change with game updates.

Exporter 0.1.1 also writes an optional `diagnostics` object. It contains the exporter version, unique non-host entity counts (`scanned`, `no_position`, `outside_radius`, `nearby`, `accepted`), rejection counts keyed by first failed check, and `candidates` keyed by rejected nearby inventory-owner entity ID. Candidate values contain `reason`, `distance`, and `placedItem`, not inventory contents. Empty maps encode as `{}`. These fields are diagnostic metadata, not additional containers or item quantities; the planner's version-1 decoder ignores them.

## Friends' backpacks in 0.7.0

With the `friend_backpacks` setting on, every other entity with `PlayerState` in the server world adds a `backpack` container with `"friend": true` and `craftingAccessible: false`. Its ID is `backpack:<entity>`, and its name is the character name, else the platform name, else `Player #<entity>`, followed by "'s backpack and action bar". Names are labels, not identities. The traversal is the host's: Generic links, with Virtual links expanded, never the player's own `Inventory` or equipment. Position is ignored. A player without an initialized `InventorySetup`, or with an unreadable linked inventory, is skipped for that scan rather than aborting it. Players never become storage candidates, so diagnostics do not count them as scanned.

The companion accepts `friend` only as `true` on a backpack. The browser counts friends' stacks as owned but lists them under stored sources, never as accessible crafting stock. Its **Include backpack** toggle applies to the host's bag only.

The pinned [Quick Stack README](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/quick_stack/README.md) reads carried items for every player on the host, including players without EMF. `world:character_name` (Lua 1.22) and `world:name` are optional: calls run under `pcall`, so the manifest still requires only Lua 1.21.

## Altar targeting in 0.5.0

Version-1 snapshots optionally include `base`. Its required `id` is the persistent altar GUID and `name` is a coordinate label. The exporter also supplies diagnostic `x`, `y`, `z` and `size: {x, y, z}` values. The browser validates and retains `id` and `name`; the companion validates those fields and passes the original snapshot through unchanged. Older snapshots without `base` keep player-radius semantics.

F8 opens an EMF window listing active altars within 100 metres of the host, sorted by distance. Selecting a button re-resolves its GUID and saves `altar:<GUID>\n` through `emf.save_world_data`. Choosing player-radius mode saves empty text. The selection changes only after a successful save. `emf.on_world_data` restores it for each world; invalid saved text blocks exports until the user chooses again. Only the GUID persists across worlds. Pending scans retain plain entity IDs within the same session, never ECS proxies.

Each scan searches the server world's entities for the saved GUID and rejects an unavailable or abandoned altar. It never falls back to the host radius. From 0.5.1, the spatial predicate is an inclusive axis-aligned box centred at the altar position, with half-extents from `TriggerShape.rangeX`, `rangeY`, and `rangeZ`. The exported `base.size` contains twice these ranges, preserving full axis lengths in the snapshot. The configured radius remains present for older consumers but is ignored by base-mode filtering. The host backpack remains a separate container regardless of its distance from the altar. Chests and automated workstations use the same detection and inventory traversal as radius mode.

Hosted-game diagnostics on 2026-12-07 showed zero `buildZoneSize` on all 14 base entities. All had `TriggerShape.shape = 1`, the SDK's Box variant, and zero local and world offsets. The level-4 main altar reported trigger ranges `(80, 80, 80)` and the user confirmed its displayed build area was 160 × 160 × 160 metres. Other levels reported ranges of 20, 40, and 60 metres. This evidence replaces 0.5.0's incorrect reliance on `buildZoneSize`. Missing or non-box triggers, invalid ranges, and nonzero offsets stop the selected-base scan. Listing and selecting altars does not require readable bounds on every base.

After installing 0.5.1, the host reported successful altar targeting and scanning while far from the base. Exact distance, chest-by-chest totals, and whether other players were present were not recorded. This validates the reported session, not every loading state. Runtime comparisons at corners, each face, and after altar upgrades are still required. This mod does not force-load chunks or read game saves. Missing linked inventories abort the scan before publishing a fresh snapshot. The host-local `planner_inventory.altars` command reads live base and trigger fields without inventory reads, file writes, or selection changes.

Live sync includes all supported containers in each accepted snapshot, in both altar and player-radius modes. The backpack is included by default and can be toggled after connecting. Each fresh snapshot replaces the container list and absolute item counts without cached quantities from missing storage. New, replaced, and returning containers join automatically; missing containers leave the totals without pausing sync. Unloaded storage can temporarily reduce counts. Switching sources increments a generation appended to `live.session`, so connected clients must reconnect. The browser independently checks `base.id` as well. Item mappings and room publishing still consume ordinary absolute inventory totals; no game handles or local connection credentials are needed by room clients.

### Batched scans in 0.5.2

Manual and live exports use the same resumable scan. Altar lookup and entity traversal share a per-callback limit of 1,024 entity iterations, with a 5 ms CPU-time check before each iteration. A coroutine yields only between entities, after all component reads for the previous entity have finished. Its world reference is cleared before yielding and replaced by the next server callback's world. Linked inventories are read within the owner's iteration. Completed container records contain copied scalar values and ordinary Lua tables.

Each resume checks the game token, world session, selection generation, host ID, and radius. A mismatch cancels the scan without publishing it. Live transport changes, disabling live export, interval changes, and backward wall-clock adjustments also discard a pending live scan. Manual scans take priority, so a server tick never advances both scans. Large manual exports acknowledge that they started and report completion or failure through `emf.log`; a second manual request is rejected while one is pending.

In 0.5.3, the F8 picker and altar diagnostics share this budget and run as foreground operations alongside manual exports. Only one foreground operation can run at a time, and a pending foreground operation takes priority over live scanning. The picker retains plain entity IDs and validates the chosen entity's altar GUID directly when clicked. It rejects a click after a game token, world session, or selection-generation change. Each resumed task also checks that the host still has `PlayerState`; snapshots recheck the selected altar's GUID and abandoned state before publication. Callback guards protect both work and error reporting, so an ordinary failure cannot escape through a failing logger. EMF deliberately rethrows watchdog timeouts even through protected calls; these guards cannot recover a mod already paused by the watchdog.

Only a completed snapshot is encoded and published. `exportedAt` records the scan's start time, including time spent finding its altar, so slow scans do not refresh old data's apparent age. Counts read in different callbacks are not a transaction: item transfers, crafting, and entity loading can change the world during a scan. The player-radius centre and selected altar bounds are captured for that scan. Framework entity enumeration, one owner's inventory traversal, JSON encoding, sorting, and file I/O remain synchronous. The batch limits cannot interrupt a slow native call or guarantee a wall-clock duration below EMF's 250 ms watchdog on every machine.

Evidence at the pinned upstream revision:

- [`BaseIdComponent`](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L3481-L3498) defines `baseId` as a GUID, `buildZoneSize` as float3, and `wasAbandoned` as a boolean.
- [Lua callbacks, windows, and per-world storage](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md) document `on_key`, `window`, `window_close`, `on_world_data`, and the boolean result of `save_world_data`. These APIs predate the existing Lua 1.21 minimum. Per-world mod data is a separate EMF sidecar, not a game save.
- [Quick Stack's mark persistence](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/quick_stack/README.md#L41-L46) accounts for places far from players being unloaded. The [remote-village runtime checklist](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/engine_parts/re_villages.md#L166-L176) explicitly leaves reading a chest 1–2 km away untested. No public inventory force-load API was found in the inspected Lua bindings.

## Workstation containers in 0.4.0

Version 1 also accepts `kind: "workstation"` with a required `workstation` object. Backpack and chest containers have no `workstation` field. Older snapshots without workstation containers remain valid. Both the browser and companion validate the new fields.

```json
{
	"id": "workstation:30",
	"name": "Charcoal Kiln #30 (4.0 m)",
	"kind": "workstation",
	"items": [{ "id": "202", "name": "Charcoal", "qty": 13 }],
	"workstation": { "state": "running", "recipeId": "12345" }
}
```

The IDs and quantities above are illustrative. `state` is one of `idle`, `missing-materials`, `paused`, `stopped`, `running`, or `output-full`, mapped from engine states 0 through 5. `recipeId` is optional and contains the stringified `runningRecipe` only for running or paused production with a nonzero recipe. A configured `nextRecipe` is never evidence of an active batch. Unknown engine states abort the snapshot before a file opens.

Workstations require initialized `InventorySetup`, `Crafting`, `FactoryStation`, and a nonzero placed `UsedItem.itemId`. The player, NPC, animal, and temporary-loot exclusions still apply. The workstation branch runs before the chest-only positive marker check, so a station needs no `UpgradeStorage` or chest item-family name. Non-automated crafting stations remain excluded.

Storage traversal reads the owner's `Inventory`, when present, and each linked inventory, deduplicated within the container. Only actual stored stacks enter `items`. No predicted outputs, production queue quantities, or consumed ingredients are added. A station absent from a fresh snapshot leaves both inventory totals and workstation status. Workstation status remains transient browser state and is not persisted in saved plans.

Evidence from the pinned upstream revision:

- [`components.hpp`, FactoryStation](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L10800-L10843) defines the six numeric states, `runningRecipe`, `nextRecipe`, `recipeStart`, and `recipePauseDuration`.
- [`inventory_crafting.md`, recipe and station pipeline](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/engine_parts/inventory_crafting.md#L150-L212) distinguishes the recipe registry, automated production, and instantaneous crafting events.
- [`ecs_programs.md`, factory programs](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/ecs_programs.md#L277-L279) records the production programs' access to `Crafting`, `FactoryStation`, `Inventory`, and `InventorySetup`.
- [`lua.md`, public bindings](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md) and `src/lua_host/bindings.cpp` provide no recipe-registry lookup or elapsed simulation clock. `recipeStart` is not a Unix timestamp and must not be subtracted from `os.time()`.

The engine recipe ID is not the planner's wiki recipe ID. The browser's optional `GameData.recipeOutputs` lookup maps decimal engine IDs to English output names from a pinned Kiln catalog for game build `1287369`. `bun run import:enshrouded-names` generates this lookup alongside `itemNames`. Recipes without a single named output are omitted. Output names use the planner's spelling when an exact case-insensitive match exists. Unknown IDs do not produce a name or a plan match.

Only selected running or paused batches with a known output can match a plan item. The match identifies the output item, not the exact wiki recipe, ingredient choice, or workstation variant. When that output has one planner recipe, each workstation covers one active batch without requiring its consumed ingredients again. Loaded ingredients still supply future batches normally. Unfinished output never enters owned inventory. A paused or disconnected sync connection removes active-batch credit and marks activity as last known. Pausing production itself retains the active batch. Disconnecting live sync clears workstation observations. No countdown is provided.

Live game validation of station traversal is still required. Mock fixtures establish serialization, state mapping, exclusions, and quantity arithmetic, not coverage of every in-game station.

## Crafting access in 0.4.1

Each exported container includes `craftingAccessible`, a boolean. The host backpack is `true`. A chest is `true` only when `world:template("InventoryCraftingStock", id)` exists. Normal chests and workstation storage are `false`. The marker describes the container's crafting-stock capability, not whether a particular station can consume from it. Base boundaries and recipe-specific storage rules are not checked.

The pinned upstream [`InventoryCraftingStock` definition](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L12884-L12893) and [inventory reference](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/engine_parts/inventory_crafting.md#L70) identify base crafting stock. Its `canReceiveAreaDeposit` field and the dynamic deposit override govern deposits, not crafting access. The exporter does not use those flags to classify stock or infer access from localized chest names.

The field is optional for older exports. The browser treats an older chest without the marker as requiring collection, rather than assuming automatic access. Upgrade the mod for magic-chest classification. Both consumers reject a non-boolean marker.

Live sync retains total ownership and, separately, accessible counts and storage sources for selected, matched items. Graph and Steps cards show **Collect from storage** when total stock covers the item's demand or all planned recipe batches, but accessible stock does not. Details identify quantities to collect and the containers holding them. An actual item shortage does not claim collection alone is sufficient. Moving stock into the backpack or a crafting-stock chest clears the warning without changing total ownership. Paused sync labels warnings as last known, and disconnecting clears this transient access information. Manual inventory counts do not infer container access.

## World flame diagnostics in 0.4.2

`diagnostics.serverProgress` records each readable `NetworkServerProgress`, keyed by entity ID. Each entry contains the raw `level`, `currentAltarCount`, and `currentHighestAltarLevel` numbers. The scan includes the host and entities outside the storage radius or without a position. When no component is found, the map is `{}`. Missing readings do not imply flame strength zero.

The pinned upstream [component definition](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L15868-L15888) exposes these fields. Its [world progression notes](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/engine_parts/world_building_daytime.md#L208) distinguish world flame strength from local altar upgrades. A host export on 2026-12-07 contained entity `1024` with `level: 9`, matching the user's displayed flame strength of 9. That sample also had `currentHighestAltarLevel: 4`, which is not flame strength.

During live sync and confirmed manual imports, the browser uses `level` directly when all readings agree on one positive integer. It replaces saved Flame entries with quantity 1 for each catalogued `Flame Level N` through that strength. This includes previous levels so plans do not ask for completed upgrades. Missing, empty, zero, or conflicting readings retain existing Flame progress. The reading is independent of selected containers and backpack inclusion. Altar entries remain unchanged. Manual imports show Flame changes in the replacement review and apply them only after confirmation. Both folder and companion API transports use this contract; mod 0.4.2 needs no update.

## Live snapshots in 0.3.0

The `live_export` boolean setting defaults to false and enables either live transport. The `live_transport` select setting has string values `folder` and `api`, with `folder` as the default. Folder mode writes only `export/inventory-live.json` heartbeats. API mode writes only `export/inventory-api.json` heartbeats. Both use the same version-1 snapshot contract and add this object:

```json
{
	"live": {
		"session": "<emf.session_token()>:<emf.session()>:<reload generation>:<transport>:<transport generation>:source:<source generation>",
		"sequence": 0,
		"transport": "folder",
		"intervalSeconds": 2
	}
}
```

`session` is a nonempty string. The browser recognizes the format above to recover after a mod reload. Recovery requires an unchanged framework token, explicit world-session number, base ID, and transport, with a strictly higher safe-integer reload generation. Source and transport generations may reset on a reload. Unknown formats still support exact session matching but require reconnecting when they change. The framework token identifies the game process and hosted session. The explicit session number also comes from the framework. An in-memory transport generation increases when switching between active transports, so switching back cannot reuse an earlier session with reset sequences. Neither container entity IDs nor the current timestamp establishes session identity. Sequence starts at zero when the identity changes and increases for each encoded snapshot attempt, including failed writes. It never exceeds JavaScript's maximum safe integer, 9007199254740991. `live.transport` must match the consumer's mode, `folder` or `api`. Manual timestamped exports omit `live`.

Version 0.3.1 adds the live slider `live_interval`, from 1 to 60 whole seconds, default 2. Its value is published as `live.intervalSeconds`. Missing interval metadata from an older mod means 2 seconds. Invalid interval metadata is rejected. The browser schedules its next poll using the last successful snapshot's interval and retries failed reads after two seconds. Snapshot expiry is `max(10, intervalSeconds * 3)` seconds for both consumers, with the existing five-second future allowance.

On the first tick after a Lua load or an effective mode change, both live JSON destinations are opened with `wb`, written as `{"disabled":true}` plus a newline, and closed. This includes disabling live export and starting with live export disabled. Only after both closes succeed may the selected mode publish a valid snapshot. Invalid transport settings behave as disabled. A clear failure blocks publication and retries after two seconds, without scanning inventory on each frame. An old destination that cannot be opened may remain readable until its timestamp expires, but no new-mode snapshot is published while clearing has failed. This ordering prevents simultaneous valid files during a successful mode switch. No sidecar metadata or cross-file reader protocol is needed.

Tombstones are not snapshots and must never be accepted, even if the consumer recently received a valid heartbeat. Partial tombstones and partial heartbeat writes also fail validation. No tick after game shutdown means no invalidation; age checks still apply. The generation file and timestamped manual exports are never cleared by mode changes.

The exporter reserves a reload generation in the fixed file `export/inventory-live-generation.txt` before its first live snapshot per Lua load. Its strict record format is `generation:<integer>:end` followed by a newline, so a truncated prefix is invalid. Successful reservation increments the previous value. A failed, corrupt, inaccessible, or exhausted generation reservation prevents live JSON writes rather than reusing an identity. The mod does not use random nonces: the pinned framework's Lua random initialization uses only seconds and the state address, which can repeat across rapid reloads.

The following evidence comes from the same pinned upstream revision as the inventory traversal:

- [`host.cpp`, lines 705-727](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/host.cpp#L705-L727) binds `emf.session()` to `server_session()` and constructs `emf.session_token()` from process creation time, process ID, and that session. The token alone does not change on a Lua reload, which is why the exporter adds its own persisted generation.
- [Lua callback and session documentation, lines 142-156](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L142-L156) documents `emf.on_tick(fn)`, `fn(world)`, both server and client delivery, session changes on world load, and boolean settings. The live path returns before scanning on a client world or with live export disabled. The shared snapshot reader then requires a nonzero local player with `PlayerState`, initialized inventory, and a position.
- [`host.cpp`, lines 914-926](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/host.cpp#L914-L926) opens standard Lua libraries for every new state. [Its sandbox, lines 152-180](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/host.cpp#L152-L180) retains `os.time`, `os.date`, `os.clock`, and coroutines. Its `coroutine.resume` wrapper rethrows watchdog timeouts. The exporter uses `os.clock` only as an early batch-yield check, not for heartbeat scheduling or as a guarantee against the wall-clock watchdog. The native `GetTickCount64` is internal to the host, not a Lua binding.
- [Vendored Lua random initialization, lines 624-632](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/third_party/lua/lmathlib.c#L624-L632) seeds from `time(NULL)` and the Lua state address.
- [UTF-8 Windows file wrappers](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/src/lua_host/lua_files.cpp#L24-L50) use `_wfopen` and `_wrename`. The exporter does not assume POSIX replace-on-rename semantics.

Scheduling uses `os.time()` wall seconds inside `on_tick`. The first eligible server callback starts a scan. In 0.5.2, later server callbacks resume that scan until it completes, then another scan waits the configured interval at the clock's one-second resolution. A live interval change starts a fresh scan with the same session. Only completed snapshots consume sequences for publication attempts. Invalid settings stop publication until corrected. No frame count or assumed tick rate controls the interval. A backward clock adjustment discards the pending live scan and rebases the deadline. Missed intervals do not trigger catch-up scans, and unchanged counts still produce heartbeats. No ECS proxies survive a callback.

Live heartbeat writes open only the selected fixed JSON destination with `wb`, after reading and encoding the complete snapshot. Mode invalidation and the generation reservation are separate writes. The Lua mod makes no rename, network request, subprocess launch, or game mutation. A concurrent reader can observe an empty or partial JSON file, or a Windows sharing violation. The browser must keep its last valid counts and retry. It must accept only the selected transport and connected session or a verified newer reload, apply new sequences, and reject backward sequences within a session or timestamps outside the configured freshness window. A verified reload adopts the new session and its sequence, including zero or a value equal to the previous session's last sequence. A fresh snapshot replaces all item counts even if containers disappear or no items match the catalog. Repeated reads of an unchanged sequence can clear a transient pause or apply a backpack toggle. Other session changes require reconnecting rather than automatic entity-ID reuse.

All live work runs inside a protected call, and repeated identical errors are logged once until a successful snapshot. Ordinary failures remain throttled and do not pause the mod. Watchdog timeouts still pause it. When no world ticks after shutdown, no heartbeat occurs. A nil world, a client world, an inactive session, or a missing local host prevents heartbeats. Mode invalidation can still write tombstones without inventory access. With no further ticks, the old file remains and expires in the browser. This is not an unload callback or a final shutdown write.

## Companion HTTP API in 0.3.0

`companion.py` uses only Python 3's standard library. It starts manually, without EMF or Lua launching a process. `start-companion.cmd` runs it with `py -3`, falling back to `python` when the Windows launcher is absent. Its only inventory input is `export/inventory-api.json`, resolved relative to the installed script's real location, not the working directory. No command-line option changes the input path.

The listener binds IPv4 `127.0.0.1` only. The default port is 43189. `--port N` accepts 0 through 65535; zero chooses an ephemeral port. `--origin ORIGIN` adds an exact HTTP or HTTPS website origin and may be repeated for development. Paths, trailing slashes, credentials, and wildcards are rejected. `https://craft.carneloot.com` is always allowed.

Startup prints the endpoint and a new random 256-bit URL-safe pairing token to the local console. The token lives in process memory, is not accepted as an argument, and changes on every launch. Request logging is disabled, including errors. Tokens must not appear in URLs. The companion sets no cookies and accepts no cookie-based authentication.

The only data route is `GET /v1/inventory`, without a query string. Each request requires exactly one of each header:

```http
Host: 127.0.0.1:43189
Origin: https://craft.carneloot.com
Authorization: Bearer <token from the companion console>
```

`Host` must exactly match the IPv4 address and the actual listener port, even when port 0 selected that port. Hostnames such as `localhost`, remote names, missing headers, duplicate headers, and other ports are rejected. `Origin` must exactly match an allowed origin. Missing, `null`, wildcard, and prefix-matched origins are not allowed. Authorization uses a constant-time comparison. Requests have no body; nonzero `Content-Length` and `Transfer-Encoding` are rejected.

An allowed browser may send an unauthenticated preflight to `OPTIONS /v1/inventory`, with the same Host and Origin checks:

```http
Access-Control-Request-Method: GET
Access-Control-Request-Headers: authorization
```

A valid preflight returns 204, an exact `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods: GET`, and `Access-Control-Allow-Headers: Authorization`. Only the authorization header is allowed, case-insensitively. A trusted preflight with `Access-Control-Request-Private-Network: true` also receives `Access-Control-Allow-Private-Network: true`. There is no wildcard origin, credential allowance, or preflight cache. Browser local-network permission remains a separate user decision; CORS does not grant it.

Responses have `Cache-Control: no-store`, `Pragma: no-cache`, `Vary: Origin`, `X-Content-Type-Options: nosniff`, and `Connection: close`. Responses to an allowed Origin include its exact `Access-Control-Allow-Origin`, including authentication and availability failures. Conditional headers never produce cached or 304 responses.

| Status | Meaning                                                                                                     |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| 200    | The body is the current UTF-8 version-1 live API snapshot, unchanged from the file.                         |
| 204    | Valid authorization preflight. No body.                                                                     |
| 400    | Invalid preflight or an unexpected request body.                                                            |
| 401    | Missing, duplicated, or incorrect Bearer authorization.                                                     |
| 403    | Missing, duplicated, or untrusted Host or Origin.                                                           |
| 404    | Any other path, absolute URL target, or query string.                                                       |
| 405    | A known method other than GET or OPTIONS. Unknown methods return 501.                                       |
| 503    | The fixed API file is absent, locked, oversized, partial, malformed, stale, disabled, or otherwise invalid. |

Security checks run before route handling, so an untrusted Host or Origin returns 403 even for an invalid path. Error bodies are empty. No static files, write endpoints, shutdown endpoint, or arbitrary commands are exposed.

The maximum file and successful response size is 5 MiB, including whitespace. The reader loads at most 5 MiB plus one byte. It requires valid UTF-8 and JSON without duplicate keys or non-JSON constants. It validates version 1, game `enshrouded`, UTC `exportedAt`, a live session, a nonnegative JavaScript-safe integer sequence, and `live.transport: "api"`. Explicit disabled metadata is rejected. Invalid intervals, snapshots older than `max(10, intervalSeconds * 3)` seconds, or timestamps more than 5 seconds in the future return 503. Language, radius, unique container IDs, names, kinds, item arrays, positive integer quantities, and safe total counts are checked too. No last-known-good response or folder-mode fallback is served. The next valid file recovers without restarting the companion.

The browser still owns review of session changes, increasing sequences, selected-container disappearance, and item mappings. The companion validates each file independently and does not treat repeated reads of one heartbeat as new updates.

Socket operations time out after two seconds. At most eight request threads run, with an eight-connection listener backlog. Excess accepted connections are closed. Responses close the connection rather than retaining keep-alive sockets. Worker threads are daemon threads and are not joined at shutdown, so idle clients cannot hold the process open. Ctrl+C closes the listener without calling `shutdown()` from the serving thread.

## Read-only inventory traversal

- [`inventory.hpp`, lines 4-6 and 33-48](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/inventory.hpp#L4-L48) describes owner inventories and the linked inventory entities. The SDK reads each `Inventory.slots` stack's item ID and `data.count`, then follows `InventorySetup.linksEntities`.
- [Generated inventory types, lines 12843-12940](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/sdk/include/emf/generated/components.hpp#L12843-L12940) define eight inventory slots, sixteen links, parallel `linksCategories`, and `isInitialized`. `InventoryCategory.Generic` is **4**, Equipment is 2, Customization is 1, Currency is 3, and Virtual is 5.
- [Quick Stack's `carried`, lines 33-62](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/mods/quick_stack/qs_glue.h#L33-L62) selects only Generic links for backpack and action bar. The exporter follows that selection instead of the SDK's unrestricted owner traversal. It does not read the player's own `Inventory` component or non-Generic linked inventories. From 0.5.4 it also expands Virtual (5) links recursively, as the game's `removeItems` does ([re_take_items.md](https://github.com/matenm/emf-enshrouded/blob/f08f52a/docs/engine_parts/re_take_items.md)), and reads only the Generic inventories behind them. A live export showed an equipped backpack's rows 4 to 7 missing without this. `diagnostics.hostLinks` maps each linked entity ID to its `category` and `parent` entity ID; it contains no item data.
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
- [Own-file documentation, lines 1050-1060](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L1050-L1060) documents `io.open` under `emf.dir`. The manual command writes `<mod directory>\export\inventory-YYYYMMDDTHHMMSSZ.json`, with the export directory shipped in the package. The UTC timestamp comes from the snapshot's `exportedAt`. Existing files are checked with `io.open(path, "rb")`; collisions get numeric suffixes starting at `-2`, including after a mod reload. Only the chosen new manual export is opened for writing. Live export uses the two fixed JSON files and the generation file documented above. No caller-supplied path is accepted.
- [World access and position documentation, lines 910-921](https://github.com/matenm/emf-enshrouded/blob/32f0ac97949101b01be2c93ff3616d604bfa1280/docs/modding/lua.md#L910-L921) defines server/client checks, entity enumeration, components, templates, and positions in metres. The exporter uses Euclidean 3D distance and never retains component proxies beyond the callback.
