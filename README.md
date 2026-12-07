# Craft Planner

Pick what you want to craft and how many. The planner expands every recipe down to base resources, shows the crafting graph, and lists the steps in order. Like the crafting planner in Applied Energistics, it subtracts what you already own and rounds batch sizes once over the total demand.

Enshrouded is the first game. The planner works with any game that has recipe data in the format below.

Built with [Effect UI](https://effect.website) (`effect/ui`) and deployed to Cloudflare with [Alchemy](https://alchemy.run).

## Commands

- `bun install` installs dependencies.
- `bun run dev` starts the app.
- `bun run test` runs the planner tests.
- `bun run build` type-checks and builds `dist/`.
- `bun run check` runs Oxlint and checks Oxfmt formatting.
- `bun run import:enshrouded` downloads the latest recipes and Flame Altar upgrades from the wiki, then adds the pinned English inventory-name lookup to `public/games/enshrouded.json`.
- `bun run import:enshrouded-names` regenerates only the inventory-name lookup without changing recipes. The script pins the source build, revision, and checksums.
- `bun run deploy` deploys the stack in `alchemy.run.ts`. It needs Cloudflare credentials in an Alchemy profile or in `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`.

## How it works

- `src/domain/Recipe.ts` defines the game-agnostic `GameData` Schema: recipes with one output stack, input stacks, and stations.
- `src/domain/plan.ts` turns targets into a plan. It walks recipes in dependency order, sums each item's demand across all its consumers, takes owned items into account, and rounds up to whole batches. When an item has several recipes, it uses your choice, or the first recipe otherwise. Items you mark "gather instead" become base resources. If a recipe loops back to an ingredient, that ingredient is gathered.
- `src/queries/GetGame.ts` loads a game's recipe file. `src/state/SavedPlans.ts` keeps targets, recipe choices, gather overrides, and owned counts per game in `localStorage`, as an Atom that components read.
- `src/components/Planner.ts` is the main screen; `PlanGraph.ts` lays the plan out with dagre and draws it as SVG.

Graph connections use libavoid-js in a Web Worker. See the [third-party notices](public/third-party-notices.txt) for its license and source.

## Import inventory from Enshrouded

Open **Inventory** beside **Gather** to manage your stock, then choose **Import inventory** to download the experimental, host-only EMF mod. Your friends do not need the mod. Back up your saves before installing EMF, and test the exporter in a disposable world first. Compatibility with a running game has not been verified here.

1. Follow the [mod installation instructions](mods/enshrouded-inventory/README.md).
2. Host your world and stand near your storage chests.
3. Run `planner_inventory.export` in your local EMF console.
4. In **Inventory → Import inventory**, choose the timestamped JSON file named in the success message, in `<Enshrouded>\emf\mods\planner_inventory\export\`. Files use UTC names such as `inventory-20261207T034215Z.json`; earlier snapshots are kept.
5. Select the containers to include, then click **Match items** to match any unrecognized names.
6. Click **Review replacement** to compare old and new quantities, with affected plan items first. Nothing changes until you click **Replace inventory**. Cancel returns to your inventory without applying the snapshot.

The importer replaces item counts instead of adding them. Crafting targets, recipe choices, and Flame and Altar progress stay unchanged. Replacing inventory clears recorded-craft undo history, since those undo actions belong to the previous counts. Unmapped items are skipped only when you explicitly apply the preview.

The inventory modal opens on **All**, with plan items first. Search, use **In this plan**, or add an item manually. Quantity edits save immediately. The sidebar shows only gathered materials for your current plan, including materials with no more needed. Stock stays saved when you remove every crafting target.

The mod reads your backpack, action bar, and loaded placed storage chests within its configured radius. It excludes equipped gear and friends' backpacks. It does not change items or saves. This is a manual snapshot, not a full-world scan or live synchronization.

The planner matches English names and translates known internal names with a bundled lookup. Existing debug-name exports work without reinstalling the mod or exporting again. A readable name does not guarantee a match: the item must also exist in the planner's recipe catalog. Unknown internal names and localized names can use the manual item picker. The importer does not guess from tiers, spelling, or numeric IDs. Use **Adjust item matches** to assign a recognized item to a recipe group such as **Any Wood**. A stack counts toward one planner item only. Manual matches last for the current import, including back navigation. Closing or cancelling the import discards them.

Files are read in your browser, without uploading them. An export has a version, game ID, timestamp, language, radius, and separate containers with item IDs, names, and nonnegative integer quantities. [The export format and upstream API evidence](mods/enshrouded-inventory/API.md) describe the contract and chest-detection limits.

`bun run package:mod` packages the Lua script, manifest, instructions, and export directory into `public/downloads/enshrouded-inventory.zip`. The `dev`, `build`, and `deploy` commands regenerate the download. The [mod's developer checks](mods/enshrouded-inventory/README.md#run-the-developer-checks) require Python 3 and Lua 5.4 and run in CI.

## Adding a game

1. Write an import script that produces `GameData` JSON in `public/games/<id>.json`.
2. Add the game to `games` in `src/App.ts`.

## Shared inventory rooms

A room shares inventory counts for one game. Targets and recipe choices stay local. Anyone with the invite can edit the inventory. There are no accounts, read-only invites, or public room listings. Treat an invite like a password. Rooms do not expire automatically, and losing an invite means losing access.

`src/domain/room.ts` defines the shared `RoomSnapshot`, `RoomPatch`, and `RoomServerMessage` schemas and types. Quantities are finite numbers from zero through `Number.MAX_SAFE_INTEGER`, including fractions. Revisions are nonnegative safe integers. Item names are ordinary data keys, including `__proto__` and `constructor`.

The client and server share an Effect HttpApi and an Effect RPC group:

- `RoomsApi` exposes `rooms.create({payload: {gameId, inventory}})` through `HttpApiClient`. It uses `POST /api/rooms` and returns HTTP 201 with `RoomSnapshot`. IDs are 32 lowercase hexadecimal characters from a cryptographically random UUIDv4.
- `RoomRpcs` uses Effect RPC with NDJSON over a WebSocket at `/api/rooms/:id?gameId=...`. Missing rooms and mismatched games return HTTP 404 before upgrade.
- `watch({gameId})` streams the current `RoomSnapshot` immediately and sends snapshots after accepted patches. Slow subscribers can skip intermediate revisions but receive the latest inventory.
- `patch({type: 'patch', requestId, revision, changes})` sends absolute counts for changed items, not deltas or a replacement inventory. `requestId` is a UUID. A matching revision persists the patch, increments the revision, and publishes the new snapshot before returning `{type: 'state', ...snapshot, requestId}`.
- A stale revision returns `{type: 'conflict', ...snapshot, requestId}` only to the caller. Room limits return `{type: 'error', message}`. Effect RPC rejects malformed requests through its typed protocol without changing inventory or revision.

RPC correlates replies with calls. The `watch` stream contains snapshots, not patch acknowledgments. Connection resources belong to an Effect scope and close when that scope closes. Build the protocol layer in that scope with `Layer.build` before constructing the RPC client.

Each room has a SQLite-backed Alchemy Durable Object. Its Effect semaphore serializes revision checks, persistence, and publication. WebSockets use the standard Effect Socket adapter, not Durable Object hibernation. Disconnects and restarts require a new connection and `watch` subscription; the latest inventory and revision remain persisted.

Limits are defined in `ROOM_LIMITS`: 2,000 inventory entries, item names of 1–128 UTF-16 code units, 256 KiB of serialized UTF-8 inventory, and 512 KiB per request body or socket frame. A room allows 16 simultaneous connections and 60 schema-valid patch calls per 10-second window, including stale patches. Game IDs contain 1–128 UTF-16 code units. Cross-origin browser writes and upgrades are rejected. Non-browser clients can omit `Origin`. These limits are not a substitute for Cloudflare edge abuse controls on public room creation.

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

The Enshrouded recipes come from the [Official Enshrouded Wiki](https://enshrouded.wiki.gg/) `Ingredients` Cargo table, under CC BY-SA 4.0. Ingredient groups such as "Any Wood" are treated as base resources. The Flame Altar upgrades come from the wiki's Flame Altar page and appear as the items "Flame Level N" and "Altar Level N". Each level takes the one before it, so entering the level you already have under "Have" skips the levels up to it. Survivor requirements are not included. Enshrouded is © Keen Games GmbH. This project is unofficial.

The `itemNames` lookup contains 4,024 internal-name-to-English-label pairs from Enshrouded build `1287369`, provided through [Kiln](https://kiln.nexus). The generator joins the [pinned item catalog](https://github.com/frostdev-ops/frostdev.io/blob/0baad56e7a150d0adb8ce415fe1bfe9dafe8f7ea/public/projects/kiln/datapack-index.json) with its [English game-name data](https://assets.kiln.nexus/v1/names/1287369/en-us.json). Kiln's website source is © 2026 James Kueller, MIT. That license does not relicense the game data; Enshrouded labels remain © Keen Games GmbH. The lookup runs offline in the browser and does not contact Kiln during inventory import. New game items may need a newer source build.
