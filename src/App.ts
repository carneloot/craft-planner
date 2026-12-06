import { GetGame } from '#queries/GetGame'
import { isEmptyPlan, PlanCode } from '#state/planLink'
import { type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Theme } from '#state/Settings'
import { Effect, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { ApplyTheme } from './components/ApplyTheme.ts'
import { Planner } from './components/Planner.ts'
import { SettingsPage } from './components/SettingsPage.ts'
import { formatQty } from './components/ui.ts'
import { AppRoute } from './routes.ts'

/** Games with an imported recipe file under `public/games/`. */
export const games = [{ id: 'enshrouded', name: 'Enshrouded' }] as const

const AppMessage = UiSchema.TaggedEnum({
	ChangedRoute: { route: AppRoute },
	ChangedPlan: {},
	Started: {},
})

/** Sends `Started` once the App has mounted, when its reads are ready. */
const Start = Command.make('Start', {}, () =>
	Effect.succeed(AppMessage.Started())
)

/**
 * The plan and the URL kept in step, so the address bar is always a link to
 * the plan. A `plan` in the URL that differs from the saved one was opened
 * from a link and replaces it; otherwise the URL is rewritten from the saved
 * plan, replacing the history entry so Back doesn't step through edits.
 * Returns the Command that does it, if anything needs doing.
 */
function syncPlan(
	route: AppRoute,
	gameId: string,
	saved: SavedPlan,
	fromUrl: boolean
) {
	if (route._tag !== 'Planner') return undefined
	const linked = route.search.plan
	const current = isEmptyPlan(saved) ? undefined : saved
	// Compared encoded, the form the URL holds, so equal plans compare equal.
	const code = (plan: SavedPlan | undefined) =>
		plan && Schema.encodeSync(PlanCode)(plan)
	if (fromUrl && linked !== undefined && code(linked) !== code(current))
		return SavedPlans.set(gameId, linked)
	return code(linked) === code(current)
		? undefined
		: Router.patchSearch(AppRoute, route, { plan: current }).pipe(
				Command.asNoop
			)
}

function NavLink<M>(
	h: Html.H<M>,
	href: string,
	label: string,
	current: boolean
) {
	return h.a
		.attrs({ href, 'aria-current': current ? 'page' : undefined })
		.class(
			'rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-hover hover:text-foreground aria-[current=page]:bg-active aria-[current=page]:text-foreground'
		)
		.children(label)
}

export const App = Html.component({
	name: 'App',
	props: Schema.Struct({ route: AppRoute }),
	model: Schema.Struct({ gameId: Schema.String, route: AppRoute }),
	message: AppMessage,
	reads: {
		theme: Theme,
		saved: {
			provider: SavedPlans,
			select: (model) => model.gameId,
			onChange: () => AppMessage.ChangedPlan(),
		},
	},
	queries: {
		game: { query: GetGame, args: ({ model }) => ({ id: model.gameId }) },
	},
}).make({
	init: ($) =>
		$.set({ gameId: games[0].id, route: $.props.route }).run(Start.make()),
	update: ($, message) => {
		const sync = (route: AppRoute, fromUrl: boolean) =>
			syncPlan(route, $.model.gameId, $.reads.saved, fromUrl)
		return AppMessage.match(message, {
			Started: () => {
				const command = sync($.model.route, true)
				return command ? $.run(command) : $.model
			},
			ChangedRoute: ({ route }) => {
				const command = sync(route, true)
				const step = $.evolve({ route })
				return command ? step.run(command) : step
			},
			ChangedPlan: () => {
				const command = sync($.model.route, false)
				return command ? $.run(command) : $.model
			},
		})
	},
	subscriptions: ({ model }) => [
		Router.subscription(AppRoute, model.route, (route) =>
			AppMessage.ChangedRoute({ route })
		),
	],
	view: (h, model) => {
		const name =
			games.find((game) => game.id === model.gameId)?.name ?? model.gameId
		const game = h.queries.game
		return h.div
			.class('flex h-full flex-col')
			.onMount(ApplyTheme({ theme: h.reads.theme }))
			.children(
				h.header
					.class(
						'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3'
					)
					.children(
						h.div.class('flex items-center gap-4').children(
							h.h1
								.class('text-base font-semibold')
								.children(
									'Craft Planner ',
									h.span.class('text-muted-foreground').children(`· ${name}`)
								),
							h.nav
								.attr('aria-label', 'Pages')
								.class('flex gap-1')
								.children(
									NavLink(
										h,
										AppRoute.Planner.href(),
										'Planner',
										model.route._tag !== 'Settings'
									),
									NavLink(
										h,
										AppRoute.Settings.href(),
										'Settings',
										model.route._tag === 'Settings'
									)
								)
						),
						AsyncResult.isSuccess(game) &&
							h.p.class('text-xs text-muted-foreground').children(
								`${formatQty(game.value.recipes.length)} recipes from the `,
								h.a
									.attrs({
										href: game.value.source.url,
										target: '_blank',
										rel: 'noreferrer',
									})
									.class('underline hover:text-foreground')
									.children(game.value.source.name),
								` (${game.value.source.license}), ${game.value.importedAt}`
							)
					),
				model.route._tag === 'Settings'
					? SettingsPage(h, {
							key: model.gameId,
							props: { gameId: model.gameId },
						})
					: Planner(h, { key: model.gameId, props: { gameId: model.gameId } })
			)
	},
})
