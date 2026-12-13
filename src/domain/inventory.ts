import { DateTime, Effect, Option, Record as Rec, Schema } from 'effect'

import {
	allocateIngredients,
	groupMembers,
	ingredientOptions,
	recipeIngredients,
} from './ingredients.ts'
import {
	EngineRecipeId,
	type GameData,
	type GameId,
	ItemId,
	itemName,
} from './Recipe.ts'

/** A container in an inventory export; a workstation is a container too. */
export const ContainerId = Schema.String.pipe(Schema.brand('ContainerId'))
export type ContainerId = typeof ContainerId.Type

/** The base an inventory export reads. */
export const BaseId = Schema.String.pipe(Schema.brand('BaseId'))
export type BaseId = typeof BaseId.Type

/** An item as the export names it, before aliases map it to an item ID. */
export const ExportItemId = Schema.String.pipe(Schema.brand('ExportItemId'))
export type ExportItemId = typeof ExportItemId.Type

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const isAltarProgress = (gameId: GameId, item: ItemId) =>
	gameId === 'enshrouded' && /^progress:(flame|altar):\d+$/.test(item)

export const Workstation = Schema.Struct({
	state: Schema.Literals([
		'idle',
		'missing-materials',
		'paused',
		'stopped',
		'running',
		'output-full',
	]),
	recipeId: Schema.optionalKey(EngineRecipeId.check(Schema.isNonEmpty())),
})

export const LiveWorkstation = Schema.Struct({
	id: ContainerId,
	name: Schema.String,
	...Workstation.fields,
	/** Estimated output from complete batches of ingredients still in the station. */
	craftable: Schema.optionalKey(Count),
})

/** A known recipe names its output, never a prediction of owned stock. */
export function workstationOutput(
	station: typeof Workstation.Type,
	game: GameData
) {
	const id = station.recipeId
	return (station.state === 'running' || station.state === 'paused') &&
		id &&
		game.recipeOutputs &&
		Object.hasOwn(game.recipeOutputs, id)
		? game.recipeOutputs[id]
		: undefined
}

/** One active batch per running/paused station, never its loaded future batches. */
export function workstationInProgress(
	stations: ReadonlyArray<typeof LiveWorkstation.Type>,
	game: GameData
): Record<ItemId, number> {
	const result: Record<ItemId, number> = {}
	for (const station of stations) {
		const output = workstationOutput(station, game)
		if (!output) continue
		const recipes = game.recipes.filter(
			(recipe) => recipe.output.item === output
		)
		// The output lookup cannot distinguish recipe variants or their batch sizes.
		if (recipes.length !== 1) continue
		result[output] = (result[output] ?? 0) + recipes[0]!.output.qty
	}
	return result
}

function workstationQuantity(
	station: typeof Workstation.Type,
	inventory: Readonly<Record<ItemId, number>>,
	game: GameData
) {
	const output = workstationOutput(station, game)
	if (!output) return undefined
	const recipes = game.recipes.filter((recipe) => recipe.output.item === output)
	// Engine IDs identify outputs, not variants. Never guess an alternate recipe.
	if (recipes.length !== 1) return undefined
	const recipe = recipes[0]!
	if (recipe.inputs.length === 0) return undefined
	let low = 0
	let high = Math.min(
		...recipe.inputs.map((input) => {
			const options = ingredientOptions(input, game.ingredientGroups)
			return Math.floor(
				options.reduce((sum, stock) => sum + (inventory[stock.item] ?? 0), 0) /
					Math.min(...options.map((stock) => stock.qty))
			)
		})
	)
	while (low < high) {
		const batches = Math.ceil((low + high) / 2)
		const inputs = recipeIngredients(recipe, batches)
		const allocation = allocateIngredients(
			inputs,
			inventory,
			game.ingredientGroups
		)
		const demand = new Map<ItemId, number>()
		for (const input of inputs)
			demand.set(input.item, (demand.get(input.item) ?? 0) + input.qty)
		if ([...demand].every(([item, qty]) => allocation.get(item)!.qty >= qty))
			low = batches
		else high = batches - 1
	}
	return low * recipe.output.qty
}

export const workstationLabels: Record<typeof Workstation.Type.state, string> =
	{
		idle: 'Idle',
		'missing-materials': 'Missing materials',
		paused: 'Paused',
		stopped: 'Stopped',
		running: 'Crafting',
		'output-full': 'Output full',
	}

export const InventoryBase = Schema.Struct({
	id: BaseId.check(Schema.isNonEmpty()),
	name: Schema.NonEmptyString,
})

export const InventoryAltar = Schema.Struct({
	id: BaseId.check(Schema.isNonEmpty()),
	name: Schema.NonEmptyString,
	/** Metres from the host. */
	distance: Schema.Number,
})
export type InventoryAltar = typeof InventoryAltar.Type

/** Versioned, read-only snapshot written by the host's export mod. */
export const InventorySnapshot = Schema.Struct({
	version: Schema.Literal(1),
	game: Schema.NonEmptyString,
	exportedAt: Schema.String,
	language: Schema.String,
	base: Schema.optionalKey(InventoryBase),
	live: Schema.optionalKey(
		Schema.Struct({
			session: Schema.NonEmptyString,
			sequence: Count,
			transport: Schema.optionalKey(Schema.Literals(['folder', 'api', 'link'])),
			intervalSeconds: Schema.optionalKey(
				Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))
			),
		})
	),
	diagnostics: Schema.optionalKey(
		Schema.Struct({
			serverProgress: Schema.optionalKey(
				Schema.Record(Schema.String, Schema.Struct({ level: Count }))
			),
		})
	),
	radius: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
	/** Every active altar the scan found, nearest first, for choosing a base. */
	altars: Schema.optionalKey(Schema.Array(InventoryAltar)),
	containers: Schema.Array(
		Schema.Struct({
			id: ContainerId.check(Schema.isNonEmpty()),
			name: Schema.NonEmptyString,
			kind: Schema.Literals(['backpack', 'chest', 'workstation']),
			/** Another player's backpack, which the host cannot craft from. */
			friend: Schema.optionalKey(Schema.Boolean),
			craftingAccessible: Schema.optionalKey(Schema.Boolean),
			workstation: Schema.optionalKey(Workstation),
			items: Schema.Array(
				Schema.Struct({
					id: ExportItemId.check(Schema.isNonEmpty()),
					name: Schema.NonEmptyString,
					qty: Count,
				})
			),
		})
	),
}).check(
	Schema.makeFilter((snapshot) => {
		if (Option.isNone(DateTime.make(snapshot.exportedAt))) return false
		const ids = snapshot.containers.map((container) => container.id)
		if (new Set(ids).size !== ids.length) return false
		if (
			snapshot.containers.some(
				(container) =>
					(container.kind === 'workstation') !== !!container.workstation
			)
		)
			return false
		const total = snapshot.containers.reduce(
			(sum, container) =>
				container.items.reduce((count, item) => count + item.qty, sum),
			0
		)
		return Number.isSafeInteger(total)
	})
)
export type InventorySnapshot = typeof InventorySnapshot.Type

/** Selected live stock, split without changing the planner's total owned count. */
export const InventoryAccess = Schema.Record(
	ItemId,
	Schema.Struct({
		accessible: Count,
		stored: Schema.Array(
			Schema.Struct({
				name: Schema.String,
				qty: Count,
				/** Output currently being made by this source workstation. */
				output: Schema.optionalKey(ItemId),
			})
		),
	})
)
export type InventoryAccess = typeof InventoryAccess.Type

/**
 * All shareable live observations belong here. Both the local UI and rooms carry
 * this whole value, so new fields do not need a separate room/event mapping.
 * Transport handles, pairing tokens, and container selection stay host-local.
 */
export const InventorySync = Schema.Struct({
	stations: Schema.Array(LiveWorkstation).check(Schema.isMaxLength(2000)),
	access: InventoryAccess,
	paused: Schema.Boolean,
	updatedAt: Schema.String.check(
		Schema.makeFilter(
			(value) => value === '' || Option.isSome(DateTime.make(value))
		)
	),
	error: Schema.String,
	unknown: Count,
})
export type InventorySync = typeof InventorySync.Type

export const emptyInventorySync: InventorySync = {
	stations: [],
	access: {},
	paused: false,
	updatedAt: '',
	error: '',
	unknown: 0,
}

export const readInventoryFile = Effect.fn('Inventory.readFile')(function* (
	file: File,
	gameId: GameId
) {
	if (file.size > 5 * 1024 * 1024)
		return yield* Effect.fail(
			'This file is larger than 5 MB. Choose an inventory export, not a world save.'
		)
	const text = yield* Effect.tryPromise({
		try: () => file.text(),
		catch: () => 'Could not read this file. Choose it again.',
	})
	return yield* readInventorySnapshot(text, gameId)
})

export const readInventorySnapshot = (text: string, gameId: GameId) =>
	Schema.decodeUnknownEffect(Schema.fromJsonString(InventorySnapshot))(
		text
	).pipe(
		Effect.mapError(
			() =>
				'Not a valid version 1 inventory export. Export again with the Craft Planner mod.'
		),
		Effect.flatMap((snapshot) =>
			snapshot.game === gameId
				? Effect.succeed(snapshot)
				: Effect.fail(`This export is for ${snapshot.game}, not ${gameId}.`)
		)
	)

/** Native IDs match independently of the export's language or display labels. */
export function inventoryPreview(
	snapshot: InventorySnapshot,
	selected: ReadonlyArray<ContainerId>,
	aliases: Readonly<Record<ExportItemId, ItemId>>,
	game: GameData
) {
	const items = new Set<ItemId>()
	for (const recipe of game.recipes) {
		for (const stack of [recipe.output, ...recipe.inputs])
			if (!isAltarProgress(game.id, stack.item)) items.add(stack.item)
	}
	for (const item of items)
		for (const member of groupMembers(game.ingredientGroups?.[item]))
			items.add(member)
	const inventory = new Map<ItemId, number>()
	const stations: Array<typeof LiveWorkstation.Type> = []
	const access: Record<
		ItemId,
		{
			accessible: number
			stored: Array<{ name: string; qty: number; output?: ItemId }>
		}
	> = {}
	const sources = new Map<
		string,
		{ id: ExportItemId; name: string; qty: number; item: ItemId | null }
	>()
	for (const container of snapshot.containers) {
		if (
			!selected.includes(container.id) &&
			!(snapshot.base && container.kind !== 'backpack')
		)
			continue
		const stationInventory: Record<ItemId, number> = {}
		for (const stack of container.items) {
			if (stack.qty === 0) continue
			const alias = Object.hasOwn(aliases, stack.id)
				? aliases[stack.id]
				: undefined
			// An export ID without an alias is read as the game's own item ID.
			const native = ItemId.make(stack.id)
			const item = alias ?? native
			const matched = items.has(item) ? item : null
			sources.set(stack.id, {
				...stack,
				name: Object.hasOwn(game.items, native)
					? itemName(game, native)
					: stack.name,
				qty: (sources.get(stack.id)?.qty ?? 0) + stack.qty,
				item: matched,
			})
			if (matched) {
				inventory.set(matched, (inventory.get(matched) ?? 0) + stack.qty)
				stationInventory[matched] = (stationInventory[matched] ?? 0) + stack.qty
				const stock = (access[matched] ??= { accessible: 0, stored: [] })
				if (
					(container.kind === 'backpack' && !container.friend) ||
					(container.kind === 'chest' && container.craftingAccessible === true)
				)
					stock.accessible += stack.qty
				else {
					const output =
						container.workstation &&
						workstationOutput(container.workstation, game)
					stock.stored.push({
						name: container.name,
						qty: stack.qty,
						...(output ? { output } : {}),
					})
				}
			}
		}
		if (container.workstation) {
			const craftable = workstationQuantity(
				container.workstation,
				stationInventory,
				game
			)
			stations.push({
				id: container.id,
				name: container.name,
				...container.workstation,
				...(craftable === undefined ? {} : { craftable }),
			})
		}
	}
	const levels = new Set(
		Object.values(snapshot.diagnostics?.serverProgress ?? {}).map(
			(progress) => progress.level
		)
	)
	const level = levels.size === 1 ? [...levels][0] : undefined
	// World flame strength unlocks every preceding level, independently of stock.
	const flame =
		game.id === 'enshrouded' && level !== undefined && level > 0
			? Rec.fromEntries(
					game.recipes.flatMap((recipe) => {
						const match = /^progress:flame:(\d+)$/.exec(recipe.output.item)
						return match && Number(match[1]) <= level
							? [[recipe.output.item, 1] as const]
							: []
					})
				)
			: undefined
	return {
		inventory: Rec.fromEntries(inventory),
		stations,
		flame,
		access,
		unknown: [...sources.values()].filter((source) => source.item === null),
		sources: [...sources.values()],
	}
}

/** An explicit flame map replaces flame progress; omitting it retains progress. */
export function replaceInventory(
	current: Readonly<Record<ItemId, number>>,
	incoming: Readonly<Record<ItemId, number>>,
	gameId: GameId,
	flame?: Readonly<Record<ItemId, number>>
) {
	return {
		...Rec.fromEntries(
			Rec.toEntries(current).filter(
				([item]) =>
					isAltarProgress(gameId, item) &&
					!(flame && /^progress:flame:\d+$/.test(item))
			)
		),
		...incoming,
		...flame,
	}
}
