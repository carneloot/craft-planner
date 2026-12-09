import { GameId } from '#domain/Recipe'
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
	Atom.family((gameId: GameId) =>
		Atom.kvs({
			runtime: browserStorage,
			key: `craft-planner:${gameId}:settings`,
			schema: GameSettings,
			defaultValue: (): GameSettings => ({ productionSpeed: 100 }),
		}).pipe(Atom.keepAlive)
	),
	{ name: 'Settings', schema: GameSettings }
)

export const ThemeChoice = Schema.Literals(['system', 'light', 'dark'])
export type ThemeChoice = typeof ThemeChoice.Type

/** The colour theme, for every game. `system` follows the device. */
export const Theme = UiAtom.share(
	Atom.kvs({
		runtime: browserStorage,
		key: 'craft-planner:theme',
		schema: ThemeChoice,
		defaultValue: (): ThemeChoice => 'dark',
	}).pipe(Atom.keepAlive),
	{ name: 'Theme', schema: ThemeChoice }
)

/** Whether leaving a game asks first while it has a room or live sync. */
export const ConfirmLeave = UiAtom.share(
	Atom.kvs({
		runtime: browserStorage,
		key: 'craft-planner:confirm-leave',
		schema: Schema.Boolean,
		defaultValue: () => true,
	}).pipe(Atom.keepAlive),
	{ name: 'ConfirmLeave', schema: Schema.Boolean }
)
