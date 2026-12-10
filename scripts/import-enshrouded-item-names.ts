import { Console, Effect, Schema } from 'effect'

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
import {
	latestCommit,
	githubClient,
	ImportError,
	readText,
	sourceClient,
	writeJson,
} from './lib/importer.ts'

// Join Kiln's internal-name catalog with its English game labels by numeric ID.
// The catalog follows its repository's main branch and names the game build,
// which selects the labels. The output records both. See README.md.
const CATALOG_BRANCH = 'main'
const CATALOG_REPO = 'frostdev-ops/frostdev.io'
const CATALOG_PATH = 'public/projects/kiln/datapack-index.json'
const OUTPUT = new URL('../public/games/enshrouded.json', import.meta.url)
const Catalog = Schema.Struct({
	format: Schema.Literal(1),
	kind: Schema.Literal('kiln.catalog'),
	game: Schema.Struct({
		build: Schema.String.check(Schema.isPattern(/^\d+$/)),
	}),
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
const Names = Schema.Struct({
	format: Schema.Literal(1),
	kind: Schema.Literal('names'),
	build: Schema.String,
	language: Schema.Literal('en-us'),
	names: Schema.Struct({
		items: Schema.Record(Schema.String, Schema.NonEmptyString),
	}),
})
const Item = Schema.Struct({ name: Schema.NonEmptyString })
// The wiki importer intentionally emits raw labels. This staging schema also
// accepts already-resolved data, without deriving identity from display names.
const ImportedGame = Schema.Struct({
	...GameData.fields,
	items: Schema.optionalKey(Schema.Record(Schema.String, Item)),
	// Generated groups are rebuilt below, not accepted as source definitions.
	ingredientGroups: Schema.optionalKey(Schema.Unknown),
})

/**
 * Resolves the staging file's wiki labels against the latest Kiln catalog and
 * the English labels for the game build it names.
 */
export const importEnshroudedNames = Effect.gen(function* () {
	const userAgent = 'craft-planner/0.1 (recipe importer)'
	const head = yield* latestCommit(
		yield* githubClient(userAgent),
		CATALOG_REPO,
		CATALOG_BRANCH,
		[CATALOG_PATH]
	)
	const catalog = yield* (yield* sourceClient(
		'https://raw.githubusercontent.com',
		userAgent
	))
		.get(`/${CATALOG_REPO}/${head.sha}/${CATALOG_PATH}`)
		.pipe(
			Effect.flatMap((response) => response.text),
			Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Catalog)))
		)
	const BUILD = catalog.game.build
	const labels = 'https://assets.kiln.nexus'
	const namesPath = `/v1/names/${BUILD}/en-us.json`
	const namesUrl = `${labels}${namesPath}`
	const names = yield* (yield* sourceClient(labels, userAgent))
		.get(namesPath)
		.pipe(
			Effect.flatMap((response) => response.text),
			Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Names)))
		)
	if (names.build !== BUILD)
		return yield* new ImportError({
			message: `${namesUrl}: labels are for build ${names.build}, not ${BUILD}`,
		})
	const game = yield* Schema.decodeUnknownEffect(
		Schema.fromJsonString(ImportedGame)
	)(yield* readText(OUTPUT))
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
			return yield* new ImportError({
				message: `Invalid unsigned item ID: ${item.id}`,
			})
		const id = String(numeric)
		if (byInternal.has(item.name) || nativeIds.has(id))
			return yield* new ImportError({
				message: `Duplicate catalog item: ${item.name} / ${id}`,
			})
		byInternal.set(item.name, id)
		nativeIds.add(id)
		const name = names.names.items[id]
		items[id] = { name: name ?? item.name }
		if (name) byEnglish.set(name, [...(byEnglish.get(name) ?? []), id])
		if (crafted.has(item.name)) craftedIds.add(id)
	}
	const nativeId = Effect.fnUntraced(function* (internal: string) {
		const id = byInternal.get(internal)
		if (!id)
			return yield* new ImportError({
				message: `Curated item absent from pinned catalog: ${internal}`,
			})
		return ItemId.make(id)
	})
	for (const internal of Object.values(wikiItems)) yield* nativeId(internal)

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
	for (const [label, { internal, tiers }] of Object.entries(
		wikiWeaponVariants
	)) {
		for (const [index, tier] of tiers.entries()) {
			const name = internal.replace('{tier}', String(tier))
			if (!crafted.has(name))
				return yield* new ImportError({
					message: `Curated weapon is not a catalog recipe output: ${name}`,
				})
			const id = yield* nativeId(name)
			const level = weaponLevels[tier]
			if (!level)
				return yield* new ImportError({
					message: `Unmapped weapon tier: ${tier}`,
				})
			const englishName = names.names.items[id]
			if (!englishName)
				return yield* new ImportError({
					message: `Missing English weapon name: ${name}`,
				})
			// Reapply verified level labels after every catalog-name refresh. The
			// underlying English names are identical across these distinct items.
			items[id] = { name: `${englishName} (Level ${level})` }
			// Cargo escapes apostrophes in RecipeID but not in CraftedItem.
			variantItems.set(`${label.replaceAll("'", '&#39;')}${index + 1}`, id)
		}
	}
	const resolve = Effect.fnUntraced(function* (
		label: string,
		recipeId?: string
	) {
		// Never re-resolve a native ID by its label during a names-only refresh.
		if (
			/^(?:0|[1-9]\d*)$/.test(label) ||
			/^(?:group|progress|wiki):/.test(label)
		) {
			if (!items[label])
				return yield* new ImportError({
					message: `Assigned item ID missing from items: ${label}`,
				})
			if (label.startsWith('wiki:')) {
				const title = decodeURIComponent(label.slice(5))
				const reason = wikiUnresolved[title]
				if (!reason)
					return yield* new ImportError({
						message: `Unlisted wiki placeholder: ${label}`,
					})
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
			if (!id)
				return yield* new ImportError({
					message: `Unmapped weapon recipe variant: ${recipeId}`,
				})
			decisions.set(
				recipeId,
				`${label} -> ${id} (verified wiki level / catalog tier)`
			)
		} else if (wikiItems[label]) {
			id = yield* nativeId(wikiItems[label])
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
				return yield* new ImportError({
					message: `Unresolved wiki item ${label}: ${reason}. Add a verified native mapping or an explicit wikiUnresolved entry.`,
				})
			id = `wiki:${encodeURIComponent(label)}`
			unresolved.set(label, explanation)
		}
		items[id] ??= { name: label }
		return ItemId.make(id)
	})
	const recipes = []
	for (const recipe of game.recipes) {
		const output = yield* resolve(recipe.output.item, recipe.id)
		const inputs = []
		for (const input of recipe.inputs)
			inputs.push({ item: yield* resolve(input.item), qty: input.qty })
		recipes.push({
			...recipe,
			output: { ...recipe.output, item: output },
			inputs,
		})
	}
	// Rebuild from curated internal names on every import, including names-only
	// refreshes. Never retain stale memberships from the previous generated file.
	const ingredientGroups: Record<string, IngredientGroup> = {}
	for (const [group, definition] of Object.entries(wikiIngredientGroups)) {
		if (!group.startsWith('group:') || !items[group])
			return yield* new ImportError({
				message: `Curated ingredient group missing from items: ${group}`,
			})
		if (wikiIngredientGroupsUnresolved[group])
			return yield* new ImportError({
				message: `Ingredient group is both resolved and unresolved: ${group}`,
			})
		if (definition.mode !== 'batches') {
			const members: ItemId[] = []
			for (const member of definition.members)
				members.push(yield* nativeId(member))
			if (!members.length || new Set(members).size !== members.length)
				return yield* new ImportError({
					message: `Empty or duplicate ingredient group members: ${group}`,
				})
			ingredientGroups[group] = { mode: definition.mode, members }
			continue
		}
		const costs: Record<string, { item: ItemId; qty: number }[]> = {}
		if (!Object.keys(definition.costs).length)
			return yield* new ImportError({
				message: `Empty batch cost tables: ${group}`,
			})
		for (const [required, table] of Object.entries(definition.costs)) {
			if (
				!/^[1-9]\d*$/.test(required) ||
				!Number.isSafeInteger(Number(required))
			)
				return yield* new ImportError({
					message: `Invalid batch cost key: ${group} / ${required}`,
				})
			if (!table.length)
				return yield* new ImportError({
					message: `Empty batch cost table: ${group} / ${required}`,
				})
			costs[required] = []
			for (const { item, qty } of table) {
				const member = yield* nativeId(item)
				if (!Number.isSafeInteger(qty) || qty <= 0)
					return yield* new ImportError({
						message: `Invalid batch cost quantity: ${group} / ${required} / ${item}: ${qty}`,
					})
				costs[required].push({ item: member, qty })
			}
			if (
				new Set(costs[required].map(({ item }) => item)).size !== table.length
			)
				return yield* new ImportError({
					message: `Duplicate batch cost members: ${group} / ${required}`,
				})
		}
		ingredientGroups[group] = { mode: 'batches', costs }
	}
	for (const recipe of recipes) {
		for (const input of recipe.inputs) {
			const group = ingredientGroups[input.item]
			if (group?.mode === 'batches' && !group.costs[String(input.qty)])
				return yield* new ImportError({
					message: `Missing verified batch cost table: ${recipe.id} / ${input.item} / ${input.qty}`,
				})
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
			return yield* new ImportError({
				message: `Unverified ingredient group needs an explicit decision: ${group}`,
			})
		yield* Console.warn(`Unresolved ingredient group: ${group}: ${reason}`)
	}
	const recipeOutputs: Record<EngineRecipeId, ItemId> = {}
	for (const recipe of catalog.sections.recipes) {
		// Upgrades and multi-output recipes cannot identify a single output item.
		if (recipe.outputs.length !== 1) continue
		const output = recipe.outputs[0]
		if (output)
			recipeOutputs[EngineRecipeId.make(String(Number(recipe.id)))] =
				yield* nativeId(output.item)
	}
	const resolved = {
		...game,
		source: {
			...game.source,
			inputs: [
				{
					name: `Kiln item catalog, build ${BUILD}`,
					url: `https://github.com/${CATALOG_REPO}/blob/${head.sha}/${CATALOG_PATH}`,
				},
				{ name: `Kiln English labels, build ${BUILD}`, url: namesUrl },
			],
		},
		recipes,
		items,
		recipeOutputs,
		ingredientGroups,
	}
	yield* writeJson(OUTPUT, GameData, resolved)
	for (const decision of [...decisions.values()].sort())
		yield* Console.log(`Resolved: ${decision}`)
	for (const [label, reason] of [...unresolved].sort(([a], [b]) =>
		a.localeCompare(b)
	))
		yield* Console.warn(`Unresolved: ${label}: ${reason}`)
	yield* Console.log(
		`Wrote ${recipes.length} recipes, ${catalog.sections.items.length} distinct native items, ${Object.keys(items).length} total items, ${Object.keys(ingredientGroups).length} ingredient groups, ${unresolved.size} unresolved wiki labels; build ${BUILD}`
	)
})
