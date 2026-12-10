import { InventorySync } from '#domain/inventory'
import { GameId } from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { isEmptyPlan, PlanCode } from '#state/planLink'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { ConfirmLeave, Settings } from '#state/Settings'
import { Effect, Schema } from 'effect'
import { Command, Component, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'
import { Package, Workflow } from 'lucide'

import { Button as FluidButton } from '../fluid/components/button'
import { AppRoute } from '../routes.ts'
import { AppRail, RailLink } from './AppRail.ts'
import { DocumentTitle } from './DocumentTitle.ts'
import { Inventory, LiveStock } from './Inventory.ts'
import { PlanWorkspace } from './PlanWorkspace.ts'
import { RoomPanel } from './RoomPanel.ts'
import { SettingsDialog } from './SettingsDialog.ts'

const GamePageMessage = UiSchema.TaggedEnum({
	ChangedRoute: {},
	ChangedPlan: {},
	Started: {},
	ChangedRoom: { id: Schema.NullOr(RoomId) },
	SyncChanged: { active: Schema.Boolean },
	InventorySyncChanged: { state: InventorySync },
	ReplacedInventory: {},
	ChangedRoomState: {},
	ChangedHold: {},
	Leaving: { attempt: Router.Attempt },
	ToggledDontAsk: { checked: Schema.Boolean },
	CancelledLeave: {},
	ConfirmedLeave: {},
})

type GamePageMessage = typeof GamePageMessage.Type

/** The room invite in a game page's URL. */
const roomOf = (route: AppRoute) =>
	route._tag === 'Planner' || route._tag === 'Inventory'
		? (route.search.room ?? null)
		: null

const idle: LiveStock = { active: false, sync: null, replaced: 0 }

const Rerun = Command.make('RerunRoute', {}, () =>
	Effect.succeed(GamePageMessage.ChangedRoute())
)

const Start = Command.make('StartGame', {}, () =>
	Effect.succeed(GamePageMessage.Started())
)

/** Asks before leaving a game whose room or live sync would end. */
function LeaveDialog(
	h: Html.H<GamePageMessage>,
	options: {
		readonly open: boolean
		readonly game: string
		readonly stakes: string
		readonly dontAsk: boolean
	}
) {
	return Dialog(h, {
		props: { open: options.open, modal: true },
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => GamePageMessage.CancelledLeave(),
			Settled: () => undefined,
		},
		view: (dialog) =>
			h.div.children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(h.div.class('fixed inset-0 bg-black/50')),
					dialog
						.viewport(h.div.class('fixed inset-0 grid place-items-center p-4'))
						.children(
							dialog
								.popup(
									h.div.class(
										'flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-background p-5 shadow-xl'
									)
								)
								.children(
									dialog
										.title(h.h2.class('text-lg font-semibold'))
										.children(`Leave ${options.game}?`),
									dialog
										.description(h.p.class('text-sm text-muted-foreground'))
										.children(
											`This will ${options.stakes}. Your plans and last synced stock stay saved, and you can come back any time.`
										),
									h.label
										.class(
											'flex min-h-11 cursor-pointer items-center gap-2 text-sm'
										)
										.children(
											h.input
												.attrs({ type: 'checkbox' })
												.checked(options.dontAsk)
												.on('change', (event) =>
													GamePageMessage.ToggledDontAsk({
														checked: event.checked,
													})
												),
											'Don’t ask again'
										),
									h.p
										.class('-mt-2 text-xs text-muted-foreground')
										.children('You can turn this back on in Settings.'),
									h.div.class('flex flex-wrap justify-end gap-2').children(
										FluidButton(h, {
											children: 'Stay',
											variant: 'ghost',
											className: 'min-h-11',
											onPress: GamePageMessage.CancelledLeave(),
										}),
										FluidButton(h, {
											children: 'Leave',
											variant: 'secondary',
											className: 'min-h-11',
											onPress: GamePageMessage.ConfirmedLeave(),
										})
									)
								)
						)
				)
			),
	})
}

/** A keyed instance keeps reads and link imports scoped to the selected game. */
export const GamePage = Html.component({
	name: 'GamePage',
	props: Schema.Struct({
		gameId: GameId,
		name: Schema.String,
		route: AppRoute,
	}),
	model: Schema.Struct({
		live: LiveStock,
		/** A navigation out of this game waiting for the user to confirm it. */
		leaving: Schema.NullOr(Router.Attempt),
		dontAsk: Schema.Boolean,
		/** Copies of the room and setting reads, which subscriptions can't see. */
		inRoom: Schema.Boolean,
		confirm: Schema.Boolean,
		/** Lets one confirmed or in-game navigation through the block. */
		passing: Schema.Boolean,
	}),
	/** Live sync restarts from scratch, as the inventory's own model does. */
	restore: (model) => ({ ...model, live: idle, leaving: null, passing: false }),
	message: GamePageMessage,
	reads: {
		room: {
			provider: Rooms,
			select: (_model, props) => props.gameId,
			onChange: () => GamePageMessage.ChangedRoomState(),
		},
		saved: {
			provider: SavedPlans,
			select: (_model, props) => props.gameId,
			onChange: () => GamePageMessage.ChangedPlan(),
		},
		confirmLeave: {
			provider: ConfirmLeave,
			onChange: () => GamePageMessage.ChangedHold(),
		},
		settings: {
			provider: Settings,
			select: (_model, props) => props.gameId,
			onChange: () => GamePageMessage.ChangedPlan(),
		},
	},
	// Both pages stay bound while the game is open, so leaving one keeps its
	// state, and the inventory keeps polling live sync behind the planner.
	children: ($) => ({
		inventory: Component.child(Inventory, {
			key: $.props.gameId,
			props: {
				gameId: $.props.gameId,
				shown: $.props.route._tag === 'Inventory',
			},
			onEmit: {
				Replaced: (): GamePageMessage => GamePageMessage.ReplacedInventory(),
				SyncChanged: ({ active }): GamePageMessage =>
					GamePageMessage.SyncChanged({ active }),
				InventorySyncChanged: ({ state }): GamePageMessage =>
					GamePageMessage.InventorySyncChanged({ state }),
			},
		}),
		planner: Component.child(PlanWorkspace, {
			key: $.props.gameId,
			props: {
				gameId: $.props.gameId,
				gameName: $.props.name,
				live: $.model.live,
				roomId: roomOf($.props.route),
			},
		}),
	}),
}).make({
	init: ($) =>
		$.set({
			live: idle,
			leaving: null,
			dontAsk: false,
			inRoom: false,
			confirm: false,
			passing: false,
		}).run(Start.make()),
	// Leaving the game closes its room connection and stops live sync, so ask.
	subscriptions: ({ model }) => [
		model.confirm &&
			!model.passing &&
			(model.inRoom || model.live.active) &&
			Router.blocked('leave-game', (attempt) =>
				GamePageMessage.Leaving({ attempt })
			),
	],
	onPropsChange: () => GamePageMessage.ChangedRoute(),
	update: ($, message) => {
		// Subscriptions see only the Model, so it mirrors what leaving depends on.
		const inRoom = $.reads.room.id !== null
		const confirm = $.reads.confirmLeave
		if (
			message._tag === 'Started' &&
			(inRoom !== $.model.inRoom || confirm !== $.model.confirm)
		)
			return $.evolve({ inRoom, confirm }).run(Start.make())
		const route = $.props.route
		const live = $.model.live
		if (message._tag === 'ChangedRoute' && $.model.passing)
			return $.evolve({ passing: false }).run(Rerun.make())
		switch (message._tag) {
			case 'ChangedHold':
				return $.evolve({ confirm })
			case 'ChangedRoomState':
				if (inRoom !== $.model.inRoom) return $.evolve({ inRoom })
				break
			case 'SyncChanged':
				return $.evolve({
					live: { active: message.active, sync: null, replaced: live.replaced },
				})
			case 'InventorySyncChanged':
				return $.evolve({ live: { ...live, sync: message.state } })
			case 'ReplacedInventory':
				return $.evolve({ live: { ...live, replaced: live.replaced + 1 } })
			case 'Leaving': {
				const { attempt } = message
				const href = attempt._tag === 'Go' ? null : attempt.href
				const path = href && new URL(href, 'http://local').pathname
				// Moving between this game's own pages keeps the room and sync.
				const staying =
					path !== null &&
					(path === `/${$.props.gameId}` ||
						path.startsWith(`/${$.props.gameId}/`))
				// A retry is blocked too, so release the block for it in this update.
				return staying
					? $.evolve({ passing: true }).run(
							Router.Retry.make({ attempt }).pipe(Command.asNoop)
						)
					: $.evolve({ leaving: attempt, dontAsk: false })
			}
			case 'ToggledDontAsk':
				return $.evolve({ dontAsk: message.checked })
			case 'CancelledLeave':
				return $.evolve({ leaving: null })
			case 'ConfirmedLeave': {
				const attempt = $.model.leaving
				if (!attempt) return $.model
				const step = $.evolve({ leaving: null, passing: true }).run(
					Router.Retry.make({ attempt }).pipe(Command.asNoop)
				)
				return $.model.dontAsk ? step.run(ConfirmLeave.set(false)) : step
			}
			case 'ChangedRoom': {
				const params = { gameId: $.props.gameId }
				const search = message.id ? { room: message.id } : {}
				return $.run(
					Router.replace(
						AppRoute,
						route._tag === 'Inventory'
							? AppRoute.Inventory({ params, search })
							: AppRoute.Planner({ params, search })
					).pipe(Command.asNoop)
				)
			}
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
			message._tag !== 'ChangedRoomState' &&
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
	view: (h, model) => {
		const props = h.props
		const room = h.reads.room
		const live = model.live.active || (room.liveSync && room.hosting)
		const stakes =
			room.id !== null && live
				? 'leave the room and stop live sync'
				: room.id !== null
					? 'leave the room'
					: live
						? 'stop live sync'
						: null
		const route = props.route
		const roomId = roomOf(route)
		const params = { gameId: props.gameId }
		const search = roomId ? { room: roomId } : {}
		const inventory = route._tag === 'Inventory'
		return h.div
			.class('flex min-h-0 flex-1')
			.onMount(DocumentTitle({ title: `${props.name} · Craft Planner` }))
			.children(
				AppRail(h, {
					home: false,
					leaving: stakes && `Leaving ${props.name} will ${stakes}`,
					pages: [
						RailLink(h, {
							href: AppRoute.Planner.href({ params, search }),
							label: 'Planner',
							current: !inventory,
							icon: Workflow,
						}),
						RailLink(h, {
							href: AppRoute.Inventory.href({ params, search }),
							label: 'Inventory',
							current: inventory,
							icon: Package,
						}),
					],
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
					// Both stay placed, the other page hidden, so the planner's view-scoped
					// children, such as the open Planner, keep their state.
					h.div
						.key('planner')
						.attr('hidden', inventory ? '' : undefined)
						.class('flex min-h-0 flex-1 flex-col')
						.children(h.children.planner()),
					h.div
						.key('inventory')
						.attr('hidden', inventory ? undefined : '')
						.children(h.children.inventory())
				),
				LeaveDialog(h, {
					open: model.leaving !== null,
					game: props.name,
					stakes: stakes ?? 'leave the room and stop live sync',
					dontAsk: model.dontAsk,
				})
			)
	},
})
