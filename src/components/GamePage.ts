import { GetGame } from '#queries/GetGame'
import { isEmptyPlan, PlanCode } from '#state/planLink'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Effect, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'
import { Planner } from './Planner.ts'
import { RoomPanel } from './RoomPanel.ts'
import { SettingsPage } from './SettingsPage.ts'
import { formatQty } from './ui.ts'

const GamePageMessage = UiSchema.TaggedEnum({
	ChangedRoute: {},
	ChangedPlan: {},
	Started: {},
	ChangedRoom: { id: Schema.NullOr(Schema.String) },
})

const Start = Command.make('StartGame', {}, () =>
	Effect.succeed(GamePageMessage.Started())
)

function NavLink<M>(
	h: Html.H<M>,
	href: string,
	label: string,
	current: boolean
) {
	return h.a
		.attrs({ href, 'aria-current': current ? 'page' : undefined })
		.class(
			'inline-flex min-h-11 items-center rounded-md px-2 text-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember aria-[current=page]:bg-active aria-[current=page]:text-foreground'
		)
		.children(label)
}

/** A keyed instance keeps reads and link imports scoped to the selected game. */
export const GamePage = Html.component({
	name: 'GamePage',
	props: Schema.Struct({
		gameId: Schema.String,
		name: Schema.String,
		route: AppRoute,
	}),
	model: Schema.Struct({}),
	message: GamePageMessage,
	reads: {
		room: {
			provider: Rooms,
			select: (_model, props) => props.gameId,
			onChange: () => GamePageMessage.ChangedPlan(),
		},
		saved: {
			provider: SavedPlans,
			select: (_model, props) => props.gameId,
			onChange: () => GamePageMessage.ChangedPlan(),
		},
		settings: {
			provider: Settings,
			select: (_model, props) => props.gameId,
			onChange: () => GamePageMessage.ChangedPlan(),
		},
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
	},
}).make({
	init: ($) => $.set({}).run(Start.make()),
	onPropsChange: () => GamePageMessage.ChangedRoute(),
	update: ($, message) => {
		const route = $.props.route
		if (message._tag === 'ChangedRoom') {
			return $.run(
				Router.replace(
					AppRoute,
					AppRoute.Planner({
						params: { gameId: $.props.gameId },
						search: message.id ? { room: message.id } : {},
					})
				).pipe(Command.asNoop)
			)
		}
		if (route._tag !== 'Planner') return $.model
		// A room invite never imports a plan or publishes shared stock in a plan URL.
		if (route.search.room || $.reads.room.id !== null) return $.model
		const linked = route.search.plan
		const current = isEmptyPlan($.reads.saved)
			? undefined
			: { ...$.reads.saved, settings: $.reads.settings }
		const code = (plan: typeof linked) =>
			plan && Schema.encodeSync(PlanCode)(plan)
		if (
			message._tag !== 'ChangedPlan' &&
			linked !== undefined &&
			code(linked) !== code(current)
		) {
			const { settings, ...saved } = linked
			return $.run(
				SavedPlans.set($.props.gameId, saved),
				...(settings ? [Settings.set($.props.gameId, settings)] : [])
			)
		}
		return code(linked) === code(current)
			? $.model
			: $.run(
					Router.patchSearch(AppRoute, route, { plan: current }).pipe(
						Command.asNoop
					)
				)
	},
	view: (h) => {
		const props = h.props
		const game = h.queries.game
		const params = { gameId: props.gameId }
		const roomId =
			props.route._tag === 'Planner' || props.route._tag === 'Settings'
				? (props.route.search.room ?? null)
				: null
		const search = roomId ? { room: roomId } : {}
		return h.div.class('flex min-h-0 flex-1 flex-col').children(
			h.header
				.class(
					'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-2'
				)
				.children(
					h.div.class('flex flex-wrap items-center gap-x-4 gap-y-1').children(
						h.h1
							.class('text-base font-semibold')
							.children(
								h.a
									.attr('href', AppRoute.Home.href())
									.class(
										'hover:text-ember focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember'
									)
									.children('Craft Planner'),
								h.span
									.class('text-muted-foreground')
									.children(` · ${props.name}`)
							),
						h.nav
							.attr('aria-label', 'Pages')
							.class('flex gap-1')
							.children(
								NavLink(h, AppRoute.Home.href(), 'Games', false),
								NavLink(
									h,
									AppRoute.Planner.href({ params, search }),
									'Planner',
									props.route._tag === 'Planner'
								),
								NavLink(
									h,
									AppRoute.Settings.href({ params, search }),
									'Settings',
									props.route._tag === 'Settings'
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
			RoomPanel(h, {
				key: props.gameId,
				props: { gameId: props.gameId, roomId },
				onEmit: {
					ChangedRoom: ({ id }) => GamePageMessage.ChangedRoom({ id }),
				},
			}),
			props.route._tag === 'Settings'
				? SettingsPage(h, {
						key: props.gameId,
						props: { gameId: props.gameId },
					})
				: Planner(h, { key: props.gameId, props: { gameId: props.gameId } })
		)
	},
})
