# Craft Planner

Pick what you want to craft and how many. The planner expands every recipe down to base resources, shows the crafting graph, and lists the steps in order. Like the crafting planner in Applied Energistics, it subtracts what you already own and rounds batch sizes once over the total demand.

Enshrouded, Don't Starve Together, and Grounded are available. The planner works with any game that has recipe data in the format below.

Built with [Effect UI](https://effect.website) (`effect/ui`) and deployed to Cloudflare with [Alchemy](https://alchemy.run).

## Commands

- `mise install` installs the pinned Bun and Lua from `mise.toml`. Install [mise](https://mise.jdx.dev) first.
- `bun install` installs dependencies.
- `bun run dev` starts the app.
- `bun run test` runs the planner tests.
- `bun run build` type-checks and builds `dist/`.
- `bun run generate:cn` regenerates class-merging tables before standalone type-checks.
- `bun run check` runs Oxlint and checks Oxfmt formatting.
- `bun run import <game>` regenerates a game's catalog in `public/games/`. Subcommands are `grounded`, `grounded-2`, `dst`, `enshrouded`, and `enshrouded-names`; `bun run import --help` lists them. Running the app uses the bundled JSON and does not contact any source.
  - `grounded` and `grounded-2` read pinned Grounded Wiki revisions.
  - `dst` reads the game scripts on the mirror's main branch and runs `lua`, which must be Lua 5.4.
  - `enshrouded` downloads the latest recipes and Flame Altar upgrades from the wiki, then resolves item references against the latest Kiln item catalog.
  - `enshrouded-names` refreshes the item catalog's display names without changing assigned item IDs, using the Kiln catalog on its main branch and the labels for the game build it names.
- `bun run import outdated <game>` lists Grounded or Grounded 2's pinned wiki pages that have newer revisions, as Markdown, without importing them.
- GitHub sources follow their main branch. Each import records the newest commit that changed the files it reads, in the catalog's `source`, so the file changes only when those files do. Set `GITHUB_TOKEN` to raise GitHub's API limit.
- The **Update catalogs** workflow imports every game each Monday, or on demand, and opens one pull request per game whose data changed. Each pull request lists the source versions that changed, and Grounded's also lists newer pinned wiki pages. Pull requests opened with the default token don't run CI; add a `CATALOG_PR_TOKEN` secret (a GitHub App or fine-grained token with contents and pull request write access) to run it.
- `bun run deploy` deploys the stack in `alchemy.run.ts`. It needs Cloudflare credentials in an Alchemy profile or in `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`.

The `cn` merge tables are generated from source classes and the typography rules in `src/fluid/lib/cn.config.ts`. Vite generates them for development and tests, and watches for newly used class groups. The build generates them before TypeScript runs. Do not edit or commit `src/fluid/lib/cn-tables.ts`. Keep class names as complete strings so the scanner can find them.

## How it works

- `src/domain/Recipe.ts` defines the game-agnostic `GameData` Schema. Its `items` catalog maps stable IDs to display names. Recipe stacks reference those IDs, separately from recipe IDs and station labels.
- `src/domain/plan.ts` turns targets into a plan. It walks recipes in dependency order, sums each item's demand across all its consumers, takes owned items into account, and rounds up to whole batches. When an item has several recipes, it uses your choice, or the first recipe otherwise. Items you mark "gather instead" become base resources. If a recipe loops back to an ingredient, that ingredient is gathered. Each plan node is a craft, gather, or group node. `planCrafting` is a pure function that returns a `Result`: a plan, or a `MissingGroupCost` error when a batch group has no verified cost for the amount a recipe needs.
- `src/domain/planning/` holds the planner's stages. `policy.ts` picks recipes and group options, `order.ts` orders items and finds cycles, `ledger.ts` hands out owned stock, and `expand.ts` runs one planning round. `groups.ts` allocates stock to ingredient groups. When a group is short and one of its members has a recipe, a second round keeps the first round's reservations and crafts the shortfall. Each group node splits its requirement into uses, one per consuming recipe. `views.ts` derives what the screens show from a plan, such as steps, materials, stock free for a craft, and the graph's group junctions.
- `src/queries/GetGame.ts` loads a game's recipe file. `src/state/SavedPlans.ts` keeps each plan tab's targets, and the recipe choices, ingredient choices, gather overrides, and owned counts every tab of a game shares, in `localStorage`, as an Atom that components read.
- Components never call the planner directly. They read plans through `src/queries/GetPlan.ts`, a query keyed by the game, the plan request, and the batches running in workstations. Components that ask for the same plan share one cached result, and a planning error reaches the view as a typed failure.
- `src/components/graphPlan.ts` builds the crafting graph in the `GetPlanGraph` query: the selected plan with a junction per group requirement, plus a preview branch for each unselected group option, planned through `GetPlan`. Options that cannot be planned are left out. The `GetVisibleGraph` query then hides finished items and collapsed branches and gives ELK the topology to lay out. `PlanWorkspace.ts` runs the `ComparePlans` command after an inventory change to mark background plan tabs whose plan changed.
- `src/components/Planner.ts` is the main screen; `PlanGraph.ts` draws the crafting graph as SVG.
- Plans, inventories, and graph layout inputs are compared with Effect's `Equal.equals`, which compares structure and ignores key order.

Saved plans and share links use item IDs. Version 2 starts with empty saved plans and rejects old name-based links. There is no migration from version 1.

Graph layout uses ELK Layered in a Web Worker, with rightward orthogonal connections and ELK's own quantity-label placement. The layout comparison favored ELK's routing over Dagre, a simpler layered layout, and ELK placement with libavoid routing, despite ELK making some plans wider. Layout is automatic: dragging pans the canvas, and clicking a card opens its editor. Old saved node positions are ignored; saved targets, recipe choices, and inventory still load. Effect's Graph is not needed for layout or routing.

See the [third-party notices](public/third-party-notices.txt) for library licenses and source.

## Import inventory from Enshrouded

Open **Inventory** beside **Gather** to manage your stock, then choose **Import inventory** to download the experimental, host-only EMF mod. Your friends do not need the mod. Back up your saves before installing EMF, and test the exporter in a disposable world first. Compatibility with a running game has not been verified here.

1. Follow the [mod installation instructions](mods/enshrouded-inventory/README.md).
2. Host your world. Stand near your main Flame Altar, press **F8**, and choose **Track Altar at…** to save that base as your inventory source. Without a saved altar, exports use the player-centred radius.
3. Run `planner_inventory.export` in your local EMF console.
4. In **Inventory → Import inventory**, choose the timestamped JSON file named in the success message, in `<Enshrouded>\emf\mods\planner_inventory\export\`. Files use UTC names such as `inventory-20261207T034215Z.json`; earlier snapshots are kept.
5. Review the containers, then click **Match items** to review ID matches and assign any unrecognized items. Altar mode includes every supported base container; your backpack is optional. Radius mode lets you select containers individually.
6. Click **Review replacement** to compare old and new quantities, with affected plan items first. Nothing changes until you click **Replace inventory**. Cancel returns to your inventory without applying the snapshot.

The importer replaces item counts instead of adding them. With mod 0.4.2 or later, it also applies world flame strength after you confirm the replacement review. Missing, zero, or conflicting world-progress readings preserve existing Flame progress. Crafting targets, recipe choices, and Altar progress stay unchanged. Replacing inventory clears recorded-craft undo history, since those undo actions belong to the previous counts. Unmapped items are skipped only when you explicitly apply the preview.

The inventory modal opens on **All**, with plan items first. Search, use **In this plan**, or add an item manually. Quantity edits save immediately. The sidebar shows only gathered materials for your current plan, including materials with no more needed. Stock stays saved when you remove every crafting target.

The mod reads your backpack, action bar, readable placed storage chests, and automated workstation storage. A saved altar anchors the storage scan to that base instead of your position. Otherwise, the configured player radius applies. With mod 0.7.0, turn on **Include friends' backpacks** to add each connected player's bag and action bar, wherever they are. Friends still need no mod, but everyone who sees your planner inventory sees their counts. Friends who log off leave the totals until they return. Their bags count as owned, but not as stock you can craft from, so plans show **Collect from storage** for them. Equipped gear is excluded. The mod does not change game items or saves; EMF stores the altar choice separately for each world. It cannot force distant entities to load, and remote inventory availability and exact base boundaries still need an in-game check.

The planner matches the export's native numeric item IDs, regardless of its language or debug names. An item must occur in a recipe or a verified ingredient group to count automatically. Group members retain their own IDs: Fish Bones and Fish Teeth automatically cover **Any Fish Parts** without a separate group inventory count. Specific-item requirements reserve stock first, and groups share the remainder without double counting. Unknown IDs use the manual item picker, never a guessed name match. **Adjust item matches** remains available for explicit overrides. Manual matches last for the current import, including back navigation. Closing or cancelling the import discards them.

Open a group in the graph to see its allocated stock and edit eligible items individually. The inventory's **In this plan** filter includes group members. Recording a craft previews and deducts the actual items used; undo restores those same quantities. Missing group stock stays in Gather under the group name. The planner does not choose a member to craft automatically. Previously entered group counts remain usable, but do not enter the same stock again under its native item ID. A fresh import replaces those old counts.

Files are read in your browser, without uploading them. An export has a version, game ID, timestamp, language, radius, and separate containers with item IDs, names, and nonnegative integer quantities. [The export format and upstream API evidence](mods/enshrouded-inventory/API.md) describe the contract and chest-detection limits.

`bun run package:mod` packages the Lua script, manifest, instructions, and export directory into `public/downloads/enshrouded-inventory.zip`. The `dev`, `build`, and `deploy` commands regenerate the download. The [mod's developer checks](mods/enshrouded-inventory/README.md#run-the-developer-checks) require Python 3 and Lua 5.4 and run in CI.

### Keep inventory in sync while hosting

Live sync has three connection methods, selected with **Live transport** in the mod settings. All use the same host-only inventory snapshots and run with the game and browser on the same PC. The companion option requires mod 0.3.0 or later.

For **Game link** (mod 0.6.0 and the `planner_link` DLL mod), nothing needs setting up:

1. Copy both folders from the download, `planner_inventory` and `planner_link`, into `<Enshrouded>\emf\mods\`, and enable both in EMF's Mods tab.
2. Host your world, then open **Inventory → Set up live sync**. **Game link** is selected and connects by itself. Allow local network access the first time Chrome or Edge asks.
3. Press **OK**. Connecting turns on live export in link mode, so the EMF Mods tab is not needed.

With `planner_link` 0.2.0, **Details** in the live sync panel also shows **Game settings**: friends' backpacks, the sync interval, the storage radius when no base is chosen, and whether and where the game shows what the plan needs. Changes apply in the game at once, and changes made in EMF's Mods tab appear in the planner within a second. A setting the installed mods don't have yet is hidden.

The link is two-way. In **Details**, **Base** lists every altar the game found, so you can choose your base without pressing F8, and **Sync now** asks the game to scan at once. The game also shows up to eight materials the current plan still needs to gather, such as `Coal 0 / 40`, until the page closes. Turn this list off or move it in the `planner_link` mod settings.

`planner_link` is a native EMF mod: it runs a WebSocket server on `127.0.0.1:43190` inside the game and accepts only pages from `https://craft.carneloot.com` (plus development origins listed in its settings), in place of a pairing token. It forwards the Lua mod's `inventory-link.json` snapshots to the page and hands page commands to the Lua mod as `link-command.txt`, which accepts `sync` and altars from its last scan. Native code runs in the game process, so a crash in it can close the game, unlike a Lua error. It has automated socket tests but has not been tested in the game yet. `bun run package:mod` cross-compiles it with MinGW-w64 (`x86_64-w64-mingw32-g++`); without the compiler, local builds package the Lua mod alone and CI fails.

The older methods remain available:

For **Export folder**, no companion process is needed:

1. Enable **Live inventory export** and select `folder` as the live transport in EMF's mod settings while hosting your world.
2. In **Inventory → Set up live sync**, select **Export folder** and click **Choose export folder**. Select `<Enshrouded>\emf\mods\planner_inventory\export\` and allow read access. Direct folder access needs desktop Chrome or Edge on HTTPS.
3. Select the containers to track and review item matches, as for a manual import.
4. Click **Review replacement**, then **Start live sync**. The planner reads `inventory-live.json` at the configured interval and replaces counts automatically, even with the inventory modal closed.

For **Companion API**, install Python 3 and keep the companion window running:

1. Enable live export and select `api` as the live transport in EMF's mod settings.
2. Double-click `start-companion.cmd` in the installed `planner_inventory` mod folder. Lua cannot launch processes, so the companion must be started separately.
3. In **Inventory → Set up live sync**, select **Companion API**. Paste the pairing token printed in the companion window and click **Connect to companion**. Allow local-network access if the browser asks. The default port is 43189; use the port shown in the companion window if you changed it.
4. Review containers and item matches, then start live sync. The companion reads only `inventory-api.json` and serves it on this PC's loopback interface, with no LAN or internet listener. The browser follows the configured interval. The token stays in memory and changes whenever the companion restarts.

With mod 0.3.1, set **Live sync interval (seconds)** to a whole number from 1 to 60 in EMF's Mods tab. The default is 2 seconds. Both transports advertise this interval to the browser. A live setting change publishes an immediate heartbeat without changing sessions. The browser adopts the new interval on its next poll, which may still wait for the previous interval. Failed reads retry after two seconds.

The companion accepts the official planner origin and requires the pairing token. Development origins must be explicitly allowed when launching it; see the [mod instructions](mods/enshrouded-inventory/README.md). It provides no game commands or write endpoints. Changing the mod's connection method stops the previous transport; disconnect the planner and choose the matching method to reconnect. Manual timestamped imports remain available in either mode.

With mod 0.5.0, press **F8** near your main altar to select it before connecting. The choice persists for that world. Altar mode tracks all supported storage in that base and discovers new chests and automated workstations automatically, even when you leave. The picker also offers **Use player radius instead**. Changing the source requires disconnecting and reviewing a new connection; an unavailable altar never falls back to following you. Radius mode still tracks only selected containers, so new chests need a new selection.

**Include backpack** is enabled by default; switch it off for base-only counts. You can change it in the connected inventory without selecting containers again. It controls the host backpack and action bar together and reapplies counts after a fresh read. Item matches last for the connection. Counts from unrecognized items are skipped and reported. Game counts take precedence, so manual stock edits, snapshot import, and craft recording remain disabled until you click **Disconnect live sync**. Starting sync clears recorded-craft undo history. Crafting targets, recipe choices, and Altar progress remain unchanged. With mod 0.4.2 or later, live sync also marks catalogued Flame levels through the world's current flame strength as achieved. Missing, zero, or conflicting world-progress readings retain the last known Flame progress. Manual imports apply the same Flame progress after confirmation.

Missing or partially written files, revoked permissions, and stale snapshots pause updates without erasing the last good counts. Snapshots expire after three configured intervals, with a minimum of 10 seconds. For example, a 60-second interval allows 180 seconds without a heartbeat. A missing tracked container pauses the whole update, since retaining only that container could double-count transferred items. Updates resume when fresh data includes every tracked container. Removing or moving a tracked container out of the base requires reviewing a new connection. A different base, game session, or backwards sequence also requires disconnecting and reviewing a new connection.

Crafting an intermediate item updates the plan from actual counts on the next sync. Owned intermediates reduce the ingredients still required, and manual craft recording stays disabled to prevent double counting. Mod 0.4.0 includes selected automated workstations' stored inputs and completed, uncollected outputs. Unfinished output never counts as owned. With **Include backpack** off, items you carry do not count until you store them in a selected container. Targets are desired totals, not a history of items crafted.

Selected workstation production states appear in Inventory, with a crafting count beside Gather. Known running and paused recipes show their output names. Matching Graph and Steps cards show a separate striped activity bar, alongside the owned-quantity bar. The activity bar indicates crafting or paused production, not a measured completion percentage. Open a graph card to see its stations. Paused production and stale sync have distinct labels. Matching uses the output item, not the exact recipe variant. Unknown recipe IDs remain visible in Inventory without guessing. Queues and remaining-time estimates are unavailable. See [workstation setup and limitations](mods/enshrouded-inventory/README.md#sync-workstation-storage-and-production-states). Upgrade both the mod and companion before reconnecting to select stations.

Mod 0.4.1 also exports crafting-stock capability. Live Graph and Steps cards show **Collect from storage** when you own enough but some required stock is in normal chests or workstations rather than your backpack or crafting-stock chests. Details show quantities and source containers. Total ownership does not change. This is not a guarantee of recipe-specific or cross-base access. Upgrade the mod for magic-chest classification, since older exports conservatively treat all chests as requiring collection.

Disconnecting retains the last good inventory and restores manual controls. Reloading the page or leaving the game planner stops sync and discards the folder handle or API token from app memory. Select the folder or pair with the companion again to reconnect. Browsers can delay polling in background tabs, so the configured interval is a target, not a guaranteed deadline. No game files are uploaded.

## Adding a game

1. Write an import script that produces `GameData` JSON in `public/games/<id>.json`.
2. Add the game to `games` in `src/App.ts`.

## Shared inventory rooms

A room shares inventory counts for one game. Targets and recipe choices stay local. Anyone with the invite can edit the inventory while live sync is inactive. There are no accounts, read-only invites, or public room listings. Treat an invite like a password. Rooms do not expire automatically, and losing an invite means losing access.

One member can host live sync at a time. While a host is active, the server blocks manual inventory edits for everyone, including the host. Imports, clearing stock, and craft recording are also locked. The host controls the selected containers and **Include backpack** toggle. Stopping sync or disconnecting the host releases the lock and retains the last good counts. Another member can then start live sync. A disconnected host must reconnect to the room and set up live sync again. Joining or leaving a room also stops an existing solo live-sync session, so counts cannot spill into another inventory.

`src/domain/room.ts` defines the shared `RoomSnapshot`, `RoomPatch`, and `RoomServerMessage` schemas and types. Quantities are finite numbers from zero through `Number.MAX_SAFE_INTEGER`, including fractions. Revisions are nonnegative safe integers. Item names are ordinary data keys, including `__proto__` and `constructor`.

The client and server share an Effect HttpApi and an Effect RPC group:

- `RoomsApi` exposes `rooms.create({payload: {gameId, inventory}})` through `HttpApiClient`. It uses `POST /api/rooms` and returns HTTP 201 with `RoomSnapshot`. IDs are 32 lowercase hexadecimal characters from a cryptographically random UUIDv4.
- `RoomRpcs` uses Effect RPC with NDJSON over a WebSocket at `/api/rooms/:id?gameId=...`. Missing rooms and mismatched games return HTTP 404 before upgrade.
- `watch({gameId})` streams the current `RoomSnapshot` immediately and sends snapshots after accepted patches or live-sync ownership changes. Its `liveSync` flag indicates whether manual stock edits are locked. Slow subscribers can skip intermediate revisions but receive the latest inventory.
- `patch({type: 'patch', requestId, revision, changes})` sends absolute counts for changed items, not deltas or a replacement inventory. `requestId` is a UUID. A matching revision persists the patch, increments the revision, and publishes the new snapshot before returning `{type: 'state', ...snapshot, requestId}`.
- `claimLiveSync()` and `releaseLiveSync()` acquire or release ownership for the calling WebSocket. Only the host can send patches with `source: 'live'`. Manual patches omit `source`. Ownership transitions also advance the persisted revision, so queued edits cannot replay across a lock cycle. Ownership does not survive a server restart.
- A stale revision returns `{type: 'conflict', ...snapshot, requestId}` only to the caller. Room limits return `{type: 'error', message}`. Effect RPC rejects malformed requests through its typed protocol without changing inventory or revision.

RPC correlates replies with calls. The `watch` stream contains snapshots, not patch acknowledgments. Connection resources belong to an Effect scope and close when that scope closes. Build the protocol layer in that scope with `Layer.build` before constructing the RPC client.

Each room has a SQLite-backed Alchemy Durable Object. Its Effect semaphore serializes revision checks, persistence, and publication. WebSockets use the standard Effect Socket adapter, not Durable Object hibernation. Disconnects and restarts require a new connection and `watch` subscription; the latest inventory and revision remain persisted.

Limits are defined in `ROOM_LIMITS`: 2,000 inventory entries, item names of 1–128 UTF-16 code units, 256 KiB of serialized UTF-8 inventory, and 512 KiB per request body or socket frame. A room allows 16 simultaneous connections and 60 authorized, schema-valid patch calls per 10-second window, including stale patches. Game IDs contain 1–128 UTF-16 code units. Cross-origin browser writes and upgrades are rejected. Non-browser clients can omit `Origin`. These limits are not a substitute for Cloudflare edge abuse controls on public room creation.

### Run rooms locally

Run `bun run dev:rooms` in one terminal and `bun run dev` in another. The backend listens on port 8787; Vite proxies `/api` HTTP requests and WebSockets to that port. The backend bundles the same Effect-native Worker and Durable Object with Alchemy's runtime bridges, then runs them in Miniflare's workerd runtime. It needs no Cloudflare credentials.

Local room data lives in the ignored `.amp/rooms-state/` directory and survives backend restarts. Restart `dev:rooms` after backend changes. `bun run test:rooms` runs contract tests with real HttpApi and RPC clients, two-client conflicts, invalid input, resource limits, and a full runtime restart using persisted storage.

In an Amp orb, start the backend with `amp orb service start rooms --command 'bun run dev:rooms' --port 8787` and run `amp orb services ensure` for the Vite service.

Production keeps the `craft-planner` site and its domain. A separate Effect-native `craft-planner-api` Worker owns the `craft.carneloot.com/api/*` route, which takes precedence over the site's custom domain. No cross-origin API URL is needed.

## Deployment

Pushes to `main` deploy through Alchemy in GitHub Actions after lint, tests, and the build pass. The `production` environment needs the `OP_SERVICE_ACCOUNT_TOKEN` secret for a 1Password service account with access to:

- Vault: `Secrets`
- Item: `craft-planner`
- Fields: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`

The site deploys as the `craft-planner` Worker at [craft.carneloot.com](https://craft.carneloot.com). The Cloudflare token needs Workers Routes and DNS edit access on the `carneloot.com` zone.

## Data

### Grounded

The bundled catalog contains 6,147 recipes and 5,771 item entries for the original Grounded, including New Game+ equipment. This comprises 800 crafting and processing recipes, 2,414 Smithing Station upgrade steps, 2,376 Yoking Station upgrade steps, nine Garden Patch harvest options, and 548 Super Duper duplication options. Grounded 2 has its own catalog, described below. Recipes come from the [Grounded Wiki recipe template, revision 53797](https://grounded.wiki.gg/wiki/Template:Recipe?oldid=53797), under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The importer also pins the [removed-content page, revision 55952](https://grounded.wiki.gg/wiki/Unimplemented/Removed_Features?oldid=55952), and [smoothie template, revision 47383](https://grounded.wiki.gg/wiki/Template:Recipe:Smoothie?oldid=47383). The generated catalog is an adaptation of these wiki pages under the same license. Grounded and its game content are © Obsidian Entertainment and Microsoft. This project is unofficial.

Equipment, building pieces, crafting stations, meals, ammunition, upgrade materials, and processing recipes retain their ingredient costs and batch yields. Alternate methods remain selectable, including the Spinning Wheel's cheaper Crude Rope and the Jerky Rack's cheaper leather recipes. Ordinary recipes come before alternates by default. Plant Fiber, Dry Grass Chunk, and DeDuper Jelly conversions require an explicit **Craft** selection, so ordinary plans gather resources rather than grind other items or destroy valuables automatically.

BURG.L's Canteen+, Torch+, Slime Lantern+, and Fin Flops+ recipe upgrades produce distinct items at the originals' material costs. Their source pages are pinned separately because the shared recipe template only names the original products: [Canteen](https://grounded.wiki.gg/wiki/Canteen?oldid=57167), [Torch](https://grounded.wiki.gg/wiki/Torch?oldid=53427), [Slime Lantern](https://grounded.wiki.gg/wiki/Slime_Lantern?oldid=12297), and [Fin Flops](https://grounded.wiki.gg/wiki/Fin_Flops?oldid=58338). Fin Flops+ can then follow its own Smithing Station upgrade chain.

Thirteen smoothies have separate normal, Beefy, and Sticky products, for 39 recipes. Every recipe consumes one Grub Sludge, Muscle Sprout, or Gum Nugget base in addition to its listed ingredients. These products stay separate because their effects differ. Removed recipes and the template's legacy section are excluded. Duplicate recipe keys follow the wiki's first-match rule, which keeps the current Cookery recipe for Termite Delight rather than its shadowed Oven recipe. The importer recognizes the pinned Toenail Chandelier entry's misspelled fourth-quantity field instead of dropping that ingredient.

Smithing and Yoking Station upgrades form chains across 166 weapons, tools, and armor pieces. Levels 1–5 use Brittle Whetstone or Brittle Plating. Levels 6–9 retain the chosen Mighty, Fresh, Salty, Sour, Spicy, Bulky, or Sleek path and its material costs. Levels 10–15 require the Yoking Station and cost 5, 10, 15, 20, 25, and 30 Fusion Crystals respectively. Both weapons and armor retain their existing path through level 15. Each level consumes the preceding item, so inventory such as `Pebblet Axe (+4)` skips costs already paid. Mighty-only weapons cannot take elemental paths, and rotten or crusty armor cannot take Sleek. Shields, lights, ammunition, and pet attire have no equipment upgrade chains. Infused weapons and BURG.L's Old Flipper use their generic equipment identities without tracking randomly rolled effects.

Upgrade costs come from pinned revisions of the [Smithing Station](https://grounded.wiki.gg/wiki/Smithing_Station?oldid=57068), [Yoking Station](https://grounded.wiki.gg/wiki/Yoking_Station?oldid=47680), [weapon augment table](https://grounded.wiki.gg/wiki/Template:Augment_Crafting?oldid=53535), and [armor upgrade table](https://grounded.wiki.gg/wiki/Template:Armor_Upgrade?oldid=53559). Equipment lists come from [Weapons & Tools](<https://grounded.wiki.gg/wiki/Weapons_%26_Tools_(Grounded)?oldid=54636>), [armor sets](https://grounded.wiki.gg/wiki/Template:Armor_Set/Autofill?oldid=48216), individual [head](https://grounded.wiki.gg/wiki/Template:Armor_Piece/Head?oldid=57141), [body](https://grounded.wiki.gg/wiki/Template:Armor_Piece/Body?oldid=57143), and [leg](https://grounded.wiki.gg/wiki/Template:Armor_Piece/Legs?oldid=57142) armor tables, and [Rotten Equipment](https://grounded.wiki.gg/wiki/Rotten_Equipment?oldid=33731).

Garden Patch options cover all eight crops, using the [pinned growth and yield table](https://grounded.wiki.gg/wiki/Template:Garden_Patch?oldid=56286). They require explicit selection and plan the minimum unfertilized yield. Random Green Thumb bonuses, fertilizer timing, and seed reuse between successive harvests are not simulated. Grass has separate plank and fiber options because the recipe format has one output. Each option charges a Grass Seeds item and credits only the selected harvest product, so a mixed plan does not claim both byproducts from one planting.

Super Duper duplication requires explicit selection and consumes Raw Science for each additional item. Every duplication option labels its requirement for an existing source item, which the game retains. The planner does not enforce source possession or Duper Disc unlocks. Duplication prices apply to base items only, not upgraded equipment. Costs come from the [pinned duplication table](https://grounded.wiki.gg/wiki/Template:Duplication_Cost?oldid=50878) and [Super Duper page](https://grounded.wiki.gg/wiki/Super_Duper?oldid=27798). The importer filters out cut items and armor-set headings using the current [trinket](<https://grounded.wiki.gg/wiki/Trinkets_(Grounded)?oldid=57249>), [resource](<https://grounded.wiki.gg/wiki/Resources_(Grounded)?oldid=50883>), [food and water](<https://grounded.wiki.gg/wiki/Food_%26_Water_(Grounded)?oldid=53384>), and [Dandelion Tuft](https://grounded.wiki.gg/wiki/Dandelion_Tuft?oldid=48662) pages. DE-DUPER recycling has individual alternatives for all seven Ominent badges and four BURG.L charms, so owned items match their actual names.

Item and recipe IDs use a `wiki:` prefix and the pinned wiki identity, separately from display labels. They are not native game IDs. Upgrade IDs append the level and path to the base item's wiki name. The catalog does not enforce recipe unlocks or New Game+ availability or simulate durability, repairs, spoilage, processing times, or character-stat upgrades. Passive collection and creature drops remain gathered resources. Removed-item recycling for grandfathered saves is excluded. Inventory is manual; no Grounded inventory importer or live sync is included.

Run `bun run import grounded` to regenerate the catalog. Change `REVISIONS` in `scripts/import-grounded.ts` to refresh the sources, then review the generated data and rerun the catalog tests.

### Grounded 2

The bundled catalog contains 2,276 recipes and 2,449 item entries for Grounded 2: 1,016 crafting and processing recipes and 1,260 Smithing Station upgrade steps. Recipes come from the [Grounded Wiki's Grounded 2 recipe template, revision 61247](https://grounded.wiki.gg/wiki/Template:Recipe/G2?oldid=61247), under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The generated catalog is an adaptation of the pinned wiki pages under the same license. Grounded 2 and its game content are © Obsidian Entertainment and Microsoft. This project is unofficial.

Alternate recipes stay selectable, such as Jerky Rack leather, Grinder Mushroom Slurry, and each creature's Repair Glue. Grinder recipes for Plant Fiber require an explicit **Craft** selection, so ordinary plans gather fiber. Omni-tool tiers are separate items, such as `Omni-Axe (Tier 3)`, because the source gives every tier the same name. A tier does not consume the previous one, since the game only requires it to be unlocked. Raw Science costs written as thousands, such as 2.5K, become whole quantities.

Eighteen smoothies have separate normal, Chunky, Sticky, and Beefy products, for 72 recipes. Each consumes one Grub Sludge, Chocolate Chunk, Gum Nugget, or Pumpin' Seed base, as listed by the [Smoothie Station](https://grounded.wiki.gg/wiki/Smoothie_Station?oldid=59923) and [smoothie template](https://grounded.wiki.gg/wiki/Template:Recipe:Smoothie/G2?oldid=58067). Duplicate recipe keys follow the wiki's first-match rule. The importer repairs four source typos it recognizes by name: Astonishing Acid's third-quantity field, a stray parameter in Stuffed Northern Scorpion, Discord's repeated third material (its fourth, per Weapons & Tools), and the Feather Quarter Flat Roof entry, which names a different roof as its output.

Smithing Station upgrades form chains across 55 weapons and 103 armor pieces. Weapons spend Brittle Whetstone on levels 1–3, then 5 and 10 globs of the chosen Mighty, Fresh, Salty, Sour, or Spicy path on levels 4–5. Armor spends Brittle Plating on levels 1–3, then 2 and 4 Sturdy Plating on the Bulky or Sleek path. Bows, greatbows, pre-augmented weapons (including six of the seven staves), Crimson Reapers, Dusk Blades, and the Pinch Whacker follow Mighty only. Ammunition and the Splotcher have no upgrades. Costs come from the [Smithing Station](https://grounded.wiki.gg/wiki/Smithing_Station?oldid=57068), [weapon augment table](https://grounded.wiki.gg/wiki/Template:Augment_Crafting/G2?oldid=53538), and [armor upgrade table](https://grounded.wiki.gg/wiki/Template:Armor_Upgrade/G2?oldid=55577). Equipment lists come from [Weapons & Tools](<https://grounded.wiki.gg/wiki/Weapons_%26_Tools_(Grounded_2)?oldid=61376>), [Damage Augments](https://grounded.wiki.gg/wiki/Damage_Augments?oldid=61035), [armor sets](https://grounded.wiki.gg/wiki/Template:Armor_Set/Grounded_2/Autofill?oldid=60630), and the individual [head](https://grounded.wiki.gg/wiki/Template:Armor_Piece/Head/G2?oldid=59322) and [leg](https://grounded.wiki.gg/wiki/Template:Armor_Piece/Legs/G2?oldid=58245) armor tables.

The catalog does not enforce recipe unlocks or simulate durability, repairs, or buggy care. Run `bun run import grounded-2` to regenerate it, after changing `REVISIONS` in `scripts/import-grounded2.ts` to refresh the sources.

### Don't Starve Together

The bundled catalog contains 1,661 recipes from Klei's game scripts, through the [unofficial script mirror](https://github.com/LetsStarveTogether/dst-scripts). The catalog's `source.url` names the commit it was imported from. It covers ordinary and character crafts, Crock Pot dishes, fire cooking, drying, seasoning, sculptures, event food, sewing, trades, transmutations, construction upgrades, birdcage processing, pig feeding, composting, and fermentation. Prefab IDs identify items; English game strings supply their names. Construction stages have distinct labels where the game reuses a name. The importer preserves output quantities and product overrides, and lists technology, character, skill, and reusable-tool requirements beside each recipe. Character, friendship, stock, event, and unlock requirements are labels, not enforced availability checks. Use **Gather instead** for items you obtain without crafting, such as Living Logs when you are not playing Wormwood.

Fifteen common Crock Pot dishes use 13 ingredient groups, labeled **ingredient groups** beside the station. These include Meatballs, Pierogi, Meaty Stew, Bacon and Eggs, Fishsticks, Fish Tacos, Dragonpie, Honey Nuggets, Honey Ham, Taffy, Pumpkin Cookies, Trail Mix, Jellybeans, Ice Cream, and Warly's Volt Goat Chaud-Froid. Group members can mix one item per slot, and owned raw, cooked, and dried ingredients count automatically. For example, Meatballs take one Meat or Monster Meat and three Berries or Ice. The meat group excludes Morsels because a Morsel with two Ice can produce Bunny Stew instead. Groups list supported substitutions, not every ingredient accepted by the game.

The importer checks every four-slot combination allowed by each grouped recipe against the game's ingredient tags and recipe priorities. It rejects ties and combinations that produce another dish, including mixes of different members in repeated group slots. The remaining 66 recipes use one concrete **example combination**, from in-game recipe cards where available and curated examples otherwise. The catalog includes all 11 Portable Crock Pot dishes exclusive to Warly, plus Milkmade Hat and Amberosia. Jellybeans retain their three-item yield. The planner does not optimize food costs or simulate arbitrary cooking rules. Regular Crock Pot recipes are checked for that cooker; a Portable Crock Pot can produce a different Warly dish from the same ingredients.

Fire-cooking and Drying Rack recipes use curated one-for-one conversions, checked against the prefab definitions at commit 7694d41. These cover meat, fish, vegetables, fruit, eggs, seeds, and dried plants. Alternate sources remain separate recipes, such as Morsels, Drumsticks, Batilisk Wings, Noses, and Frog Legs for Small Jerky. Existing stock counts before the planner expands cooked or dried ingredients into raw materials, including ingredients selected for Crock Pot groups. The planner does not track fuel, processing times, freshness, or skill bonuses. Conditional products such as cooked Rabbits are excluded because their output depends on sanity.

Seasoning adds four variants of each prepared food and Warly dish, for 316 recipes. One dish plus one spice makes one seasoned dish, even for Jellybeans. The Portable Seasoning Station requires Warly. Sculptures have 165 concrete material variants, each consuming one Marble, Cut Stone, or Moon Glass block plus the recipe's Rocks. The catalog also includes 18 Masonry Oven dishes, all nine sewing patterns, Pearl's 24 level-specific tea trades, Shellweaver products, and shop trades.

Trades, Wilson's 28 transmutations, Shellweaver products, birdcage conversions, and pig feeding have `explicitOnly: true`. The planner gathers their outputs by default unless an ordinary recipe exists. Click **Craft** on a gathered item to enable an explicit recipe, then use its recipe selector to choose alternatives. Choosing a group's **Craft with** ingredient also enables its recipe. Saved plans and shared links retain those choices. This keeps everyday material plans from automatically converting gems or buying resources. Birdcage recipes assume a normal bird and cover fresh crop seeds plus 30 verified meat inputs. Fermentation consumes Growth Formula Starter to produce Super Growth Formula after aging.

Pig King trades support 117 offerings across ten gold yields, with equal-yield alternatives grouped together. These include all 46 trinkets, verified meats, fish, eggs, hides, dolls, and guard pieces. Wurt cannot use these trades. Only Gold Nuggets count toward the plan; bonus sketches and event candy do not. Antlion trades accept 50 verified offerings for one Desert Stone each, including raw Eggs and all 46 trinkets. Beach Toy and Red Crown blueprint rewards and temperature-dependent Thermal Stone interactions are excluded. Pig feeding accepts 43 raw or cooked vegetables, petals, and foliage for one Manure each. Raw Acorns do not produce Manure. Creature availability and feeding or reward cooldowns are labels, not simulated timers.

Composting uses a group of 101 verified edible or forced-compostable ingredients, including Logs, Reeds, Seeds, tree seeds, Rot, Rotten Eggs, and Ham Bats. Any two supported items produce one Compost, and different ingredients can mix. Green and brown balance affects processing time in the game, which the planner does not track. These groups list supported substitutions, not every item the game accepts.

Group definitions set the substitution rule; the planner does not check game names. Five multi-slot Crock Pot groups and the compost group explicitly use `mode: 'units'`, which allows mixing one item per unit. The remaining DST groups consume one item per craft and use `mode: 'oneKind'`. Each mode is part of the bundled data and survives regeneration.

Fourteen world-construction transitions include their previous stage as an input. Owning an intermediate stage skips earlier costs. Celestial Portal construction also consumes Portal Paraphernalia and the original Florid Postern. Costs assume an empty site; partial deposits are not tracked. Construction entries that only repair hidden state or trigger cutscenes are excluded, as are random loot, Mad Science results, farming multiplication, deprecated recipes, and deconstruction returns. Quantities use base recipe yields, without skill bonuses, discounts, or random extra output. Health and Sanity costs appear as separate resources, never as inventory items from the game. No game connection, inventory importer, or live sync is included for DST.

Run `bun run import dst` to regenerate the catalog from the mirror's main branch, then review the data changes. Its import date is that commit's date. The app serves the bundled JSON without contacting the mirror. Don't Starve Together and its game data are © Klei Entertainment. This project is unofficial; the mirror does not grant a separate license to the game data.

### Enshrouded

The Enshrouded recipes come from the [Official Enshrouded Wiki](https://enshrouded.wiki.gg/) `Ingredients` Cargo table, under CC BY-SA 4.0. The optional `ingredientGroups` field maps group requirement IDs to group definitions. The bundled data includes 17 one-kind groups and four batch groups, using the wiki's [Alternative Crafting Ingredients](https://enshrouded.wiki.gg/wiki/Alternative_Crafting_Ingredients?oldid=61766) page and exact alternative tables. Definitions use curated catalog internal names in `scripts/enshrouded-item-mapping.ts` and regenerate with `bun run import enshrouded-names`.

One-kind groups have `{ mode: 'oneKind', members: [...] }`. Each craft takes its full required amount from one member, so 20 Fine Sand and 20 Veilwater Sand cannot pay for Glass's 40 Sand. No Enshrouded group allows free mixing. **Any Critter Parts**, **Any Gold Source**, **Any Venom**, and **Any Archaic Essence** instead have `{ mode: 'batches', costs: { [requiredQty]: [{ item, qty }] } }`. Batch membership comes from the cost tables, not a separate member list. Recipe inputs remain plain `{ item, qty }` stacks with their logical Cargo quantities.

Each batch table key is the group's required quantity for **one recipe batch**, not an aggregate across crafts. Its entries give exact native-item costs, not ratios. The five verified tables are Critter Parts `costs['3']`, Gold Source `costs['20']`, Venom `costs['2']`, and Archaic Essence `costs['1']` and `costs['2']`. For example, [Chitin Powder](https://enshrouded.wiki.gg/wiki/Chitin_Powder?oldid=58481) needs 8 Critter Parts or 3 Critter Carapace to make 3 powder. A Goalpost requires one logical essence unit and costs 5 Archaic Essence I. Two Goalpost batches cost 10 Essence I using `costs['1']` twice. They do not select `costs['2']`, which applies to one [Sparkworks Workbench](https://enshrouded.wiki.gg/wiki/Sparkworks_Workbench?oldid=61997) batch and costs 9 Essence I or 2 Essence VII.

For batch groups, the planner selects one alternative per complete batch. Different batches may choose different members. Mixing fractional contributions from several alternatives within one batch is unverified and is not modeled. Quantities multiply by complete batches; whether the game rounds bulk crafting over multiple batches is also unverified. All 12 current batch-group recipe inputs resolve through the five shared tables. Eleven recipes have exact Official Wiki tables, including [Lightning Trap under Projectile Launcher](https://enshrouded.wiki.gg/wiki/Projectile_Launcher?oldid=61999). Switch Button's tier costs are corroborated by [The Hidden Gaming Lair](https://enshrouded.th.gl/crafting/item_1197163938) and [Wikily](https://wikily.gg/enshrouded/building/switch-button), because its Official Wiki page omits those quantities.

Only **Any Trophy Fish** still requires manual group counts because it lacks a verified member list. The importer reports that exclusion and rejects new groups until their definition or exclusion is explicit. It also rejects missing required-quantity batch tables, nonpositive or noninteger table keys and native costs, empty tables, duplicate native members within a table, and unknown native item identities.

The Flame Altar upgrades come from the wiki's Flame Altar page and appear as the items "Flame Level N" and "Altar Level N". Each level takes the one before it, so entering the level you already have under "Have" skips the levels up to it. Survivor requirements are not included. Enshrouded is © Keen Games GmbH. This project is unofficial.

Native item IDs are unsigned 32-bit game IDs stored as decimal strings, derived by the game from item GUIDs rather than translated names. Recipe IDs identify recipes, not their output items, and cannot substitute for item IDs. Group requirements use `group:` IDs, and Flame and Altar progression use `progress:` IDs because neither represents an inventory item. Wiki entries without a verified catalog match use explicit `wiki:` placeholders and need manual inventory matching until reconciled.

The item catalog comes from Enshrouded build `1287369`, provided through [Kiln](https://kiln.nexus). The generator joins the [item catalog](https://github.com/frostdev-ops/frostdev.io/blob/main/public/projects/kiln/datapack-index.json) on Kiln's main branch with the [English game-name data](https://assets.kiln.nexus/v1/names/1287369/en-us.json) for the build that catalog names. The catalog's `source.inputs` records the commit and build used. Curated wiki title and variant mappings live in `scripts/enshrouded-item-mapping.ts`. Unresolved entries are reported during import rather than assigned an arbitrary ID. These IDs are independent of translations, but the game can still remove or replace an item in an update.

Kiln's website source is © 2026 James Kueller, MIT. That license does not relicense the game data; Enshrouded labels remain © Keen Games GmbH. The catalog runs offline in the browser and does not contact Kiln during inventory import. A new game build reaches the planner when Kiln publishes its catalog; the weekly update then opens a pull request.

The same generator writes `recipeOutputs`, mapping decimal engine recipe IDs to native output item IDs for live workstation status. It skips recipes without a single output. Regenerate the bundled catalog and recipe lookup with `bun run import enshrouded-names`.
