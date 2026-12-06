import { Schema } from 'effect'
import { Atom } from 'effect/reactivity'
import { UiAtom } from 'effect/ui'

import { browserStorage } from './SavedPlans.ts'

/** World settings for one game, shared by every plan. */
export const GameSettings = Schema.Struct({
	/** Workshop Production Speed in percent. */
	productionSpeed: Schema.Number,
})
export type GameSettings = Schema.Schema.Type<typeof GameSettings>

export const Settings = UiAtom.family(
	Atom.family((gameId: string) =>
		Atom.kvs({
			runtime: browserStorage,
			key: `craft-planner:${gameId}:settings`,
			schema: GameSettings,
			defaultValue: (): GameSettings => ({ productionSpeed: 100 }),
		}).pipe(Atom.keepAlive)
	),
	{ name: 'Settings', schema: GameSettings }
)
