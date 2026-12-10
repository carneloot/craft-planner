/**
 * Imports every crafting recipe from the Official Enshrouded Wiki's Cargo
 * `Ingredients` table and writes it as game-agnostic `GameData`.
 *
 * Run with `bun run import enshrouded` after a game update.
 */
import { Console, DateTime, Duration, Effect, Schema } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'

import { GameData, GameId, ItemId, RecipeId } from '../src/domain/Recipe.ts'
import { ImportError, sourceClient, writeJson } from './lib/importer.ts'

const WIKI = 'https://enshrouded.wiki.gg'
const OUTPUT = new URL('../public/games/enshrouded.json', import.meta.url)
const PAGE_SIZE = 500

/** A recipe while its ingredient rows are collected. */
interface Recipe {
	id: RecipeId
	output: { item: ItemId; qty: number }
	inputs: { item: ItemId; qty: number }[]
	stations: string[]
	time?: Duration.Duration
}

const Field = Schema.NullOr(Schema.String)
const Row = Schema.Struct({
	RecipeID: Field,
	CraftedItem: Field,
	CraftedQuantity: Field,
	SourceItem: Field,
	SourceQuantity: Field,
	Crafter: Field,
	Workshop: Field,
	Workshop2: Field,
	CraftingTime: Field,
})
type Row = typeof Row.Type
const CargoPage = Schema.Struct({
	cargoquery: Schema.optionalKey(Schema.Array(Schema.Struct({ title: Row }))),
})

const fetchRows = Effect.fnUntraced(function* (client: HttpClient.HttpClient) {
	const rows: Row[] = []
	for (let offset = 0; ; offset += PAGE_SIZE) {
		const body = yield* client
			.get('/api.php', {
				urlParams: {
					action: 'cargoquery',
					tables: 'Ingredients',
					fields:
						'RecipeID,CraftedItem,CraftedQuantity,SourceItem,SourceQuantity,Crafter,Workshop,Workshop2,CraftingTime',
					order_by: 'RecipeID,SourceItem',
					limit: String(PAGE_SIZE),
					offset: String(offset),
					format: 'json',
				},
			})
			.pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(CargoPage)))
		const page = (body.cargoquery ?? []).map((entry) => entry.title)
		rows.push(...page)
		yield* Console.log(`Fetched ${rows.length} ingredient rows`)
		if (page.length < PAGE_SIZE) return rows
	}
})

const clean = (value: string | null) => value?.trim() ?? ''
const quantity = (value: string | null) => {
	const parsed = Number.parseFloat(clean(value))
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

/** Wiki times use "M:SS" or "H:MM:SS"; other labels mean instant. */
function craftingTime(time: string): Duration.Duration {
	return Duration.seconds(
		/^\d+(:\d{1,2})+$/.test(time)
			? time.split(':').reduce((total, part) => total * 60 + Number(part), 0)
			: 0
	)
}

function groupRecipes(rows: Row[]): Recipe[] {
	const recipes = new Map<string, Recipe>()
	for (const row of rows) {
		const id = clean(row.RecipeID)
		const item = clean(row.CraftedItem)
		if (!id || !item) continue
		let recipe = recipes.get(id)
		if (!recipe) {
			const time = clean(row.CraftingTime)
			recipe = {
				id: RecipeId.make(id),
				output: { item: ItemId.make(item), qty: quantity(row.CraftedQuantity) },
				inputs: [],
				stations: [row.Crafter, row.Workshop, row.Workshop2]
					.map(clean)
					.filter(Boolean),
				...(time ? { time: craftingTime(time) } : {}),
			}
			recipes.set(id, recipe)
		}
		const source = clean(row.SourceItem)
		if (source)
			recipe.inputs.push({
				item: ItemId.make(source),
				qty: quantity(row.SourceQuantity),
			})
	}
	return [...recipes.values()]
}

/**
 * The Flame Altar's upgrades from the wiki page, as recipes for the items
 * "Flame Level N" and "Altar Level N". Each level after the first upgrade
 * takes the level before it, so owning a level skips everything up to it.
 * Survivor counts are a requirement, not a cost, so they are left out.
 */
const AltarPage = Schema.Struct({
	parse: Schema.Struct({
		wikitext: Schema.Struct({ '*': Schema.String }),
	}),
})

const fetchAltarUpgrades = Effect.fnUntraced(function* (
	client: HttpClient.HttpClient
) {
	const body = yield* client
		.get('/api.php', {
			urlParams: {
				action: 'parse',
				page: 'Flame_Altar',
				prop: 'wikitext',
				format: 'json',
			},
		})
		.pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(AltarPage)))
	const text = body.parse.wikitext['*']
	const upgrade = (
		name: string,
		level: number,
		inputs: Recipe['inputs']
	): Recipe => ({
		id: RecipeId.make(`${name} ${level}`),
		output: { item: ItemId.make(`${name} ${level}`), qty: 1 },
		inputs: [
			...inputs,
			...(level > 2
				? [{ item: ItemId.make(`${name} ${level - 1}`), qty: 1 }]
				: []),
		],
		stations: ['Flame Altar'],
	})

	const flame = [
		...text.matchAll(
			/\{\{Flame Altar\s*\|\s*Title\s*=\s*Flame Level (\d+)[\s\S]*?\|\s*Ingredients\s*=\s*([^\n}]+)/g
		),
	].map(([, level, ingredients]) =>
		upgrade(
			'Flame Level',
			Number(level),
			(ingredients ?? '')
				.split(',')
				.map((part) => part.split(':').map((value) => value.trim()))
				.filter(([item]) => item && item !== 'Survivors')
				.map(([item, qty]) => ({
					item: ItemId.make(item ?? ''),
					qty: quantity(qty ?? null),
				}))
		)
	)
	const altar = [
		...text.matchAll(
			/\|Level (\d+)\|\|[^|]*\|\|(\d+) \{\{item\+iconright\|([^}|]+)\}\}/g
		),
	].map(([, level, qty, item]) =>
		upgrade('Altar Level', Number(level), [
			{ item: ItemId.make((item ?? '').trim()), qty: quantity(qty ?? null) },
		])
	)
	if (flame.length === 0 || altar.length === 0)
		return yield* new ImportError({
			message: 'Flame Altar page: upgrade tables not found',
		})
	yield* Console.log(
		`Parsed ${flame.length} Flame and ${altar.length} Altar levels`
	)
	return [...flame, ...altar]
})

/** Writes the wiki's recipes as staging data with raw item labels. */
export const importEnshroudedWiki = Effect.gen(function* () {
	const client = yield* sourceClient(
		WIKI,
		'craft-planner/0.1 (recipe importer)'
	)
	const rows = yield* fetchRows(client)
	const recipes = [
		...groupRecipes(rows),
		...(yield* fetchAltarUpgrades(client)),
	]
	recipes.sort(
		(a, b) =>
			a.output.item.localeCompare(b.output.item) || a.id.localeCompare(b.id)
	)

	// Staging data only: `import enshrouded` immediately runs the pinned catalog
	// resolver, which replaces wiki labels with stable IDs and fills items.
	// Do not guess plural aliases here; title differences belong in the curated
	// internal-name mapping used by import-enshrouded-item-names.ts.
	const data = {
		id: GameId.make('enshrouded'),
		name: 'Enshrouded',
		source: {
			name: 'Official Enshrouded Wiki',
			url: `${WIKI}/`,
			license: 'CC BY-SA 4.0',
		},
		importedAt: DateTime.formatIso(yield* DateTime.now).slice(0, 10),
		recipes,
		items: {},
	}
	yield* writeJson(OUTPUT, GameData, data)
	yield* Console.log(`Wrote ${recipes.length} recipes to ${OUTPUT.pathname}`)
})
