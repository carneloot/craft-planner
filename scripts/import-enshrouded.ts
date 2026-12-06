import { Duration, Schema } from 'effect'
/**
 * Imports every crafting recipe from the Official Enshrouded Wiki's Cargo
 * `Ingredients` table and writes it as game-agnostic `GameData`.
 *
 * Run with `bun run import:enshrouded` after a game update.
 */
import { writeFile } from 'node:fs/promises'

import { GameData } from '../src/domain/Recipe.ts'

const API = 'https://enshrouded.wiki.gg/api.php'
const OUTPUT = new URL('../public/games/enshrouded.json', import.meta.url)
const PAGE_SIZE = 500

/** A recipe while its ingredient rows are collected. */
interface Recipe {
	id: string
	output: { item: string; qty: number }
	inputs: { item: string; qty: number }[]
	stations: string[]
	time?: Duration.Duration
}

type Row = Record<
	| 'RecipeID'
	| 'CraftedItem'
	| 'CraftedQuantity'
	| 'SourceItem'
	| 'SourceQuantity'
	| 'Crafter'
	| 'Workshop'
	| 'Workshop2'
	| 'CraftingTime',
	string | null
>

async function fetchRows(): Promise<Row[]> {
	const rows: Row[] = []
	for (let offset = 0; ; offset += PAGE_SIZE) {
		const params = new URLSearchParams({
			action: 'cargoquery',
			tables: 'Ingredients',
			fields:
				'RecipeID,CraftedItem,CraftedQuantity,SourceItem,SourceQuantity,Crafter,Workshop,Workshop2,CraftingTime',
			order_by: 'RecipeID,SourceItem',
			limit: String(PAGE_SIZE),
			offset: String(offset),
			format: 'json',
		})
		const response = await fetch(`${API}?${params}`, {
			headers: { 'User-Agent': 'craft-planner/0.1 (recipe importer)' },
		})
		if (!response.ok) throw new Error(`Wiki API: HTTP ${response.status}`)
		const body = (await response.json()) as {
			cargoquery?: { title: Row }[]
		}
		const page = (body.cargoquery ?? []).map((entry) => entry.title)
		rows.push(...page)
		console.log(`Fetched ${rows.length} ingredient rows`)
		if (page.length < PAGE_SIZE) return rows
	}
}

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
				id,
				output: { item, qty: quantity(row.CraftedQuantity) },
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
			recipe.inputs.push({ item: source, qty: quantity(row.SourceQuantity) })
	}
	return [...recipes.values()]
}

/**
 * The wiki sometimes names an ingredient in the singular while its recipe
 * uses the plural ("Copper Bar" and "Copper Bars"). Without merging them,
 * the planner would treat the ingredient as a raw resource.
 */
function mergePluralAliases(recipes: Recipe[]) {
	const crafted = new Set(recipes.map((recipe) => recipe.output.item))
	const aliases = new Map<string, string>()
	for (const recipe of recipes) {
		for (const input of recipe.inputs) {
			if (crafted.has(input.item)) continue
			const match = [
				`${input.item}s`,
				`${input.item}es`,
				input.item.replace(/s$/, ''),
			].find((candidate) => candidate !== input.item && crafted.has(candidate))
			if (match) {
				aliases.set(input.item, match)
				input.item = match
			}
		}
	}
	for (const [from, to] of aliases) console.log(`Alias: ${from} -> ${to}`)
}

/**
 * The Flame Altar's upgrades from the wiki page, as recipes for the items
 * "Flame Level N" and "Altar Level N". Each level after the first upgrade
 * takes the level before it, so owning a level skips everything up to it.
 * Survivor counts are a requirement, not a cost, so they are left out.
 */
async function fetchAltarUpgrades(): Promise<Recipe[]> {
	const params = new URLSearchParams({
		action: 'parse',
		page: 'Flame_Altar',
		prop: 'wikitext',
		format: 'json',
	})
	const response = await fetch(`${API}?${params}`, {
		headers: { 'User-Agent': 'craft-planner/0.1 (recipe importer)' },
	})
	if (!response.ok) throw new Error(`Wiki API: HTTP ${response.status}`)
	const body = (await response.json()) as {
		parse: { wikitext: { '*': string } }
	}
	const text = body.parse.wikitext['*']
	const upgrade = (
		name: string,
		level: number,
		inputs: Recipe['inputs']
	): Recipe => ({
		id: `${name} ${level}`,
		output: { item: `${name} ${level}`, qty: 1 },
		inputs: [
			...inputs,
			...(level > 2 ? [{ item: `${name} ${level - 1}`, qty: 1 }] : []),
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
					item: item ?? '',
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
			{ item: (item ?? '').trim(), qty: quantity(qty ?? null) },
		])
	)
	if (flame.length === 0 || altar.length === 0)
		throw new Error('Flame Altar page: upgrade tables not found')
	console.log(`Parsed ${flame.length} Flame and ${altar.length} Altar levels`)
	return [...flame, ...altar]
}

const rows = await fetchRows()
const recipes = [...groupRecipes(rows), ...(await fetchAltarUpgrades())]
mergePluralAliases(recipes)
recipes.sort(
	(a, b) =>
		a.output.item.localeCompare(b.output.item) || a.id.localeCompare(b.id)
)

const data: GameData = {
	id: 'enshrouded',
	name: 'Enshrouded',
	source: {
		name: 'Official Enshrouded Wiki',
		url: 'https://enshrouded.wiki.gg/',
		license: 'CC BY-SA 4.0',
	},
	importedAt: new Date().toISOString().slice(0, 10),
	recipes,
}
await writeFile(
	OUTPUT,
	`${JSON.stringify(Schema.encodeSync(GameData)(data), null, '\t')}\n`
)
console.log(`Wrote ${recipes.length} recipes to ${OUTPUT.pathname}`)
