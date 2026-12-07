import { InventorySync } from '#domain/inventory'
import { Stack } from '#domain/Recipe'
import { Effect, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { Command, UiAtom } from 'effect/ui'

import { inventoryChanges, roomState, roomWriter } from './Rooms.ts'

export const NodePosition = Schema.Struct({
	x: Schema.Number,
	y: Schema.Number,
})

/** What the user plans for one game: targets and how to make them. */
export const SavedPlan = Schema.Struct({
	targets: Schema.Array(Stack),
	/** Recipe ID per item, for items with several recipes. */
	recipeChoice: Schema.Record(Schema.String, Schema.String),
	/** Native item to craft per ingredient group; absent in older plans. */
	ingredientChoice: Schema.optionalKey(
		Schema.Record(Schema.String, Schema.String)
	),
	/** Items gathered even though they have a recipe. */
	gather: Schema.Array(Schema.String),
	/** Items already owned. */
	inventory: Schema.Record(Schema.String, Schema.Number),
	/** Absolute graph positions for manually arranged items; absent in older plans. */
	nodePositions: Schema.optionalKey(Schema.Record(Schema.String, NodePosition)),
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
export const localPlans = Atom.family((gameId: string) =>
	Atom.kvs({
		runtime: browserStorage,
		key: `craft-planner:2:${gameId}`,
		schema: SavedPlan,
		defaultValue: () => emptyPlan,
	}).pipe(Atom.keepAlive)
)

/** Targets and preferences stay personal; only inventory comes from the room. */
export const SavedPlans = UiAtom.family(
	Atom.family((gameId: string) =>
		Atom.writable(
			(get): SavedPlan => {
				const local = get(localPlans(gameId))
				const room = get(roomState(gameId))
				return room.id === null
					? local
					: { ...local, inventory: room.inventory }
			},
			(ctx, next: SavedPlan) => {
				const room = ctx.get(roomState(gameId))
				if (room.id === null) {
					ctx.set(localPlans(gameId), next)
					return
				}
				const local = ctx.get(localPlans(gameId))
				ctx.set(localPlans(gameId), { ...next, inventory: local.inventory })
				const changes = inventoryChanges(room.inventory, next.inventory)
				if (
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
			gameId: Schema.String,
			roomId: Schema.NullOr(Schema.String),
			inventory: Schema.Record(Schema.String, Schema.Number),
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
							JSON.stringify(inventorySync) !==
								JSON.stringify(room.inventorySync)
						)
							registry.get(roomWriter(gameId))?.(changes, 'live', inventorySync)
					}
				})
		})
	)
}
