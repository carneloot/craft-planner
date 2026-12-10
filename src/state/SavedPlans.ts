import { InventorySync } from '#domain/inventory'
import { IngredientChoice } from '#domain/planning/policy'
import { GameId, ItemId, RecipeId, Stack } from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { Effect, Equal, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { Command, UiAtom } from 'effect/ui'

import { inventoryChanges, roomState, roomWriter } from './Rooms.ts'

/** What the user plans for one game: targets and how to make them. */
export const SavedPlan = Schema.Struct({
	targets: Schema.Array(Stack),
	/** Recipe ID per item, for items with several recipes. Shared by every tab of a game. */
	recipeChoice: Schema.Record(ItemId, RecipeId),
	/** Native item to craft per ingredient group; absent in older plans. */
	ingredientChoice: Schema.optionalKey(Schema.Record(ItemId, IngredientChoice)),
	/** Items gathered even though they have a recipe. */
	gather: Schema.Array(ItemId),
	/** Items already owned. */
	inventory: Schema.Record(ItemId, Schema.Number),
})
export type SavedPlan = Schema.Schema.Type<typeof SavedPlan>

const emptyPlan: SavedPlan = {
	targets: [],
	recipeChoice: {},
	gather: [],
	inventory: {},
}

export const browserStorage = Atom.runtime(
	KeyValueStore.layerStorage(() => localStorage)
)

/** Solo inventory stays in this browser, even while a room is open. */
export const localPlans = Atom.family((gameId: GameId) =>
	Atom.kvs({
		runtime: browserStorage,
		key: `craft-planner:2:${gameId}`,
		schema: SavedPlan,
		defaultValue: () => emptyPlan,
	}).pipe(Atom.keepAlive)
)

export const PlanTabId = Schema.String.pipe(Schema.brand('PlanTabId'))
export type PlanTabId = typeof PlanTabId.Type

/** The first tab, which keeps using the existing saved plan storage. */
const defaultTab = PlanTabId.make('default')

const SavedPlanTabs = Schema.Struct({
	activeId: PlanTabId,
	tabs: Schema.Array(
		Schema.Struct({
			id: PlanTabId,
			name: Schema.String,
			/** The original tab keeps using the existing saved plan storage. */
			plan: Schema.optionalKey(SavedPlan),
		})
	),
})

/** Inventory and recipe choices remain in localPlans, independently of the selected plan tab. */
export const PlanTabs = UiAtom.family(
	Atom.family((gameId: GameId) =>
		Atom.kvs({
			runtime: browserStorage,
			key: `craft-planner:2:${gameId}:tabs`,
			schema: SavedPlanTabs,
			defaultValue: () => ({
				activeId: defaultTab,
				tabs: [{ id: defaultTab, name: 'Plan 1' }],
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
					...(plan ?? local),
					recipeChoice: local.recipeChoice,
					inventory: room.id === null ? local.inventory : room.inventory,
				}
			},
			(ctx, next: SavedPlan) => {
				const room = ctx.get(roomState(gameId))
				const local = ctx.get(localPlans(gameId))
				const tabs = ctx.get(PlanTabs.family(gameId))
				if (tabs.activeId === defaultTab) {
					ctx.set(localPlans(gameId), {
						...next,
						inventory: room.id === null ? next.inventory : local.inventory,
					})
				} else {
					ctx.set(PlanTabs.family(gameId), {
						...tabs,
						tabs: tabs.tabs.map((tab) =>
							tab.id === tabs.activeId
								? { ...tab, plan: { ...next, recipeChoice: {}, inventory: {} } }
								: tab
						),
					})
					const inventory = room.id === null ? next.inventory : local.inventory
					if (
						next.recipeChoice !== local.recipeChoice ||
						inventory !== local.inventory
					)
						ctx.set(localPlans(gameId), {
							...local,
							recipeChoice: next.recipeChoice,
							inventory,
						})
				}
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
