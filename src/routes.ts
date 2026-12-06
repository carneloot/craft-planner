import { Route } from 'effect/ui'

export const AppRoute = Route.union({
	Planner: Route.make('/'),
	Settings: Route.make('/settings'),
	NotFound: Route.make('/*'),
})
export type AppRoute = typeof AppRoute.Type
