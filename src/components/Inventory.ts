import { groupMembers } from '#domain/ingredients'
import {
	emptyInventorySync,
	InventoryAltar,
	InventorySnapshot,
	InventorySync,
	inventoryPreview,
	replaceInventory,
	workstationLabels,
	workstationOutput,
} from '#domain/inventory'
import type { Plan } from '#domain/plan'
import { gatherDemand, materials } from '#domain/planning/views'
import { type GameData, GameId, ItemId, itemName } from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import {
	closeGameLink,
	GameLinkSettings,
	gameLinkSettings,
	sendGameLink,
} from '#state/gameLink'
import {
	InventoryLiveSelection,
	isInventoryReload,
	readLiveInventory,
} from '#state/inventoryLive'
import { Rooms, roomState, SetRoomLiveSync } from '#state/Rooms'
import { SavedPlans, SetLiveInventory } from '#state/SavedPlans'
import {
	DateTime,
	Duration,
	Effect,
	Equal,
	Option,
	Record as Rec,
	Schedule,
	Schema,
	Stream,
} from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { Command, Component, Subscription, UiSchema } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'

import { Button as FluidButton } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { InventoryImport } from './InventoryImport.ts'
import { ItemPicker } from './ItemPicker.ts'
import { planArgs } from './plans.ts'
import { formatQty, parseQty, QtyInput } from './ui.ts'

const PAGE_SIZE = 40
const InventoryTitle = Html.ref('InventoryTitle', 'h2')
/** Mod settings the planner can change over the game link. */
const GameLinkSettingName = Schema.Literals([
	'radius',
	'liveInterval',
	'friendBackpacks',
	'showHud',
	'hudPlace',
])
type SettingName = typeof GameLinkSettingName.Type
const InventoryMessage = UiSchema.TaggedEnum({
	Left: {},
	ToggledLiveDetails: {},
	Searched: { value: Schema.String },
	Filtered: { onlyPlan: Schema.Boolean },
	Paged: { page: Schema.Number },
	PickedItem: { item: ItemId },
	UpdatedOwned: { item: ItemId, value: Schema.String },
	RequestedClear: {},
	CancelledClear: {},
	ConfirmedClear: {},
	StartedImport: {},
	StartedLiveSetup: {},
	StartedLive: { connection: InventoryLiveSelection },
	ClaimedLive: {
		connection: InventoryLiveSelection,
		roomId: Schema.NullOr(RoomId),
		error: Schema.NullOr(Schema.String),
	},
	RoomChanged: {},
	ReclaimedLive: {
		roomId: Schema.NullOr(RoomId),
		error: Schema.NullOr(Schema.String),
	},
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
	RequestedSyncNow: {},
	RefreshedLive: {},
	PickedAltar: { id: Schema.String },
	ReadGameSettings: { settings: Schema.NullOr(GameLinkSettings) },
	ChangedGameSetting: { name: GameLinkSettingName, value: Schema.String },
})

/** Asks the game to scan now, then reads again once the scan has had time to finish. */
const SyncGameNow = Command.make('SyncGameNow', {}, () =>
	sendGameLink('sync').pipe(
		Effect.andThen(Effect.sleep('1500 millis')),
		Effect.as(InventoryMessage.RefreshedLive())
	)
)

const SendGameLink = Command.make(
	'SendGameLink',
	{ args: { command: Schema.String } },
	({ command }) => sendGameLink(command)
)

const CloseGameLink = Command.make('CloseGameLink', {}, () => closeGameLink)

const HUD_LINES = 8

/** The game's mod settings, changed from the planner instead of EMF's Mods tab. */
const gameSettingsView = (
	h: Html.H<typeof InventoryMessage.Type>,
	settings: GameLinkSettings,
	nearby: boolean,
	disabled: boolean
) => {
	const change = (name: SettingName) => (event: { value: string }) =>
		InventoryMessage.ChangedGameSetting({ name, value: event.value })
	// Help sits outside the label, so it describes the control without becoming its name.
	const help = (name: SettingName, text: string | undefined) =>
		text &&
		h.p
			.attr('id', `game-setting-${name}`)
			.class('px-2 text-xs text-muted-foreground')
			.children(text)
	const toggle = (name: SettingName, label: string, text?: string) =>
		h.div.children(
			h.label
				.class(
					'flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-hover'
				)
				.children(
					h.input
						.attrs({
							type: 'checkbox',
							...(text ? { 'aria-describedby': `game-setting-${name}` } : {}),
						})
						.disabled(disabled)
						.checked(settings[name] === true)
						.on('change', (event) =>
							InventoryMessage.ChangedGameSetting({
								name,
								value: String(event.checked),
							})
						),
					label
				),
			help(name, text)
		)
	// Sliders, as in EMF's Mods tab: they cannot hold a value the game would refuse.
	const slider = (
		name: 'radius' | 'liveInterval',
		label: string,
		max: number,
		text: string
	) =>
		h.div.class('flex flex-col gap-1').children(
			h.label.class('flex flex-col gap-1 px-2 text-sm').children(
				h.span.class('font-medium').children(label),
				h.input
					.attrs({
						type: 'range',
						min: '1',
						max: String(max),
						step: '1',
						'aria-describedby': `game-setting-${name}`,
					})
					.class('min-h-11 accent-ember')
					.disabled(disabled)
					.attr('value', String(settings[name]))
					.on('change', change(name))
			),
			help(name, text)
		)
	return h.fieldset.class('flex flex-col gap-2').children(
		h.legend.class('px-2 pb-1 text-sm font-medium').children('Game settings'),
		settings.friendBackpacks === undefined
			? h.p
					.class('px-2 text-xs text-muted-foreground')
					.children(
						"Update the inventory mod to 0.7.0 to include friends' backpacks."
					)
			: toggle(
					'friendBackpacks',
					"Include friends' backpacks",
					'Every connected player’s bag and action bar. Everyone who sees this inventory sees their counts.'
				),
		settings.liveInterval !== undefined &&
			slider(
				'liveInterval',
				`Sync every ${settings.liveInterval} s`,
				60,
				'How often the game sends an update, 1 to 60 seconds.'
			),
		nearby &&
			settings.radius !== undefined &&
			slider(
				'radius',
				`Storage radius ${settings.radius} m`,
				100,
				'How far from you the game counts storage, 1 to 100 m.'
			),
		settings.showHud !== undefined &&
			toggle('showHud', 'Show what the plan needs in game'),
		settings.showHud === true &&
			settings.hudPlace !== undefined &&
			h.label.class('flex flex-col gap-1 px-2 text-sm').children(
				h.span.class('font-medium').children('Plan list position'),
				h.select
					.class(
						'min-h-11 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ember'
					)
					.disabled(disabled)
					.on('change', change('hudPlace'))
					.children(
						(['top right', 'bottom right', 'bottom left'] as const).map(
							(place) =>
								h.option
									.key(place)
									.attr('value', place)
									.selected(place === settings.hudPlace)
									.children(place[0]!.toUpperCase() + place.slice(1))
						)
					)
			)
	)
}

/** The `hud` command: one line per material still to gather, such as \`Metal Scraps 12 / 40\`. */
const hudText = (plan: Plan, game: GameData) => {
	const rows = materials(plan)
		.map((stack) => ({ item: stack.item, ...gatherDemand(plan, stack.item) }))
		.filter((row) => row.needed > 0 && row.fromInventory < row.needed)
		.map(
			(row) =>
				`${itemName(game, row.item)} ${formatQty(row.fromInventory)} / ${formatQty(row.needed)}`
		)
	const shown =
		rows.length > HUD_LINES
			? [
					...rows.slice(0, HUD_LINES - 1),
					`+${rows.length - HUD_LINES + 1} more to gather`,
				]
			: rows
	return ['hud', ...shown].join('\n')
}

/** Live sync as the planner sees it, owned by the game page's inventory. */
export const LiveStock = Schema.Struct({
	active: Schema.Boolean,
	sync: Schema.NullOr(InventorySync),
	/** Counts stock replacements, so the planner can drop its undo history. */
	replaced: Schema.Number,
})
export type LiveStock = typeof LiveStock.Type

export const pauseReasonFor = (sync: InventorySync, disconnected: boolean) =>
	disconnected
		? 'Room disconnected. Last known counts are retained.'
		: sync.error || 'The room host has paused live sync.'

/** Whether live sync is connected, waiting or paused. */
export function SyncBadge<M>(
	h: Html.H<M>,
	sync: InventorySync,
	paused: boolean
) {
	return h.span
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
}

/** The game's whole stock, as a page. It stays mounted to keep live sync polling. */
const InventoryContent = Html.component({
	name: 'Inventory',
	restore: false,
	props: Schema.Struct({
		gameId: GameId,
		/** Whether the page is open; leaving it drops a pending clear or import. */
		shown: Schema.Boolean,
	}),
	model: Schema.Struct({
		search: Schema.String,
		onlyPlan: Schema.Boolean,
		page: Schema.Number,
		importing: Schema.Boolean,
		liveSetup: Schema.Boolean,
		live: Schema.NullOr(InventoryLiveSelection),
		liveRoomId: Schema.NullOr(RoomId),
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
		/** Whether the live sync details dialog is open. */
		liveDetails: Schema.Boolean,
		/** Altars the game link's last snapshot found, to choose a base from. */
		altars: Schema.Array(InventoryAltar),
		/** The planner asked the game for another base: accept its new session once. */
		rebasing: Schema.Boolean,
		/** The game's mod settings over the game link, once it reports them. */
		gameSettings: Schema.NullOr(GameLinkSettings),
	}),
	message: InventoryMessage,
	events: UiSchema.TaggedEnum({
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
		plan: {
			query: GetPlan,
			args: ({ props, reads }) => planArgs(props.gameId, reads.saved),
		},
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
		liveDetails: false,
		altars: [],
		rebasing: false,
		gameSettings: null,
	}),
	onPropsChange: (props, previous) =>
		previous.shown && !props.shown ? InventoryMessage.Left() : undefined,
	subscriptions: ({ model, props, queries }) => {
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
			// Also picks up changes made in EMF's Mods tab.
			live?.source.kind === 'link' &&
				Subscription.make('inventory-game-settings', 'link', () =>
					Stream.fromEffectSchedule(
						gameLinkSettings,
						Schedule.spaced('1 second')
					).pipe(
						Stream.changesWith((a, b) => Equal.equals(a, b)),
						Stream.map((settings) =>
							InventoryMessage.ReadGameSettings({ settings })
						)
					)
				),
			// The game shows what the plan still needs to gather, nearest to done last.
			live?.source.kind === 'link' &&
				AsyncResult.isSuccess(queries.plan) &&
				AsyncResult.isSuccess(queries.game) &&
				Subscription.make(
					'inventory-game-hud',
					hudText(queries.plan.value, queries.game.value),
					(text) =>
						// Repeats, so a game that restarts gets the list again.
						Stream.fromEffectSchedule(
							sendGameLink(text),
							Schedule.spaced('10 seconds')
						).pipe(Stream.drain)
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
			case 'Left':
				return $.evolve({
					importing: false,
					confirmingClear: false,
					notice: '',
					liveDetails: false,
				})
			case 'ToggledLiveDetails':
				return $.evolve({ liveDetails: !$.model.liveDetails })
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
				// A reclaim in flight settles in ReclaimedLive.
				if (!$.model.live || $.model.claiming) return $.model
				if (room.id !== $.model.liveRoomId)
					return $.evolve({
						live: null,
						liveDetails: false,
						generation: $.model.generation + 1,
						sync: emptyInventorySync,
						notice:
							'Live sync stopped because the room changed. Set it up again to become the host.',
					}).emit({ _tag: 'SyncChanged', active: false })
				// While disconnected, polls are ignored; after reconnecting, host again.
				if (room.id === null || room.status !== 'connected' || room.hosting)
					return $.model
				return $.evolve({
					claiming: true,
					notice: 'Resuming live sync…',
				}).run(
					SetRoomLiveSync.make({
						gameId: $.props.gameId,
						id: room.id,
						active: true,
					}).pipe(
						Command.map((error) =>
							InventoryMessage.ReclaimedLive({ roomId: room.id, error })
						)
					)
				)
			case 'ReclaimedLive':
				if (!$.model.live)
					return message.error
						? $.evolve({ claiming: false })
						: $.evolve({ claiming: false }).run(
								SetRoomLiveSync.make({
									gameId: $.props.gameId,
									id: message.roomId,
									active: false,
								}).pipe(Command.asNoop)
							)
				if (message.roomId === room.id && message.error === null)
					// The room reloads server counts, so push the next export in full.
					return $.evolve({
						claiming: false,
						generation: $.model.generation + 1,
						sequence: -1,
						notice: '',
					})
				if (message.roomId === room.id && room.status !== 'connected')
					return $.evolve({ claiming: false, notice: '' })
				return $.evolve({
					live: null,
					claiming: false,
					liveDetails: false,
					generation: $.model.generation + 1,
					sync: emptyInventorySync,
					notice:
						'Could not resume live sync after reconnecting. Set it up again to become the host.',
				}).emit({ _tag: 'SyncChanged', active: false })
			case 'RequestedSyncNow':
				if ($.model.live?.source.kind !== 'link' || $.model.blocked)
					return $.model
				return $.run(SyncGameNow.make())
			case 'RefreshedLive':
				// Restarts polling, so the scan the game just made is read now.
				if (!$.model.live) return $.model
				return $.evolve({ generation: $.model.generation + 1 })
			case 'PickedAltar': {
				const live = $.model.live
				if (
					live?.source.kind !== 'link' ||
					$.model.blocked ||
					(live.base?.id ?? 'nearby') === message.id
				)
					return $.model
				return $.evolve({ rebasing: true }).run(
					SendGameLink.make({ command: `altar ${message.id}` }).pipe(
						Command.asNoop
					)
				)
			}
			case 'ReadGameSettings':
				return $.evolve({ gameSettings: message.settings })
			case 'ChangedGameSetting': {
				const settings = $.model.gameSettings
				if (
					$.model.live?.source.kind !== 'link' ||
					$.model.blocked ||
					!settings ||
					!(message.name in settings)
				)
					return $.model
				const value =
					message.name === 'friendBackpacks' || message.name === 'showHud'
						? message.value === 'true'
						: message.name === 'hudPlace'
							? message.value
							: Number(message.value)
				const next = Schema.decodeUnknownOption(GameLinkSettings)({
					...settings,
					[message.name]: value,
				})
				if (
					Option.isNone(next) ||
					next.value[message.name] === settings[message.name]
				)
					return $.model
				// Shown at once; the game's next report confirms or corrects it.
				return $.evolve({ gameSettings: next.value }).run(
					SendGameLink.make({
						command: `set ${message.name} ${String(value)}`,
					}).pipe(Command.asNoop)
				)
			}
			case 'StoppedLive':
				return $.evolve({
					live: null,
					liveDetails: false,
					altars: [],
					rebasing: false,
					gameSettings: null,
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
					.run(CloseGameLink.make().pipe(Command.asNoop))
			case 'ToggledBackpack': {
				const live = $.model.live
				if (
					!live ||
					$.model.blocked ||
					(room.id !== null && (room.status !== 'connected' || !room.hosting))
				)
					return $.model
				return $.evolve({
					live: {
						...live,
						includeBackpack: message.included,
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
				// A base the planner chose starts a new session in the same game.
				const rebased =
					$.model.rebasing &&
					!!snapshot.live &&
					snapshot.live.session !== live.session
				const reloaded =
					rebased ||
					(!!snapshot.live &&
						snapshot.base?.id === live.base?.id &&
						isInventoryReload(live.session, snapshot.live.session))
				if (
					!snapshot.live ||
					(snapshot.live.session !== live.session && !reloaded)
				)
					return pause(
						'The game session changed. Disconnect and reconnect to review its containers. Last good counts are retained.',
						true
					)
				if (!rebased && snapshot.base?.id !== live.base?.id)
					return pause(
						'The inventory base changed. Disconnect and reconnect to review it. Last good counts are retained.',
						true
					)
				if (!reloaded && snapshot.live.sequence < $.model.sequence)
					return pause(
						'The live export moved backwards. Disconnect and reconnect to review it. Last good counts are retained.',
						true
					)
				if (
					!reloaded &&
					snapshot.live.sequence === $.model.sequence &&
					!$.model.selectionChanged
				)
					return $.model.sync.paused
						? setStatus({ ...$.model.sync, error: '', paused: false })
						: $.model
				if (!AsyncResult.isSuccess($.queries.game)) return $.model
				// Include backpack is the host's own; friends' bags follow the game setting.
				const selected = snapshot.containers
					.filter(
						(container) =>
							live.includeBackpack ||
							container.kind !== 'backpack' ||
							container.friend === true
					)
					.map((container) => container.id)
				const preview = inventoryPreview(
					snapshot,
					selected,
					live.aliases,
					$.queries.game.value
				)
				const sync: InventorySync = {
					updatedAt: snapshot.exportedAt,
					error: '',
					unknown: preview.unknown.length,
					access: preview.access,
					stations: preview.stations,
					paused: false,
				}
				const { base: _previous, ...connection } = live
				return $.evolve({
					live: {
						...connection,
						...(snapshot.base ? { base: snapshot.base } : {}),
						selected,
						session: snapshot.live.session,
					},
					altars: snapshot.altars ?? [],
					rebasing: rebased ? false : $.model.rebasing,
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
		const syncBadge = SyncBadge(h, sync, paused)
		const game = AsyncResult.isSuccess(h.queries.game)
			? h.queries.game.value
			: undefined
		const nameOf = (item: ItemId) => itemName(game, item)
		const pauseReason = pauseReasonFor(sync, disconnected)
		const recovery = disconnected
			? model.live
				? 'Live sync resumes when the room reconnects.'
				: 'Reconnect to the room before restarting live sync.'
			: shared
				? 'The room host manages this connection.'
				: model.blocked
					? 'Reconnect required. Automatic retries are stopped.'
					: 'Retrying automatically.'
		const liveStatus = sync.updatedAt
			? `${shared ? 'Shared by room host' : model.live?.source.kind === 'api' ? 'Companion API' : model.live?.source.kind === 'link' ? 'Game link' : 'Export folder'} · ${model.live?.base ? `${model.live.base.name} · ` : ''}Last accepted update ${DateTime.formatLocal(DateTime.makeUnsafe(sync.updatedAt), { timeStyle: 'medium' })}${model.live ? ` · ${model.live.selected.length} synced container${model.live.selected.length === 1 ? '' : 's'}` : ''} · ${sync.unknown} unmapped item types skipped`
			: 'Waiting for the first accepted game update…'
		const canClear =
			!readOnly &&
			Rec.toEntries(saved.inventory).some(
				([item, qty]) => qty > 0 && !Object.hasOwn(retained, item)
			)
		const planItems = new Set(
			AsyncResult.isSuccess(h.queries.plan)
				? h.queries.plan.value.nodes.map((node) => node.item)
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
		const items = [...new Set([...Rec.keys(saved.inventory), ...planItems])]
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
		const toolbar = h.div.class('flex flex-wrap gap-2').children(
			FluidButton(h, {
				children: 'Clear inventory',
				variant: 'ghost',
				disabled: !!model.live || !canClear,
				onPress: InventoryMessage.RequestedClear(),
			}).attr('aria-expanded', model.confirmingClear ? 'true' : 'false'),
			h.props.gameId === 'enshrouded' &&
				FluidButton(h, {
					children: 'Import inventory',
					variant: 'tertiary',
					disabled: readOnly || !!model.live,
					onPress: InventoryMessage.StartedImport(),
				}),
			h.props.gameId === 'enshrouded' &&
				!model.live &&
				FluidButton(h, {
					children: 'Set up live sync',
					variant: 'tertiary',
					disabled: readOnly,
					onPress: InventoryMessage.StartedLiveSetup(),
				})
		)
		const crafting = stations.filter(
			(station) => station.state === 'running'
		).length
		const summary = [
			sync.updatedAt
				? `Updated ${DateTime.formatLocal(DateTime.makeUnsafe(sync.updatedAt), { timeStyle: 'medium' })}`
				: 'Waiting for the first update',
			stations.length > 0 &&
				`${crafting} of ${stations.length} workstation${stations.length === 1 ? '' : 's'} crafting`,
		]
			.filter(Boolean)
			.join(' · ')
		const live = model.live || shared
		const liveDetails =
			live &&
			h.div.class('flex flex-col gap-5 overflow-y-auto px-5 py-4').children(
				h.p.class('text-xs text-muted-foreground').children(liveStatus),
				h.div.children(
					stations.length > 0 &&
						h.div.children(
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
							h.ul.class('mt-2 grid gap-2 sm:grid-cols-2').children(
								workstations.map((station) =>
									h.li
										.key(station.id)
										.class('flex flex-col text-sm')
										.children(
											h.span.children(station.name),
											h.span
												.class('text-xs text-muted-foreground')
												.children(
													`${workstationLabels[station.state]}${station.output ? ` ${nameOf(station.output)} · ${station.inPlan ? 'In this plan' : 'Not in this plan'}` : station.recipeId ? ` · Unknown recipe ${station.recipeId}` : ''}`
												)
										)
								)
							)
						)
				),
				h.div.class('flex flex-col gap-2').children(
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
							h.ol.class('flex flex-col gap-2 text-xs').children(
								[...model.history].reverse().map((event, index) =>
									h.li.key(String(index)).children(
										h.time
											.attr('datetime', event.at)
											.class('mr-2 text-muted-foreground tabular-nums')
											.children(
												DateTime.formatLocal(DateTime.makeUnsafe(event.at), {
													timeStyle: 'medium',
												})
											),
										event.message
									)
								)
							)
						),
					model.live?.source.kind === 'link' &&
						model.altars.length > 0 &&
						h.label.class('flex flex-col gap-1 px-2 text-sm').children(
							h.span.class('font-medium').children('Base'),
							h.select
								.class(
									'min-h-11 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ember'
								)
								.disabled(disconnected || model.blocked || model.rebasing)
								.on('change', (event) =>
									InventoryMessage.PickedAltar({ id: event.value })
								)
								.children(
									[
										...model.altars.map((altar) => ({
											id: altar.id,
											label: `${altar.name} · ${formatQty(Math.round(altar.distance))} m away`,
										})),
										{ id: 'nearby', label: 'Storage near you (player radius)' },
									].map((option) =>
										h.option
											.key(option.id)
											.attr('value', option.id)
											.selected(
												option.id === (model.live?.base?.id ?? 'nearby')
											)
											.children(option.label)
									)
								),
							h.span
								.class('text-xs text-muted-foreground')
								.children(
									model.rebasing
										? 'Switching base…'
										: 'The game counts storage in this base, wherever you are.'
								)
						),
					model.live?.source.kind === 'link' &&
						FluidButton(h, {
							children: 'Sync now',
							variant: 'secondary',
							disabled: disconnected || model.blocked,
							onPress: InventoryMessage.RequestedSyncNow(),
						}),
					model.live &&
						h.label
							.class(
								'flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-hover'
							)
							.children(
								h.input
									.attrs({ type: 'checkbox' })
									.disabled(disconnected || model.blocked)
									.checked(model.live.includeBackpack)
									.on('change', (event) =>
										InventoryMessage.ToggledBackpack({
											included: event.checked,
										})
									),
								'Include backpack'
							),
					model.live?.source.kind === 'link' &&
						model.gameSettings &&
						gameSettingsView(
							h,
							model.gameSettings,
							!model.live.base,
							disconnected || model.blocked
						),
					model.live &&
						FluidButton(h, {
							children: 'Disconnect live sync',
							variant: 'tertiary',
							onPress: InventoryMessage.StoppedLive(),
						})
				)
			)
		const livePanel =
			live &&
			Dialog(h, {
				props: { open: model.liveDetails, modal: true },
				onEmit: {
					RequestedOpen: () => InventoryMessage.ToggledLiveDetails(),
					RequestedClose: () => InventoryMessage.ToggledLiveDetails(),
					Settled: () => undefined,
				},
				view: (dialog) =>
					h.aside
						.attr('aria-label', 'Live sync')
						.class(
							'flex flex-col gap-3 rounded-lg border border-border bg-surface-3 px-4 py-2'
						)
						.children(
							h.div
								.class('flex items-center gap-3')
								.children(
									syncBadge,
									h.p
										.class(
											'hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block'
										)
										.children(summary),
									dialog
										.trigger(h.button)
										.attrs({ type: 'button' })
										.class(
											'ml-auto min-h-11 shrink-0 cursor-pointer rounded-md px-3 text-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ember'
										)
										.children('Details')
								),
							// A pause stays in view without opening the details.
							paused &&
								h.div
									.attr('role', 'status')
									.class('flex flex-col gap-1 pb-2 text-sm text-ember')
									.children(
										h.p.children(pauseReason),
										h.p.class('font-medium').children(recovery)
									),
							dialog.portal(h.div)?.children(
								dialog.backdrop(h.div.class('fixed inset-0 bg-black/50')),
								dialog
									.viewport(
										h.div.class(
											'fixed inset-0 grid place-items-center p-4 sm:p-8'
										)
									)
									.children(
										dialog
											.popup(
												h.div.class(
													'flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xl'
												)
											)
											.children(
												h.header
													.class(
														'flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4'
													)
													.children(
														h.div
															.class('flex flex-col gap-2')
															.children(
																dialog
																	.title(h.h2.class('text-lg font-semibold'))
																	.children('Live sync'),
																syncBadge
															),
														dialog
															.close(
																h.button.class(
																	'min-h-11 cursor-pointer rounded-md px-3 text-sm hover:bg-hover focus-visible:outline-2 focus-visible:outline-ember'
																)
															)
															.attrs({
																type: 'button',
																'aria-label': 'Close live sync details',
															})
															.children('Close')
													),
												paused &&
													h.div
														.class(
															'flex flex-col gap-1 border-b border-border px-5 py-3 text-sm text-ember'
														)
														.children(
															h.p.children(pauseReason),
															h.p.class('font-medium').children(recovery)
														),
												liveDetails
											)
									)
							)
						),
			})
		return h.div
			.class(
				'mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-8 sm:py-10'
			)
			.children(
				h.header
					.class('flex flex-wrap items-end justify-between gap-4')
					.children(
						h.div
							.class('flex max-w-2xl flex-col gap-1')
							.children(
								h.h2
									.ref(InventoryTitle)
									.attr('tabindex', '-1')
									.class('text-2xl font-semibold outline-none')
									.children('Inventory'),
								h.p
									.class('text-sm text-muted-foreground')
									.children(
										disconnected
											? 'Room disconnected. Reconnect before editing shared inventory.'
											: room.liveSync || model.live
												? room.hosting
													? 'You are hosting live sync. Manual edits are locked for everyone in this room.'
													: model.live
														? 'Game counts control your stock. Disconnect live sync to edit quantities or record crafts.'
														: 'A room member is hosting live sync. Manual edits are locked until they disconnect.'
												: room.id !== null
													? 'Shared stock for this room. Quantity edits update everyone.'
													: 'Your stock for this game. Quantity edits save immediately.'
									)
							),
						!model.importing && toolbar
					),
				model.notice &&
					h.p
						.attr('role', 'status')
						.class('text-sm text-moss')
						.children(model.notice),
				model.confirmingClear &&
					h.div
						.attrs({
							role: 'group',
							'aria-label': 'Clear inventory confirmation',
						})
						.class(
							'flex flex-col gap-3 rounded-lg border border-border bg-surface-3 p-4'
						)
						.children(
							h.p
								.attr('role', 'alert')
								.class('text-sm')
								.children(
									'Clear all saved item quantities and flame level for this game? Your crafting targets and altar progression will stay. This cannot be undone.'
								),
							h.div.class('flex flex-wrap gap-3').children(
								FluidButton(h, {
									children: 'Keep inventory',
									variant: 'secondary',
									className: 'min-h-11',
									onPress: InventoryMessage.CancelledClear(),
								}),
								FluidButton(h, {
									children: 'Clear all items',
									variant: 'destructive',
									className: 'min-h-11',
									disabled: readOnly,
									onPress: InventoryMessage.ConfirmedClear(),
								})
							)
						),
				h.div.class('flex flex-col gap-6').children(
					livePanel,
					h.div.class('flex min-w-0 flex-1 flex-col gap-4').children(
						model.importing
							? InventoryImport(h, {
									key: 'inventory-import',
									props: {
										gameId: h.props.gameId,
										live: model.liveSetup,
									},
									onEmit: {
										StartedLive: ({ connection }) =>
											InventoryMessage.StartedLive({ connection }),
										Cancelled: () => InventoryMessage.CancelledImport(),
										Replaced: () => InventoryMessage.Replaced(),
									},
								})
							: [
									h.div.class('flex flex-wrap items-center gap-3').children(
										h.label
											.attr('for', 'inventory-search')
											.class('sr-only')
											.children('Search inventory'),
										h.div.class('min-w-56 flex-1').children(
											Input(h, {
												id: 'inventory-search',
												type: 'search',
												value: model.search,
												ariaLabel: 'Search inventory',
												placeholder: 'Filter by item name…',
												autoComplete: 'off',
												onInput: (value) =>
													InventoryMessage.Searched({ value }),
											})
										),
										h.div
											.class('flex gap-1')
											.attr('role', 'group')
											.attr('aria-label', 'Inventory scope')
											.children(
												[false, true].map((onlyPlan) =>
													FluidButton(h, {
														children: onlyPlan ? 'In this plan' : 'All',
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
														model.onlyPlan === onlyPlan ? 'true' : 'false'
													)
												)
											)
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
										.class('grid gap-x-8 md:grid-cols-2')
										.children(
											items
												.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
												.map((item) =>
													h.li
														.key(item)
														.class(
															'flex min-h-14 items-center justify-between gap-3 border-b border-border py-2'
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
																			.class('text-xs text-muted-foreground')
																			.children('In this plan')
																),
															QtyInput(h, {
																label: `${nameOf(item)} inventory`,
																value: saved.inventory[item] ?? 0,
																readOnly,
																disabled: !!model.live || room.liveSync,
																onInput: (value) =>
																	InventoryMessage.UpdatedOwned({
																		item,
																		value,
																	}),
															})
														)
												)
										),
									h.div
										.class('flex flex-wrap items-center justify-between gap-3')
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
														disabled: (page + 1) * PAGE_SIZE >= items.length,
														onPress: InventoryMessage.Paged({
															page: page + 1,
														}),
													})
												)
										),
									!readOnly &&
										!model.live &&
										h.div.class('max-w-md').children(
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
										),
								]
					)
				)
			)
	},
})

export const Inventory = InventoryContent.pipe(
	Component.provide([SetRoomLiveSync.layer, SetLiveInventory.layer], {
		local: true,
	})
)
