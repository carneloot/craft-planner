import { groupMembers } from '#domain/ingredients'
import {
	emptyInventorySync,
	InventorySnapshot,
	InventorySync,
	inventoryPreview,
	replaceInventory,
	workstationLabels,
	workstationOutput,
} from '#domain/inventory'
import { itemName } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { InventoryLiveSelection, readLiveInventory } from '#state/inventoryLive'
import { Rooms, roomState, SetRoomLiveSync } from '#state/Rooms'
import { SavedPlans, SetLiveInventory } from '#state/SavedPlans'
import { DateTime, Duration, Effect, Schedule, Schema, Stream } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { Command, Component, Subscription, UiSchema } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'

import { Button as FluidButton } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { InventoryImport } from './InventoryImport.ts'
import { ItemPicker } from './ItemPicker.ts'
import { indexFor, planFor } from './plans.ts'
import { formatQty, parseQty, QtyInput } from './ui.ts'

const PAGE_SIZE = 40
const InventoryTitle = Html.ref('InventoryTitle', 'h2')
const InventoryMessage = UiSchema.TaggedEnum({
	Opened: {},
	Closed: {},
	Searched: { value: Schema.String },
	Filtered: { onlyPlan: Schema.Boolean },
	Paged: { page: Schema.Number },
	PickedItem: { item: Schema.String },
	UpdatedOwned: { item: Schema.String, value: Schema.String },
	RequestedClear: {},
	CancelledClear: {},
	ConfirmedClear: {},
	StartedImport: {},
	StartedLiveSetup: {},
	StartedLive: { connection: InventoryLiveSelection },
	ClaimedLive: {
		connection: InventoryLiveSelection,
		roomId: Schema.NullOr(Schema.String),
		error: Schema.NullOr(Schema.String),
	},
	RoomChanged: {},
	StoppedLive: {},
	ToggledBackpack: { included: Schema.Boolean },
	Polled: {
		generation: Schema.Number,
		snapshot: Schema.NullOr(InventorySnapshot),
		error: Schema.String,
		checkedAt: Schema.String,
	},
	CancelledImport: {},
	Replaced: {},
})

/** Full stock-taking is separate from the plan's short gather list. */
const InventoryContent = Html.component({
	name: 'Inventory',
	restore: false,
	props: Schema.Struct({ gameId: Schema.String, open: Schema.Boolean }),
	model: Schema.Struct({
		search: Schema.String,
		onlyPlan: Schema.Boolean,
		page: Schema.Number,
		importing: Schema.Boolean,
		liveSetup: Schema.Boolean,
		live: Schema.NullOr(InventoryLiveSelection),
		liveRoomId: Schema.NullOr(Schema.String),
		claiming: Schema.Boolean,
		generation: Schema.Number,
		sequence: Schema.Number,
		selectionChanged: Schema.Boolean,
		blocked: Schema.Boolean,
		sync: InventorySync,
		history: Schema.Array(
			Schema.Struct({ at: Schema.String, message: Schema.String })
		),
		confirmingClear: Schema.Boolean,
		notice: Schema.String,
	}),
	message: InventoryMessage,
	events: UiSchema.TaggedEnum({
		Opened: {},
		Closed: {},
		Replaced: {},
		SyncChanged: { active: Schema.Boolean },
		InventorySyncChanged: { state: InventorySync },
	}),
	reads: {
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
		room: { provider: Rooms, select: (_model, props) => props.gameId },
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
	},
}).make({
	init: () => ({
		search: '',
		onlyPlan: false,
		page: 0,
		importing: false,
		liveSetup: false,
		live: null,
		liveRoomId: null,
		claiming: false,
		generation: 0,
		sequence: -1,
		selectionChanged: false,
		blocked: false,
		sync: emptyInventorySync,
		history: [],
		confirmingClear: false,
		notice: '',
	}),
	subscriptions: ({ model, props }) => {
		const live = model.live
		return [
			live &&
				Subscription.make('inventory-live-owner', props.gameId, (gameId) =>
					Atom.toStream(roomState(gameId)).pipe(
						Stream.changesWith(
							(a, b) =>
								a.id === b.id &&
								a.status === b.status &&
								a.hosting === b.hosting
						),
						Stream.as(InventoryMessage.RoomChanged())
					)
				),
			live &&
				!model.blocked &&
				Subscription.make('inventory-live', model.generation, () =>
					Stream.fromEffectSchedule(
						readLiveInventory(live.source, props.gameId).pipe(
							Effect.match({
								onSuccess: (snapshot) => ({ snapshot, error: '' }),
								onFailure: (error) => ({ snapshot: null, error }),
							}),
							Effect.flatMap((result) =>
								DateTime.now.pipe(
									Effect.map((now) =>
										InventoryMessage.Polled({
											...result,
											generation: model.generation,
											checkedAt: DateTime.formatIso(now),
										})
									)
								)
							)
						),
						Schedule.forever.pipe(
							Schedule.setInputType<
								ReturnType<typeof InventoryMessage.Polled>
							>(),
							Schedule.addDelay(({ input }) =>
								Effect.succeed(
									Duration.seconds(input.snapshot?.live?.intervalSeconds ?? 2)
								)
							)
						)
					)
				),
		]
	},
	update: ($, message) => {
		const room = $.reads.room
		if (
			((room.id !== null && room.status !== 'connected') ||
				room.liveSync ||
				$.model.claiming) &&
			[
				'PickedItem',
				'UpdatedOwned',
				'StartedImport',
				'StartedLiveSetup',
				'StartedLive',
				'RequestedClear',
				'ConfirmedClear',
			].includes(message._tag)
		)
			return $.model
		switch (message._tag) {
			case 'Opened':
				return $.evolve({
					search: '',
					onlyPlan: false,
					page: 0,
					importing: false,
					confirmingClear: false,
					notice: '',
				}).emit({ _tag: 'Opened' })
			case 'Closed':
				return $.evolve({ importing: false, confirmingClear: false }).emit({
					_tag: 'Closed',
				})
			case 'Searched':
				return $.evolve({ search: message.value, page: 0 })
			case 'Filtered':
				return $.evolve({ onlyPlan: message.onlyPlan, page: 0 })
			case 'Paged':
				return $.evolve({ page: message.page })
			case 'PickedItem':
				if ($.model.live) return $.model
				return $.evolve({
					search: itemName(
						AsyncResult.isSuccess($.queries.game)
							? $.queries.game.value
							: undefined,
						message.item
					),
					onlyPlan: false,
					page: 0,
				}).run(
					SavedPlans.set($.props.gameId, {
						...$.reads.saved,
						inventory: {
							...$.reads.saved.inventory,
							[message.item]: $.reads.saved.inventory[message.item] ?? 0,
						},
					})
				)
			case 'UpdatedOwned':
				if ($.model.live) return $.model
				return $.run(
					SavedPlans.set($.props.gameId, {
						...$.reads.saved,
						inventory: {
							...$.reads.saved.inventory,
							[message.item]: parseQty(message.value),
						},
					})
				)
			case 'StartedImport':
				if ($.model.live) return $.model
				return $.evolve({
					importing: true,
					liveSetup: false,
					confirmingClear: false,
					notice: '',
				})
			case 'StartedLiveSetup':
				return $.evolve({
					importing: true,
					liveSetup: true,
					confirmingClear: false,
					notice: '',
				})
			case 'StartedLive':
				if ($.model.live) return $.model
				return $.evolve({
					claiming: true,
					importing: false,
					notice: 'Starting live sync…',
				}).run(
					SetRoomLiveSync.make({
						gameId: $.props.gameId,
						id: room.id,
						active: true,
					}).pipe(
						Command.map((error) =>
							InventoryMessage.ClaimedLive({
								connection: message.connection,
								roomId: room.id,
								error,
							})
						)
					)
				)
			case 'ClaimedLive':
				if (message.error || message.roomId !== room.id)
					return $.evolve({
						claiming: false,
						notice:
							message.error ?? 'The room changed. Set up live sync again.',
					})
				return $.evolve({
					live: message.connection,
					liveRoomId: message.roomId,
					claiming: false,
					importing: false,
					confirmingClear: false,
					generation: $.model.generation + 1,
					sequence: -1,
					selectionChanged: false,
					blocked: false,
					sync: emptyInventorySync,
					history: [],
					notice: '',
				}).emit({ _tag: 'SyncChanged', active: true })
			case 'RoomChanged':
				if (
					!$.model.live ||
					(room.id === $.model.liveRoomId &&
						(room.id === null || (room.status === 'connected' && room.hosting)))
				)
					return $.model
				return $.evolve({
					live: null,
					generation: $.model.generation + 1,
					sync: emptyInventorySync,
					notice:
						'Live sync stopped because the room connection changed. Set it up again to become the host.',
				}).emit({ _tag: 'SyncChanged', active: false })
			case 'StoppedLive':
				return $.evolve({
					live: null,
					generation: $.model.generation + 1,
					sync: emptyInventorySync,
					notice: 'Live sync disconnected. Last good inventory retained.',
				})
					.emit({ _tag: 'SyncChanged', active: false })
					.run(
						SetRoomLiveSync.make({
							gameId: $.props.gameId,
							id: $.model.liveRoomId,
							active: false,
						}).pipe(Command.asNoop)
					)
			case 'ToggledBackpack': {
				const live = $.model.live
				if (
					!live ||
					$.model.blocked ||
					(room.id !== null && (room.status !== 'connected' || !room.hosting))
				)
					return $.model
				const chests = live.selected.filter(
					(id) => !live.backpacks.includes(id)
				)
				return $.evolve({
					live: {
						...live,
						selected: message.included
							? [...chests, ...live.backpacks]
							: chests,
					},
					generation: $.model.generation + 1,
					selectionChanged: true,
				})
			}
			case 'Polled': {
				const live = $.model.live
				if (
					!live ||
					room.id !== $.model.liveRoomId ||
					(room.id !== null &&
						(room.status !== 'connected' || !room.hosting)) ||
					$.model.blocked ||
					message.generation !== $.model.generation
				)
					return $.model
				const historyFor = (sync: InventorySync) =>
					sync.paused === $.model.sync.paused &&
					sync.error === $.model.sync.error
						? $.model.history
						: [
								...$.model.history,
								{
									at: message.checkedAt,
									message: sync.error || 'Live sync resumed.',
								},
							].slice(-5)
				const setStatus = (sync: InventorySync, blocked = false) => {
					const step = $.evolve({
						sync,
						blocked,
						history: historyFor(sync),
					}).emit({
						_tag: 'InventorySyncChanged',
						state: sync,
					})
					return room.id === null
						? step
						: step.run(
								SetLiveInventory.make({
									gameId: $.props.gameId,
									roomId: room.id,
									inventory: $.reads.saved.inventory,
									inventorySync: sync,
								})
							)
				}
				const pause = (error: string, blocked = false) =>
					setStatus({ ...$.model.sync, error, paused: true }, blocked)
				if (!message.snapshot) return pause(message.error)
				const snapshot = message.snapshot
				if (!snapshot.live || snapshot.live.session !== live.session)
					return pause(
						'The game session changed. Disconnect and reconnect to review its containers. Last good counts are retained.',
						true
					)
				if (snapshot.base?.id !== live.base?.id)
					return pause(
						'The inventory base changed. Disconnect and reconnect to review it. Last good counts are retained.',
						true
					)
				if (
					live.selected.some(
						(id) =>
							!snapshot.containers.some((container) => container.id === id)
					)
				)
					return pause(
						'A selected container is no longer loaded or in range. Return to it to resume, or disconnect and review containers. Last good counts are retained.'
					)
				if (snapshot.live.sequence < $.model.sequence)
					return pause(
						'The live export moved backwards. Disconnect and reconnect to review it. Last good counts are retained.',
						true
					)
				if (
					snapshot.live.sequence === $.model.sequence &&
					!$.model.selectionChanged
				)
					return $.model.sync.paused
						? setStatus({ ...$.model.sync, error: '', paused: false })
						: $.model
				if (!AsyncResult.isSuccess($.queries.game)) return $.model
				const selected = snapshot.base
					? [
							...new Set([
								...live.selected,
								...snapshot.containers
									.filter((container) => container.kind !== 'backpack')
									.map((container) => container.id),
							]),
						]
					: live.selected
				const preview = inventoryPreview(
					snapshot,
					selected,
					live.aliases,
					$.queries.game.value
				)
				if (
					preview.unknown.length > 0 &&
					Object.keys(preview.inventory).length === 0
				)
					return pause(
						'No live items match the planner. Disconnect and review item matches. Last good counts are retained.'
					)
				const workstations = snapshot.containers.flatMap((container) =>
					selected.includes(container.id) && container.workstation
						? [
								{
									id: container.id,
									name: container.name,
									...container.workstation,
								},
							]
						: []
				)
				const sync: InventorySync = {
					updatedAt: snapshot.exportedAt,
					error: '',
					unknown: preview.unknown.length,
					access: preview.access,
					stations: workstations,
					paused: false,
				}
				return $.evolve({
					live: { ...live, selected },
					sequence: snapshot.live.sequence,
					selectionChanged: false,
					sync,
					history: historyFor(sync),
				})
					.emit({
						_tag: 'InventorySyncChanged',
						state: sync,
					})
					.run(
						SetLiveInventory.make({
							gameId: $.props.gameId,
							roomId: $.model.liveRoomId,
							inventorySync: sync,
							inventory: replaceInventory(
								$.reads.saved.inventory,
								preview.inventory,
								$.props.gameId,
								preview.flame
							),
						})
					)
			}
			case 'RequestedClear':
				if ($.model.live) return $.model
				return $.evolve({ confirmingClear: true, notice: '' })
			case 'CancelledClear':
				return $.evolve({ confirmingClear: false }).run(
					HtmlCommand.focus(InventoryTitle, () => Component.noop)
				)
			case 'ConfirmedClear':
				if ($.model.live || !$.model.confirmingClear) return $.model
				return $.evolve({
					confirmingClear: false,
					search: '',
					page: 0,
					notice: 'Inventory cleared. Your crafting targets are unchanged.',
				})
					.run(
						SavedPlans.set($.props.gameId, {
							...$.reads.saved,
							inventory: replaceInventory(
								$.reads.saved.inventory,
								{},
								$.props.gameId,
								{}
							),
						})
					)
					.run(HtmlCommand.focus(InventoryTitle, () => Component.noop))
					.emit({ _tag: 'Replaced' })
			case 'CancelledImport':
				return $.evolve({ importing: false })
			case 'Replaced':
				return $.evolve({
					importing: false,
					page: 0,
					search: '',
					notice: 'Inventory replaced. Your crafting targets are unchanged.',
				}).emit({ _tag: 'Replaced' })
		}
	},
	view: (h, model) => {
		const saved = h.reads.saved
		const room = h.reads.room
		const disconnected = room.id !== null && room.status !== 'connected'
		const readOnly = disconnected || room.liveSync || model.claiming
		const retained = replaceInventory(saved.inventory, {}, h.props.gameId, {})
		const shared = room.liveSync && !room.hosting ? room.inventorySync : null
		const sync = shared ?? model.sync
		const stations = sync.stations
		const paused = sync.paused || disconnected
		const syncBadge = h.span
			.attr('role', 'status')
			.class(
				'inline-flex w-fit shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium',
				paused
					? 'border-ember/30 bg-ember/10 text-ember'
					: sync.updatedAt
						? 'border-moss/30 bg-moss/10 text-moss'
						: 'border-base-item/30 bg-base-item/10 text-base-item'
			)
			.children(
				h.span
					.attr('aria-hidden', 'true')
					.class('size-1.5 rounded-full bg-current'),
				paused
					? 'Live sync paused'
					: sync.updatedAt
						? 'Live sync connected'
						: 'Live sync waiting'
			)
		const running = stations.filter(
			(station) => station.state === 'running'
		).length
		const game = AsyncResult.isSuccess(h.queries.game)
			? h.queries.game.value
			: undefined
		const nameOf = (item: string) => itemName(game, item)
		const pauseReason = disconnected
			? 'Room disconnected. Last known counts are retained.'
			: sync.error || 'The room host has paused live sync.'
		const recovery = disconnected
			? 'Reconnect to the room before restarting live sync.'
			: shared
				? 'The room host manages this connection.'
				: model.blocked
					? 'Reconnect required. Automatic retries are stopped.'
					: 'Retrying automatically.'
		const liveStatus = sync.updatedAt
			? `${shared ? 'Shared by room host' : model.live?.source.kind === 'api' ? 'Companion API' : 'Export folder'} · ${model.live?.base ? `${model.live.base.name} · ` : ''}Last accepted update ${DateTime.formatLocal(DateTime.makeUnsafe(sync.updatedAt), { timeStyle: 'medium' })}${model.live ? ` · ${model.live.selected.length} selected container${model.live.selected.length === 1 ? '' : 's'}` : ''} · ${sync.unknown} unmapped item types skipped`
			: 'Waiting for the first accepted game update…'
		const canClear =
			!readOnly &&
			Object.entries(saved.inventory).some(
				([item, qty]) => qty > 0 && !Object.hasOwn(retained, item)
			)
		const planItems = new Set(
			AsyncResult.isSuccess(h.queries.game)
				? planFor(indexFor(h.queries.game.value), saved).nodes.map(
						(node) => node.item
					)
				: []
		)
		for (const item of planItems)
			for (const member of groupMembers(game?.ingredientGroups?.[item]))
				planItems.add(member)
		const workstations = stations.map((station) => {
			const output = AsyncResult.isSuccess(h.queries.game)
				? workstationOutput(station, h.queries.game.value)
				: undefined
			return {
				...station,
				output,
				inPlan: output !== undefined && planItems.has(output),
			}
		})
		const count = Object.values(saved.inventory).filter((qty) => qty > 0).length
		const items = [...new Set([...Object.keys(saved.inventory), ...planItems])]
			.filter(
				(item) =>
					(!game?.ingredientGroups?.[item] ||
						(saved.inventory[item] ?? 0) > 0) &&
					(!model.onlyPlan || planItems.has(item)) &&
					nameOf(item).toLowerCase().includes(model.search.trim().toLowerCase())
			)
			.sort(
				(a, b) =>
					Number(planItems.has(b)) - Number(planItems.has(a)) ||
					nameOf(a).localeCompare(nameOf(b))
			)
		const page = Math.min(
			model.page,
			Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1)
		)
		return Dialog(h, {
			props: {
				open: h.props.open,
				modal: true,
				disablePointerDismissal: true,
			},
			onEmit: {
				RequestedOpen: () => InventoryMessage.Opened(),
				RequestedClose: () => InventoryMessage.Closed(),
				Settled: () => undefined,
			},
			view: (dialog) =>
				h.div.class('flex flex-wrap items-center gap-x-3 gap-y-1').children(
					dialog
						.trigger(h.button)
						.attrs({ type: 'button' })
						.class(
							'min-h-8 cursor-pointer rounded-md px-2 text-xs text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ember'
						)
						.children(`Inventory (${formatQty(count)})`),
					(model.live || shared) &&
						!h.props.open &&
						(paused
							? h.button
									.attrs({
										type: 'button',
										'aria-label': 'View sync issue',
										'aria-haspopup': 'dialog',
									})
									.class(
										'min-h-11 cursor-pointer rounded-md hover:bg-hover focus-visible:outline-2 focus-visible:outline-ember'
									)
									.on('click', InventoryMessage.Opened())
									.children(syncBadge)
							: syncBadge),
					(model.live || shared) &&
						!h.props.open &&
						paused &&
						h.p
							.attr('role', 'status')
							.class('basis-full text-right text-xs text-ember')
							.children(pauseReason),
					(model.live || shared) &&
						!h.props.open &&
						sync.updatedAt &&
						!paused &&
						h.p
							.class('max-w-48 text-xs text-muted-foreground')
							.children(
								`${running} workstation${running === 1 ? '' : 's'} crafting`
							),
					dialog.portal(h.div)?.children(
						dialog.backdrop(h.div.class('fixed inset-0 bg-black/50')),
						dialog
							.viewport(
								h.div.class('fixed inset-0 grid place-items-center sm:p-8')
							)
							.children(
								dialog
									.popup(
										h.div.class(
											'inventory-dialog flex h-dvh w-full max-w-3xl flex-col overflow-hidden border border-border bg-background shadow-xl sm:h-[min(760px,calc(100dvh-4rem))] sm:rounded-xl'
										)
									)
									.children(
										h.header
											.class(
												'flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4'
											)
											.children(
												h.div.children(
													dialog
														.title(
															h.h2
																.ref(InventoryTitle)
																.attr('tabindex', '-1')
																.class('text-lg font-semibold')
														)
														.children('Inventory'),
													dialog
														.description(
															h.p.class('mt-1 text-sm text-muted-foreground')
														)
														.children(
															disconnected
																? 'Room disconnected. Reconnect before editing shared inventory.'
																: room.liveSync || model.live
																	? room.hosting
																		? 'You are hosting live sync. Manual edits are locked for everyone in this room.'
																		: model.live
																			? 'Game counts control your stock. Disconnect live sync to edit quantities or record crafts.'
																			: 'A room member is hosting live sync. Manual edits are locked until they disconnect.'
																	: h.reads.room.id !== null
																		? 'Shared stock for this room. Quantity edits update everyone.'
																		: 'Your stock for this game. Quantity edits save immediately.'
														)
												),
												dialog
													.close(
														h.button.class(
															'min-h-11 cursor-pointer rounded-md px-3 text-sm hover:bg-hover focus-visible:outline-2 focus-visible:outline-ember'
														)
													)
													.attrs({
														type: 'button',
														'aria-label': 'Close inventory',
													})
													.children('Close')
											),
										(model.live || shared) &&
											h.section
												.class(
													'flex min-h-0 max-h-[40dvh] flex-col gap-2 overflow-y-auto border-b border-border px-5 py-3 [&>*]:shrink-0'
												)
												.children(
													syncBadge,
													paused &&
														h.div
															.attr('role', 'status')
															.class('flex flex-col gap-1 text-sm text-ember')
															.children(
																h.p.children(pauseReason),
																h.p.class('font-medium').children(recovery)
															),
													h.p
														.class('text-xs text-muted-foreground')
														.children(liveStatus),
													model.live &&
														model.history.length > 0 &&
														h.details.children(
															h.summary
																.class(
																	'min-h-11 cursor-pointer content-center rounded px-2 text-sm hover:bg-hover focus-visible:outline-2 focus-visible:outline-ember'
																)
																.children('Recent sync events'),
															h.p
																.class('mb-2 text-xs text-muted-foreground')
																.children(
																	'Last 5 status changes on this browser. Cleared when you reconnect or reload.'
																),
															h.ol
																.class(
																	'flex max-h-24 flex-col gap-2 overflow-y-auto text-xs'
																)
																.children(
																	[...model.history]
																		.reverse()
																		.map((event, index) =>
																			h.li.key(String(index)).children(
																				h.time
																					.attr('datetime', event.at)
																					.class(
																						'mr-2 text-muted-foreground tabular-nums'
																					)
																					.children(
																						DateTime.formatLocal(
																							DateTime.makeUnsafe(event.at),
																							{ timeStyle: 'medium' }
																						)
																					),
																				event.message
																			)
																		)
																)
														),
													stations.length > 0 &&
														h.div.class('max-h-36 overflow-y-auto').children(
															h.h3
																.class('text-sm font-medium')
																.children('Selected workstations'),
															h.p
																.class('text-xs text-muted-foreground')
																.children(
																	paused
																		? 'Last known states. Live sync is paused.'
																		: 'Unfinished crafts do not count as owned. Plan matches use the output item, not the chosen recipe. Remaining time is unavailable.'
																),
															h.ul.class('mt-2 flex flex-col gap-2').children(
																workstations.map((station) =>
																	h.li
																		.key(station.id)
																		.class(
																			'flex flex-wrap justify-between gap-x-3 text-sm'
																		)
																		.children(
																			h.span.children(station.name),
																			h.span
																				.class('text-muted-foreground')
																				.children(
																					`${workstationLabels[station.state]}${station.output ? ` ${nameOf(station.output)} · ${station.inPlan ? 'In this plan' : 'Not in this plan'}` : station.recipeId ? ` · Unknown recipe ${station.recipeId}` : ''}`
																				)
																		)
																)
															)
														),
													model.live &&
														h.label
															.class(
																'flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-hover'
															)
															.children(
																h.input
																	.attrs({
																		type: 'checkbox',
																	})
																	.disabled(
																		disconnected ||
																			model.blocked ||
																			model.live.backpacks.length === 0
																	)
																	.checked(
																		model.live.backpacks.some((id) =>
																			model.live?.selected.includes(id)
																		)
																	)
																	.on('change', (event) =>
																		InventoryMessage.ToggledBackpack({
																			included: event.checked,
																		})
																	),
																'Include backpack'
															),
													model.live &&
														FluidButton(h, {
															children: 'Disconnect live sync',
															variant: 'tertiary',
															onPress: InventoryMessage.StoppedLive(),
														})
												),
										model.importing
											? h.div
													.class(
														'min-h-0 flex-1 overflow-y-auto overscroll-contain p-5'
													)
													.children(
														InventoryImport(h, {
															key: 'inventory-import',
															props: {
																gameId: h.props.gameId,
																live: model.liveSetup,
															},
															onEmit: {
																StartedLive: ({ connection }) =>
																	InventoryMessage.StartedLive({
																		connection,
																	}),
																Cancelled: () =>
																	InventoryMessage.CancelledImport(),
																Replaced: () => InventoryMessage.Replaced(),
															},
														})
													)
											: h.div.class('flex min-h-0 flex-1 flex-col').children(
													h.div
														.class(
															'flex shrink-0 flex-col gap-3 border-b border-border p-5'
														)
														.children(
															model.notice &&
																h.p
																	.attr('role', 'status')
																	.class('text-sm text-moss')
																	.children(model.notice),
															h.label
																.attr('for', 'inventory-search')
																.class('text-sm font-medium')
																.children('Search inventory'),
															Input(h, {
																id: 'inventory-search',
																element:
																	dialog.openMethod === 'touch'
																		? h.input
																		: dialog.initialFocus(h.input),
																type: 'search',
																value: model.search,
																ariaLabel: 'Search inventory',
																placeholder: 'Filter by item name…',
																autoComplete: 'off',
																onInput: (value) =>
																	InventoryMessage.Searched({ value }),
															}),
															h.div
																.class(
																	'flex flex-wrap items-center justify-between gap-2'
																)
																.children(
																	h.div
																		.class('flex gap-1')
																		.attr('role', 'group')
																		.attr('aria-label', 'Inventory scope')
																		.children(
																			[false, true].map((onlyPlan) =>
																				FluidButton(h, {
																					children: onlyPlan
																						? 'In this plan'
																						: 'All',
																					variant:
																						model.onlyPlan === onlyPlan
																							? 'secondary'
																							: 'ghost',
																					active: model.onlyPlan === onlyPlan,
																					onPress: InventoryMessage.Filtered({
																						onlyPlan,
																					}),
																				}).attr(
																					'aria-pressed',
																					model.onlyPlan === onlyPlan
																						? 'true'
																						: 'false'
																				)
																			)
																		),
																	h.div.class('flex flex-wrap gap-2').children(
																		FluidButton(h, {
																			children: 'Clear inventory',
																			variant: 'ghost',
																			disabled: !!model.live || !canClear,
																			onPress:
																				InventoryMessage.RequestedClear(),
																		}).attr(
																			'aria-expanded',
																			model.confirmingClear ? 'true' : 'false'
																		),
																		h.props.gameId === 'enshrouded' &&
																			FluidButton(h, {
																				children: 'Import inventory',
																				variant: 'tertiary',
																				disabled: readOnly || !!model.live,
																				onPress:
																					InventoryMessage.StartedImport(),
																			}),
																		h.props.gameId === 'enshrouded' &&
																			!model.live &&
																			FluidButton(h, {
																				children: 'Set up live sync',
																				variant: 'tertiary',
																				disabled: readOnly,
																				onPress:
																					InventoryMessage.StartedLiveSetup(),
																			})
																	)
																),
															model.confirmingClear &&
																h.div
																	.attrs({
																		role: 'group',
																		'aria-label':
																			'Clear inventory confirmation',
																	})
																	.class(
																		'flex flex-col gap-3 border-t border-border pt-3'
																	)
																	.children(
																		h.p
																			.attr('role', 'alert')
																			.class('text-sm')
																			.children(
																				'Clear all saved item quantities and flame level for this game? Your crafting targets and altar progression will stay. This cannot be undone.'
																			),
																		h.div
																			.class('flex flex-wrap gap-3')
																			.children(
																				FluidButton(h, {
																					children: 'Keep inventory',
																					variant: 'secondary',
																					className: 'min-h-11',
																					onPress:
																						InventoryMessage.CancelledClear(),
																				}),
																				FluidButton(h, {
																					children: 'Clear all items',
																					variant: 'destructive',
																					className: 'min-h-11',
																					disabled: readOnly,
																					onPress:
																						InventoryMessage.ConfirmedClear(),
																				})
																			)
																	)
														),
													h.div
														.key(`${page}:${model.onlyPlan}:${model.search}`)
														.class(
															'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5'
														)
														.children(
															h.div
																.class(
																	'sticky top-0 flex justify-between bg-background py-2 text-xs text-muted-foreground'
																)
																.children(
																	h.span.children('Item'),
																	h.span
																		.class('w-28 text-center')
																		.children('Have')
																),
															items.length === 0 &&
																h.p
																	.class('py-8 text-sm text-muted-foreground')
																	.children(
																		model.search
																			? 'No inventory items match your search.'
																			: model.onlyPlan
																				? 'No items in this plan yet.'
																				: 'No inventory yet. Import a snapshot or add an item below.'
																	),
															h.ul
																.attr('aria-label', 'Inventory items')
																.children(
																	items
																		.slice(
																			page * PAGE_SIZE,
																			(page + 1) * PAGE_SIZE
																		)
																		.map((item) =>
																			h.li
																				.key(item)
																				.class(
																					'flex min-h-14 items-center justify-between gap-3 border-b border-border py-2 last:border-0'
																				)
																				.children(
																					h.div
																						.class('min-w-0')
																						.children(
																							h.p
																								.class('text-sm break-words')
																								.children(nameOf(item)),
																							planItems.has(item) &&
																								h.span
																									.class(
																										'text-xs text-muted-foreground'
																									)
																									.children('In this plan')
																						),
																					QtyInput(h, {
																						label: `${nameOf(item)} inventory`,
																						value: saved.inventory[item] ?? 0,
																						readOnly,
																						disabled:
																							!!model.live || room.liveSync,
																						onInput: (value) =>
																							InventoryMessage.UpdatedOwned({
																								item,
																								value,
																							}),
																					})
																				)
																		)
																)
														),
													h.footer
														.class(
															'flex shrink-0 flex-col gap-3 border-t border-border p-5'
														)
														.children(
															h.div
																.class(
																	'flex items-center justify-between gap-2'
																)
																.children(
																	h.p
																		.attr('aria-live', 'polite')
																		.class('text-xs text-muted-foreground')
																		.children(
																			items.length
																				? `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, items.length)} of ${items.length} items`
																				: '0 items'
																		),
																	items.length > PAGE_SIZE &&
																		h.div.class('flex gap-1').children(
																			FluidButton(h, {
																				children: 'Previous',
																				variant: 'ghost',
																				disabled: page === 0,
																				onPress: InventoryMessage.Paged({
																					page: page - 1,
																				}),
																			}),
																			FluidButton(h, {
																				children: 'Next',
																				variant: 'ghost',
																				disabled:
																					(page + 1) * PAGE_SIZE >=
																					items.length,
																				onPress: InventoryMessage.Paged({
																					page: page + 1,
																				}),
																			})
																		)
																),
															!readOnly &&
																!model.live &&
																ItemPicker(h, {
																	key: 'add-inventory',
																	props: {
																		gameId: h.props.gameId,
																		scope: 'all',
																		label: 'Add an inventory item',
																	},
																	onEmit: {
																		Added: () => undefined,
																		Picked: ({ item }) =>
																			InventoryMessage.PickedItem({ item }),
																	},
																})
														)
												)
									)
							)
					)
				),
		})
	},
})

export const Inventory = InventoryContent.pipe(
	Component.provide([SetRoomLiveSync.layer, SetLiveInventory.layer], {
		local: true,
	})
)
