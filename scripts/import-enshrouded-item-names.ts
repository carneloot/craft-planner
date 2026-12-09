import { Schema } from 'effect'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

import {
	EngineRecipeId,
	GameData,
	type IngredientGroup,
	ItemId,
} from '../src/domain/Recipe.ts'
import {
	wikiIngredientGroups,
	wikiIngredientGroupsUnresolved,
	wikiItems,
	wikiUnresolved,
	wikiWeaponVariants,
} from './enshrouded-item-mapping.ts'

// Join Kiln's internal-name catalog with its English game labels by numeric ID.
// Pinned sources make this reproducible. See README.md for attribution.
const BUILD = '1287369'
const REVISION = '0baad56e7a150d0adb8ce415fe1bfe9dafe8f7ea'
const OUTPUT = new URL('../public/games/enshrouded.json', import.meta.url)
// Local copies still undergo the same checksum validation as downloads.
const { values } = parseArgs({
	options: { catalog: { type: 'string' }, names: { type: 'string' } },
})
const sources = [
	{
		url: `https://raw.githubusercontent.com/frostdev-ops/frostdev.io/${REVISION}/public/projects/kiln/datapack-index.json`,
		file: values.catalog,
		hash: '3a3c39098de5fe86d9d786309e4179dada1b0eaf',
		algorithm: 'sha1',
	},
	{
		url: `https://assets.kiln.nexus/v1/names/${BUILD}/en-us.json`,
		file: values.names,
		hash: 'f779e4f1925f81fd6da57fcf6e52376e1b9883f5a61a8c03cbb990321639f304',
		algorithm: 'sha256',
	},
]
const [catalogText, namesText] = await Promise.all(
	sources.map(async ({ url, file, hash, algorithm }) => {
		const text = await (async () => {
			if (file) return readFile(file, 'utf8')
			const response = await fetch(url)
			if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
			return response.text()
		})()
		const digest = createHash(algorithm)
		if (algorithm === 'sha1') digest.update(`blob ${Buffer.byteLength(text)}\0`)
		if (digest.update(text).digest('hex') !== hash)
			throw new Error(`${url}: source checksum changed`)
		return text
	})
)
const catalog = Schema.decodeUnknownSync(
	Schema.Struct({
		format: Schema.Literal(1),
		kind: Schema.Literal('kiln.catalog'),
		game: Schema.Struct({ build: Schema.Literal(BUILD) }),
		sections: Schema.Struct({
			items: Schema.Array(
				Schema.Struct({ name: Schema.NonEmptyString, id: Schema.String })
			),
			recipes: Schema.Array(
				Schema.Struct({
					id: Schema.String.check(Schema.isPattern(/^0x[0-9a-f]{8}$/i)),
					outputs: Schema.Array(
						Schema.Struct({ item: Schema.NonEmptyString, count: Schema.Number })
					),
				})
			),
		}),
	})
)(JSON.parse(catalogText ?? ''))
const names = Schema.decodeUnknownSync(
	Schema.Struct({
		format: Schema.Literal(1),
		kind: Schema.Literal('names'),
		build: Schema.Literal(BUILD),
		language: Schema.Literal('en-us'),
		names: Schema.Struct({
			items: Schema.Record(Schema.String, Schema.NonEmptyString),
		}),
	})
)(JSON.parse(namesText ?? ''))
const Item = Schema.Struct({ name: Schema.NonEmptyString })
// The wiki importer intentionally emits raw labels. This staging schema also
// accepts already-resolved data, without deriving identity from display names.
const ImportedGame = Schema.Struct({
	...GameData.fields,
	items: Schema.optionalKey(Schema.Record(Schema.String, Item)),
	// Generated groups are rebuilt below, not accepted as source definitions.
	ingredientGroups: Schema.optionalKey(Schema.Unknown),
})
const game = Schema.decodeUnknownSync(ImportedGame)(
	JSON.parse(await readFile(OUTPUT, 'utf8'))
)
const items: Record<string, { name: string }> = { ...game.items }
const byInternal = new Map<string, string>()
const byEnglish = new Map<string, string[]>()
const nativeIds = new Set<string>()
const crafted = new Set(
	catalog.sections.recipes.flatMap((recipe) =>
		recipe.outputs.map((output) => output.item)
	)
)
const craftedIds = new Set<string>()
for (const item of catalog.sections.items) {
	const numeric = Number(item.id)
	if (
		!/^(?:0x[\da-f]+|\d+)$/i.test(item.id) ||
		!Number.isSafeInteger(numeric) ||
		numeric < 0 ||
		numeric > 0xffffffff
	)
		throw new Error(`Invalid unsigned item ID: ${item.id}`)
	const id = String(numeric)
	if (byInternal.has(item.name) || nativeIds.has(id))
		throw new Error(`Duplicate catalog item: ${item.name} / ${id}`)
	byInternal.set(item.name, id)
	nativeIds.add(id)
	const name = names.names.items[id]
	items[id] = { name: name ?? item.name }
	if (name) byEnglish.set(name, [...(byEnglish.get(name) ?? []), id])
	if (crafted.has(item.name)) craftedIds.add(id)
}
const nativeId = (internal: string) => {
	const id = byInternal.get(internal)
	if (!id)
		throw new Error(`Curated item absent from pinned catalog: ${internal}`)
	return ItemId.make(id)
}
for (const internal of Object.values(wikiItems)) nativeId(internal)

const outputLabels = new Set<string>(
	game.recipes.map((recipe) => recipe.output.item)
)
const unresolved = new Map<string, string>()
const decisions = new Map<string, string>()
const variantItems = new Map<string, string>()
const weaponLevels: Record<number, number> = {
	1: 6,
	2: 11,
	3: 16,
	4: 21,
	5: 26,
	6: 36,
	7: 46,
}
for (const [label, { internal, tiers }] of Object.entries(wikiWeaponVariants)) {
	for (const [index, tier] of tiers.entries()) {
		const name = internal.replace('{tier}', String(tier))
		if (!crafted.has(name))
			throw new Error(`Curated weapon is not a catalog recipe output: ${name}`)
		const id = nativeId(name)
		const level = weaponLevels[tier]
		if (!level) throw new Error(`Unmapped weapon tier: ${tier}`)
		const englishName = names.names.items[id]
		if (!englishName) throw new Error(`Missing English weapon name: ${name}`)
		// Reapply verified level labels after every catalog-name refresh. The
		// underlying English names are identical across these distinct items.
		items[id] = { name: `${englishName} (Level ${level})` }
		// Cargo escapes apostrophes in RecipeID but not in CraftedItem.
		variantItems.set(`${label.replaceAll("'", '&#39;')}${index + 1}`, id)
	}
}
function resolve(label: string, recipeId?: string): ItemId {
	// Never re-resolve a native ID by its label during a names-only refresh.
	if (
		/^(?:0|[1-9]\d*)$/.test(label) ||
		/^(?:group|progress|wiki):/.test(label)
	) {
		if (!items[label])
			throw new Error(`Assigned item ID missing from items: ${label}`)
		if (label.startsWith('wiki:')) {
			const title = decodeURIComponent(label.slice(5))
			const reason = wikiUnresolved[title]
			if (!reason) throw new Error(`Unlisted wiki placeholder: ${label}`)
			unresolved.set(title, reason)
		}
		return ItemId.make(label)
	}
	let id: string | undefined
	let reason: string | undefined
	const progression = /^(Flame|Altar) Level (\d+)$/.exec(label)
	if (progression)
		id = `progress:${progression[1]?.toLowerCase()}:${progression[2]}`
	else if (label.startsWith('Any '))
		id = `group:${label.toLowerCase().replaceAll(' ', '-')}`
	else if (recipeId && wikiWeaponVariants[label]) {
		id = variantItems.get(recipeId)
		if (!id) throw new Error(`Unmapped weapon recipe variant: ${recipeId}`)
		decisions.set(
			recipeId,
			`${label} -> ${id} (verified wiki level / catalog tier)`
		)
	} else if (wikiItems[label]) {
		id = nativeId(wikiItems[label])
		decisions.set(label, `${label} -> ${id} (curated internal name)`)
	} else {
		const matches = byEnglish.get(label) ?? []
		if (matches.length === 1) id = matches[0]
		else if (matches.length > 1 && outputLabels.has(label)) {
			const outputs = matches.filter((candidate) => craftedIds.has(candidate))
			if (outputs.length === 1) {
				id = outputs[0]
				decisions.set(
					label,
					`${label} -> ${id} (only matching catalog recipe output; other native IDs remain distinct)`
				)
			}
		}
		if (!id)
			reason = matches.length
				? `ambiguous English label (${matches.join(', ')})`
				: `no English label or curated internal-name match in build ${BUILD}`
	}
	if (!id) {
		// Lossless page-title encoding avoids slug collisions. This namespace is
		// explicitly non-native and remains stable until deliberately reconciled.
		const explanation = wikiUnresolved[label]
		if (!explanation)
			throw new Error(
				`Unresolved wiki item ${label}: ${reason}. Add a verified native mapping or an explicit wikiUnresolved entry.`
			)
		id = `wiki:${encodeURIComponent(label)}`
		unresolved.set(label, explanation)
	}
	items[id] ??= { name: label }
	return ItemId.make(id)
}
const recipes = game.recipes.map((recipe) => ({
	...recipe,
	output: { ...recipe.output, item: resolve(recipe.output.item, recipe.id) },
	inputs: recipe.inputs.map((input) => ({
		item: resolve(input.item),
		qty: input.qty,
	})),
}))
// Rebuild from curated internal names on every import, including names-only
// refreshes. Never retain stale memberships from the previous generated file.
const ingredientGroups: Record<string, IngredientGroup> = {}
for (const [group, definition] of Object.entries(wikiIngredientGroups)) {
	if (!group.startsWith('group:') || !items[group])
		throw new Error(`Curated ingredient group missing from items: ${group}`)
	if (wikiIngredientGroupsUnresolved[group])
		throw new Error(
			`Ingredient group is both resolved and unresolved: ${group}`
		)
	if (definition.mode !== 'batches') {
		const members = definition.members.map(nativeId)
		if (!members.length || new Set(members).size !== members.length)
			throw new Error(`Empty or duplicate ingredient group members: ${group}`)
		ingredientGroups[group] = { mode: definition.mode, members }
		continue
	}
	const costs: Record<string, { item: ItemId; qty: number }[]> = {}
	if (!Object.keys(definition.costs).length)
		throw new Error(`Empty batch cost tables: ${group}`)
	for (const [required, table] of Object.entries(definition.costs)) {
		if (!/^[1-9]\d*$/.test(required) || !Number.isSafeInteger(Number(required)))
			throw new Error(`Invalid batch cost key: ${group} / ${required}`)
		if (!table.length)
			throw new Error(`Empty batch cost table: ${group} / ${required}`)
		costs[required] = table.map(({ item, qty }) => {
			const member = nativeId(item)
			if (!Number.isSafeInteger(qty) || qty <= 0)
				throw new Error(
					`Invalid batch cost quantity: ${group} / ${required} / ${item}: ${qty}`
				)
			return { item: member, qty }
		})
		if (new Set(costs[required].map(({ item }) => item)).size !== table.length)
			throw new Error(`Duplicate batch cost members: ${group} / ${required}`)
	}
	ingredientGroups[group] = { mode: 'batches', costs }
}
for (const recipe of recipes) {
	for (const input of recipe.inputs) {
		const group = ingredientGroups[input.item]
		if (group?.mode === 'batches' && !group.costs[String(input.qty)])
			throw new Error(
				`Missing verified batch cost table: ${recipe.id} / ${input.item} / ${input.qty}`
			)
	}
}
for (const group of new Set(
	recipes.flatMap((recipe) =>
		recipe.inputs
			.map((input) => input.item)
			.filter((id) => id.startsWith('group:'))
	)
)) {
	if (ingredientGroups[group]) continue
	const reason = wikiIngredientGroupsUnresolved[group]
	if (!reason)
		throw new Error(
			`Unverified ingredient group needs an explicit decision: ${group}`
		)
	console.warn(`Unresolved ingredient group: ${group}: ${reason}`)
}
const recipeOutputs: Record<EngineRecipeId, ItemId> = {}
for (const recipe of catalog.sections.recipes) {
	// Upgrades and multi-output recipes cannot identify a single output item.
	if (recipe.outputs.length !== 1) continue
	const output = recipe.outputs[0]
	if (output)
		recipeOutputs[EngineRecipeId.make(String(Number(recipe.id)))] = nativeId(
			output.item
		)
}
const resolved = { ...game, recipes, items, recipeOutputs, ingredientGroups }
const encoded = Schema.encodeSync(GameData)(resolved)
await writeFile(OUTPUT, `${JSON.stringify(encoded, null, '\t')}\n`)
for (const decision of [...decisions.values()].sort())
	console.log(`Resolved: ${decision}`)
for (const [label, reason] of [...unresolved].sort(([a], [b]) =>
	a.localeCompare(b)
))
	console.warn(`Unresolved: ${label}: ${reason}`)
console.log(
	`Wrote ${recipes.length} recipes, ${catalog.sections.items.length} distinct native items, ${Object.keys(items).length} total items, ${Object.keys(ingredientGroups).length} ingredient groups, ${unresolved.size} unresolved wiki labels; build ${BUILD}`
)
