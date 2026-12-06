import { Stack } from '#domain/Recipe'
import { Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Atom } from 'effect/reactivity'
import { UiAtom } from 'effect/ui'

/** What the user plans for one game: targets and how to make them. */
export const SavedPlan = Schema.Struct({
	targets: Schema.Array(Stack),
	/** Recipe ID per item, for items with several recipes. */
	recipeChoice: Schema.Record(Schema.String, Schema.String),
	/** Items gathered even though they have a recipe. */
	gather: Schema.Array(Schema.String),
	/** Items already owned. */
	inventory: Schema.Record(Schema.String, Schema.Number),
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

/** One plan per game, kept in this browser's `localStorage`. */
export const SavedPlans = UiAtom.family(
	Atom.family((gameId: string) =>
		Atom.kvs({
			runtime: browserStorage,
			key: `craft-planner:${gameId}`,
			schema: SavedPlan,
			defaultValue: () => emptyPlan,
		}).pipe(Atom.keepAlive)
	),
	{ name: 'SavedPlans', schema: SavedPlan }
)
