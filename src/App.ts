import { GameId } from '#domain/Recipe'
import { Theme } from '#state/Settings'
import { Schema } from 'effect'
import { Command, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { ArrowRight } from 'lucide'

import { ApplyTheme } from './components/ApplyTheme.ts'
import { AppRail } from './components/AppRail.ts'
import { DocumentTitle } from './components/DocumentTitle.ts'
import { GamePage } from './components/GamePage.ts'
import { Icon } from './fluid/components/icons'
import { AppRoute } from './routes.ts'

/** Games with an imported recipe file under `public/games/`. */
export const games = [
	{ id: GameId.make('enshrouded'), name: 'Enshrouded' },
	{ id: GameId.make('dont-starve-together'), name: "Don't Starve Together" },
	{ id: GameId.make('grounded'), name: 'Grounded' },
	{ id: GameId.make('grounded-2'), name: 'Grounded 2' },
] as const

const AppMessage = UiSchema.TaggedEnum({
	ChangedRoute: { route: AppRoute },
})

export const App = Html.component({
	name: 'App',
	props: Schema.Struct({ route: AppRoute }),
	model: Schema.Struct({ route: AppRoute }),
	message: AppMessage,
	reads: { theme: Theme },
}).make({
	init: ($) => {
		const route = $.props.route
		const step = $.set({ route })
		// Existing root-level share links still open the Enshrouded plan.
		return route._tag === 'Home' && route.search.plan
			? step.run(
					Router.replace(
						AppRoute,
						AppRoute.Planner({
							params: { gameId: games[0].id },
							search: { plan: route.search.plan },
						})
					).pipe(Command.asNoop)
				)
			: step
	},
	update: ($, { route }) => $.evolve({ route }),
	subscriptions: ({ model }) => [
		Router.subscription(AppRoute, model.route, (route) =>
			AppMessage.ChangedRoute({ route })
		),
	],
	view: (h, { route }) => {
		const game =
			route._tag === 'Planner' || route._tag === 'Inventory'
				? games.find((game) => game.id === route.params.gameId)
				: undefined
		return h.div
			.class('flex h-full flex-col')
			.onMount(ApplyTheme({ theme: h.reads.theme }))
			.children(
				game
					? GamePage(h, {
							key: game.id,
							props: { gameId: game.id, name: game.name, route },
						})
					: h.div
							.class('flex min-h-0 flex-1')
							.onMount(DocumentTitle({ title: 'Craft Planner' }))
							.children(
								AppRail(h, { home: route._tag === 'Home' }),
								h.main
									.class(
										'mx-auto flex w-full max-w-3xl flex-col gap-10 px-6 py-12 sm:py-20'
									)
									.children(
										h.div
											.class('flex max-w-lg flex-col gap-3')
											.children(
												h.h1
													.class('text-3xl font-semibold')
													.children(
														route._tag === 'Home'
															? 'What are you crafting?'
															: 'Game not found'
													),
												h.p
													.class('text-base text-muted-foreground')
													.children(
														route._tag === 'Home'
															? 'Choose a game to plan your crafts and work out the resources you need.'
															: 'Choose one of the available games to open its planner.'
													)
											),
										h.section
											.attr('aria-label', 'Choose a game')
											.class('flex flex-col gap-4')
											.children(
												...games.map((game) =>
													h.article
														.class(
															'flex flex-wrap items-center justify-between gap-6 rounded-lg border border-border bg-surface-3 p-6'
														)
														.children(
															h.div
																.class('flex flex-col gap-2')
																.children(
																	h.h2
																		.class('text-xl font-semibold')
																		.children(game.name),
																	h.p
																		.class('text-sm text-muted-foreground')
																		.children(
																			'Crafting recipes and resource planning'
																		)
																),
															h.a
																.attrs({
																	href: AppRoute.Planner.href({
																		params: { gameId: game.id },
																	}),
																	'aria-label': `Open ${game.name} planner`,
																})
																.class(
																	'inline-flex min-h-11 items-center gap-3 rounded-md bg-active px-4 py-2 text-sm font-medium hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember'
																)
																.children(
																	'Open planner',
																	Icon(ArrowRight, {
																		className: 'size-4 text-ember',
																	})
																)
														)
												)
											),
										h.p
											.class('text-xs text-muted-foreground')
											.children(
												'Your plan and world settings are saved separately for each game in this browser.'
											)
									)
							)
			)
	},
})
