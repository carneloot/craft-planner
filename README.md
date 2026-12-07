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

## Adding a game

1. Write an import script that produces `GameData` JSON in `public/games/<id>.json`.
2. Add the game to `games` in `src/App.ts`.

## Deployment

Pushes to `main` deploy through Alchemy in GitHub Actions after lint, tests, and the build pass. The `production` environment needs the `OP_SERVICE_ACCOUNT_TOKEN` secret for a 1Password service account with access to:

- Vault: `Secrets`
- Item: `craft-planner`
- Fields: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`

The site deploys as the `craft-planner` Worker at [craft.carneloot.com](https://craft.carneloot.com). The Cloudflare token needs Workers Routes and DNS edit access on the `carneloot.com` zone.

## Data

The Enshrouded recipes come from the [Official Enshrouded Wiki](https://enshrouded.wiki.gg/) `Ingredients` Cargo table, under CC BY-SA 4.0. Ingredient groups such as "Any Wood" are treated as base resources. The Flame Altar upgrades come from the wiki's Flame Altar page and appear as the items "Flame Level N" and "Altar Level N". Each level takes the one before it, so entering the level you already have under "Have" skips the levels up to it. Survivor requirements are not included. Enshrouded is © Keen Games GmbH. This project is unofficial.

The `itemNames` lookup contains 4,024 internal-name-to-English-label pairs from Enshrouded build `1287369`, provided through [Kiln](https://kiln.nexus). The generator joins the [pinned item catalog](https://github.com/frostdev-ops/frostdev.io/blob/0baad56e7a150d0adb8ce415fe1bfe9dafe8f7ea/public/projects/kiln/datapack-index.json) with its [English game-name data](https://assets.kiln.nexus/v1/names/1287369/en-us.json). Kiln's website source is © 2026 James Kueller, MIT. That license does not relicense the game data; Enshrouded labels remain © Keen Games GmbH. The lookup runs offline in the browser and does not contact Kiln during inventory import. New game items may need a newer source build.
