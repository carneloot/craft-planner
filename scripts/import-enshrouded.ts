/**
 * Imports every crafting recipe from the Official Enshrouded Wiki's Cargo
 * `Ingredients` table and writes it as game-agnostic `GameData`.
 *
 * Run with `bun run import:enshrouded` after a game update.
 */
import { writeFile } from 'node:fs/promises'

import type { GameData } from '../src/domain/Recipe.ts'

const API = 'https://enshrouded.wiki.gg/api.php'
const OUTPUT = new URL('../public/games/enshrouded.json', import.meta.url)
const PAGE_SIZE = 500

/** A recipe while its ingredient rows are collected. */
interface Recipe {
	id: string
	output: { item: string; qty: number }
	inputs: { item: string; qty: number }[]
	stations: string[]
	time?: string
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
				...(time ? { time } : {}),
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

const rows = await fetchRows()
const recipes = groupRecipes(rows)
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
await writeFile(OUTPUT, `${JSON.stringify(data, null, '\t')}\n`)
console.log(`Wrote ${recipes.length} recipes to ${OUTPUT.pathname}`)
