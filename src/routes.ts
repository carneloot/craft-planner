import { Schema } from 'effect'
import { Route } from 'effect/ui'

import { PlanCode } from './state/planLink.ts'

export const AppRoute = Route.union({
	/**
	 * `plan` is the whole plan, as a `PlanCode`, so the URL can be shared. A
	 * link that doesn't decode leaves it out.
	 */
	Planner: Route.make('/', {
		search: { plan: Schema.optional(PlanCode) },
	}),
	Settings: Route.make('/settings'),
	NotFound: Route.make('/*'),
})
export type AppRoute = typeof AppRoute.Type
