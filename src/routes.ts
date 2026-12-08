import { Schema } from 'effect'
import { Route } from 'effect/ui'

import { PlanCode } from './state/planLink.ts'

export const AppRoute = Route.union({
	Home: Route.make('/', { search: { plan: Schema.optional(PlanCode) } }),
	/**
	 * `plan` is the whole plan, as a `PlanCode`, so the URL can be shared. A
	 * link that doesn't decode leaves it out.
	 */
	Planner: Route.make('/:gameId', {
		params: { gameId: Schema.String },
		search: {
			plan: Schema.optional(PlanCode),
			room: Schema.optional(Schema.String),
		},
	}),
	/** The game's whole stock, beside the planner. Keeps the room invite. */
	Inventory: Route.make('/:gameId/inventory', {
		params: { gameId: Schema.String },
		search: { room: Schema.optional(Schema.String) },
	}),
	NotFound: Route.make('/*'),
})
export type AppRoute = typeof AppRoute.Type
