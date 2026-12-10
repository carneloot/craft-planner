import { InventorySync } from '#domain/inventory'
import { IngredientChoice, PlanChoices } from '#domain/planning/policy'
import { GameId, ItemId, RecipeId, Stack } from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { Effect, Equal, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { Command, UiAtom } from 'effect/ui'

import { inventoryChanges, roomState, roomWriter } from './Rooms.ts'

/** What the user plans for one game: targets and how to make them. */
export const SavedPlan = Schema.Struct({
	targets: Schema.Array(Stack),
	/** Recipe ID per item, for items with several recipes. Shared by every tab of a game. */
	recipeChoice: Schema.Record(ItemId, RecipeId),
	/** Extra recipes per item and their crafts; absent in older plans. Shared by every tab of a game. */
	recipeSplit: PlanChoices.fields.recipeSplit,
	/** Native item to craft per ingredient group; absent in older plans. Shared by every tab of a game. */
	ingredientChoice: Schema.optionalKey(Schema.Record(ItemId, IngredientChoice)),
	/** Members gathering part of a group's shortfall; absent in older plans. Shared by every tab of a game. */
	ingredientSplit: PlanChoices.fields.ingredientSplit,
	/** Items gathered even though they have a recipe. Shared by every tab of a game. */
	gather: Schema.Array(ItemId),
	/** Items already owned. */
	inventory: Schema.Record(ItemId, Schema.Number),
})
export type SavedPlan = Schema.Schema.Type<typeof SavedPlan>

/** What one plan tab keeps on its own. */
export const TabPlan = Schema.Struct({
	targets: SavedPlan.fields.targets,
})
export type TabPlan = typeof TabPlan.Type

/** What every plan tab of a game shares. */
export const SharedPlan = Schema.Struct({
	recipeChoice: SavedPlan.fields.recipeChoice,
	recipeSplit: SavedPlan.fields.recipeSplit,
	ingredientChoice: SavedPlan.fields.ingredientChoice,
	ingredientSplit: SavedPlan.fields.ingredientSplit,
	gather: SavedPlan.fields.gather,
	inventory: SavedPlan.fields.inventory,
})
export type SharedPlan = typeof SharedPlan.Type

const emptyTabPlan: TabPlan = { targets: [] }

/** Splits a plan into what its tab keeps and what every tab shares. */
export const splitPlan = ({
	targets,
	...shared
}: SavedPlan): [TabPlan, SharedPlan] => [{ targets }, shared]

export const PlanTabId = Schema.String.pipe(Schema.brand('PlanTabId'))
export type PlanTabId = typeof PlanTabId.Type

const defaultTab = PlanTabId.make('default')

const SavedPlanTab = Schema.Struct({
	id: PlanTabId,
	name: Schema.String,
	plan: TabPlan,
})

export const SavedPlanTabs = Schema.Struct({
	activeId: PlanTabId,
	tabs: Schema.Array(SavedPlanTab),
})
export type SavedPlanTabs = typeof SavedPlanTabs.Type

/** Tab lists saved before Plan 1 moved into them, when Plan 1 had no `plan`. */
const LegacyPlanTabs = Schema.Struct({
	...SavedPlanTabs.fields,
	tabs: Schema.Array(
		Schema.Struct({
			...SavedPlanTab.fields,
			plan: Schema.optionalKey(TabPlan),
		})
	),
})

const legacyPlanKey = /^craft-planner:2:[^:]+$/

const readJson = <A>(
	storage: Storage,
	key: string,
	decode: (input: unknown) => Option.Option<A>
): Option.Option<A> => {
	try {
		return decode(JSON.parse(storage.getItem(key) ?? 'null'))
	} catch {
		return Option.none()
	}
}

/**
 * Plan 1 used to keep its whole plan in `craft-planner:2:<gameId>`. Moves its
 * tab part into `craft-planner:2:<gameId>:tabs` and leaves only the shared part.
 */
export function migrateLegacyPlans(storage: Storage) {
	const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i))
	for (const key of keys) {
		if (!key || !legacyPlanKey.test(key)) continue
		const legacy = readJson(storage, key, Schema.decodeUnknownOption(SavedPlan))
		if (Option.isNone(legacy)) continue
		const [plan, shared] = splitPlan(legacy.value)
		const tabs = Option.getOrElse(
			readJson(
				storage,
				`${key}:tabs`,
				Schema.decodeUnknownOption(LegacyPlanTabs)
			),
			(): typeof LegacyPlanTabs.Type => ({
				activeId: defaultTab,
				tabs: [{ id: defaultTab, name: 'Plan 1' }],
			})
		)
		const migrated: SavedPlanTabs = {
			...tabs,
			tabs: tabs.tabs.map((tab) => ({ ...tab, plan: tab.plan ?? plan })),
		}
		storage.setItem(
			`${key}:tabs`,
			JSON.stringify(Schema.encodeSync(SavedPlanTabs)(migrated))
		)
		storage.setItem(key, JSON.stringify(Schema.encodeSync(SharedPlan)(shared)))
	}
}

export const browserStorage = Atom.runtime(
	KeyValueStore.layerStorage(() => {
		migrateLegacyPlans(localStorage)
		return localStorage
	})
)

/** Recipe and ingredient choices and solo inventory, shared by every plan tab of a game. Solo inventory stays in this browser, even while a room is open. */
export const localPlans = Atom.family((gameId: GameId) =>
	Atom.kvs({
		runtime: browserStorage,
		key: `craft-planner:2:${gameId}`,
		schema: SharedPlan,
		defaultValue: (): SharedPlan => ({
			recipeChoice: {},
			gather: [],
			inventory: {},
		}),
	}).pipe(Atom.keepAlive)
)

/** Each tab's own targets; everything else stays in localPlans. */
export const PlanTabs = UiAtom.family(
	Atom.family((gameId: GameId) =>
		Atom.kvs({
			runtime: browserStorage,
			key: `craft-planner:2:${gameId}:tabs`,
			schema: SavedPlanTabs,
			defaultValue: (): SavedPlanTabs => ({
				activeId: defaultTab,
				tabs: [{ id: defaultTab, name: 'Plan 1', plan: emptyTabPlan }],
			}),
		}).pipe(Atom.keepAlive)
	),
	{ name: 'PlanTabs', schema: SavedPlanTabs }
)

/** Targets and preferences stay personal; only inventory comes from the room. */
export const SavedPlans = UiAtom.family(
	Atom.family((gameId: GameId) =>
		Atom.writable(
			(get): SavedPlan => {
				const local = get(localPlans(gameId))
				const tabs = get(PlanTabs.family(gameId))
				const plan = tabs.tabs.find((tab) => tab.id === tabs.activeId)?.plan
				const room = get(roomState(gameId))
				return {
					...(plan ?? emptyTabPlan),
					...local,
					inventory: room.id === null ? local.inventory : room.inventory,
				}
			},
			(ctx, next: SavedPlan) => {
				const room = ctx.get(roomState(gameId))
				const local = ctx.get(localPlans(gameId))
				const tabs = ctx.get(PlanTabs.family(gameId))
				const [plan, shared] = splitPlan(next)
				ctx.set(PlanTabs.family(gameId), {
					...tabs,
					tabs: tabs.tabs.map((tab) =>
						tab.id === tabs.activeId ? { ...tab, plan } : tab
					),
				})
				const inventory = room.id === null ? shared.inventory : local.inventory
				if (
					shared.recipeChoice !== local.recipeChoice ||
					shared.recipeSplit !== local.recipeSplit ||
					shared.ingredientChoice !== local.ingredientChoice ||
					shared.ingredientSplit !== local.ingredientSplit ||
					shared.gather !== local.gather ||
					inventory !== local.inventory
				)
					ctx.set(localPlans(gameId), { ...shared, inventory })
				const changes = inventoryChanges(room.inventory, next.inventory)
				if (
					room.id !== null &&
					room.status === 'connected' &&
					!room.liveSync &&
					Object.keys(changes).length > 0
				) {
					ctx.get(roomWriter(gameId))?.(changes)
				}
			}
		).pipe(Atom.keepAlive)
	),
	{ name: 'SavedPlans', schema: SavedPlan }
)

/** Game snapshots use a separate write path, never the manual stock setter. */
export class SetLiveInventory extends Command.Service<SetLiveInventory>()(
	'SetLiveInventory',
	{
		args: {
			gameId: GameId,
			roomId: Schema.NullOr(RoomId),
			inventory: Schema.Record(ItemId, Schema.Number),
			inventorySync: InventorySync,
		},
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			return ({ gameId, roomId, inventory, inventorySync }) =>
				Effect.sync(() => {
					const room = registry.get(roomState(gameId))
					if (room.id !== roomId) return
					if (roomId === null) {
						const local = registry.get(localPlans(gameId))
						registry.set(localPlans(gameId), { ...local, inventory })
					} else if (room.status === 'connected' && room.hosting) {
						const changes = inventoryChanges(room.inventory, inventory)
						if (
							Object.keys(changes).length > 0 ||
							!Equal.equals(inventorySync, room.inventorySync)
						)
							registry.get(roomWriter(gameId))?.(changes, 'live', inventorySync)
					}
				})
		})
	)
}
