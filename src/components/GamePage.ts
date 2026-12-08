import { InventorySync } from '#domain/inventory'
import { isEmptyPlan, PlanCode } from '#state/planLink'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Effect, Schema } from 'effect'
import { Command, Component, Router, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Package, Workflow } from 'lucide'

import { AppRoute } from '../routes.ts'
import { AppRail, RailLink } from './AppRail.ts'
import { Inventory, LiveStock } from './Inventory.ts'
import { PlanWorkspace } from './PlanWorkspace.ts'
import { RoomPanel } from './RoomPanel.ts'
import { SettingsDialog } from './SettingsDialog.ts'

const GamePageMessage = UiSchema.TaggedEnum({
	ChangedRoute: {},
	ChangedPlan: {},
	Started: {},
	ChangedRoom: { id: Schema.NullOr(Schema.String) },
	SyncChanged: { active: Schema.Boolean },
	InventorySyncChanged: { state: InventorySync },
	ReplacedInventory: {},
})

type GamePageMessage = typeof GamePageMessage.Type

/** The room invite in a game page's URL. */
const roomOf = (route: AppRoute) =>
	route._tag === 'Planner' || route._tag === 'Inventory'
		? (route.search.room ?? null)
		: null

const idle: LiveStock = { active: false, sync: null, replaced: 0 }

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
	model: Schema.Struct({ live: LiveStock }),
	/** Live sync restarts from scratch, as the inventory's own model does. */
	restore: (model) => ({ ...model, live: idle }),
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
	init: ($) => $.set({ live: idle }).run(Start.make()),
	onPropsChange: () => GamePageMessage.ChangedRoute(),
	update: ($, message) => {
		const route = $.props.route
		const live = $.model.live
		switch (message._tag) {
			case 'SyncChanged':
				return $.evolve({
					live: { active: message.active, sync: null, replaced: live.replaced },
				})
			case 'InventorySyncChanged':
				return $.evolve({ live: { ...live, sync: message.state } })
			case 'ReplacedInventory':
				return $.evolve({ live: { ...live, replaced: live.replaced + 1 } })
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
		const route = props.route
		const roomId = roomOf(route)
		const params = { gameId: props.gameId }
		const search = roomId ? { room: roomId } : {}
		const inventory = route._tag === 'Inventory'
		return h.div.class('flex min-h-0 flex-1').children(
			AppRail(h, {
				home: false,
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
			)
		)
	},
})
