import { isEmptyPlan, PlanCode } from '#state/planLink'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Effect, Schema } from 'effect'
import { Command, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'
import { AppRail } from './AppRail.ts'
import { PlanWorkspace } from './PlanWorkspace.ts'
import { RoomPanel } from './RoomPanel.ts'
import { SettingsDialog } from './SettingsDialog.ts'

const GamePageMessage = UiSchema.TaggedEnum({
	ChangedRoute: {},
	ChangedPlan: {},
	Started: {},
	ChangedRoom: { id: Schema.NullOr(Schema.String) },
})

const Start = Command.make('StartGame', {}, () =>
	Effect.succeed(GamePageMessage.Started())
)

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
		const roomId =
			props.route._tag === 'Planner' ? (props.route.search.room ?? null) : null
		return h.div.class('flex min-h-0 flex-1').children(
			AppRail(h, {
				home: false,
				actions: [
					RoomPanel(h, {
						key: props.gameId,
						props: { gameId: props.gameId, roomId },
						onEmit: {
							ChangedRoom: ({ id }) => GamePageMessage.ChangedRoom({ id }),
						},
					}),
					SettingsDialog(h, { props: { gameId: props.gameId } }),
				],
			}),
			h.main.class('flex min-w-0 flex-1 flex-col overflow-y-auto').children(
				h.h1.class('sr-only').children(`Craft Planner · ${props.name}`),
				PlanWorkspace(h, {
					key: props.gameId,
					props: { gameId: props.gameId, gameName: props.name },
				})
			)
		)
	},
})
