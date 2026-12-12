import { groupMembers } from '#domain/ingredients'
import {
	ContainerId,
	ExportItemId,
	InventorySnapshot,
	inventoryPreview,
	replaceInventory,
	workstationLabels,
} from '#domain/inventory'
import { GameId, ItemId, itemName } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import {
	InventoryLiveSelection,
	InventorySource,
	readLiveInventory,
} from '#state/inventoryLive'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import {
	DateTime,
	Effect,
	Record as Rec,
	Schedule,
	Schema,
	Stream,
} from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Subscription, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Button as FluidButton } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { readInventoryInWorker } from '../workers/InventoryReader.ts'
import { ItemPicker } from './ItemPicker.ts'
import { planArgs } from './plans.ts'
import { Button, formatQty } from './ui.ts'

const Stage = Schema.Literals(['containers', 'matches', 'review'])
const PAGE_SIZE = 20

const ImportMessage = UiSchema.TaggedEnum({
	ChangedStage: { stage: Stage },
	ChangedPage: { page: Schema.Number },
	PickedFile: { file: Schema.NullOr(Schema.instanceOf(File)) },
	ChangedTransport: { transport: Schema.Literals(['link', 'folder', 'api']) },
	ChangedPort: { value: Schema.String },
	ChangedToken: { value: Schema.String },
	ConnectedApi: {},
	PickedFolder: {},
	ReadLive: {
		request: Schema.Number,
		source: Schema.NullOr(InventorySource),
		snapshot: Schema.NullOr(InventorySnapshot),
		error: Schema.String,
	},
	ReadFile: {
		request: Schema.Number,
		snapshot: Schema.NullOr(InventorySnapshot),
		error: Schema.String,
	},
	ToggledContainer: { id: ContainerId },
	ToggledMatches: {},
	MappedItem: { id: ExportItemId, item: ItemId },
	ResetMatches: {},
	Applied: {},
	Cancelled: {},
})

export const InventoryImportEvents = UiSchema.TaggedEnum({
	Replaced: {},
	Cancelled: {},
	StartedLive: { connection: InventoryLiveSelection },
})

const ChooseInventoryFolder = Command.make(
	'ChooseInventoryFolder',
	{ args: { gameId: GameId, request: Schema.Number } },
	({ gameId, request }) =>
		Effect.gen(function* () {
			const folder = yield* Effect.tryPromise({
				try: () => {
					if (!window.showDirectoryPicker) throw new Error('unsupported')
					return window.showDirectoryPicker({
						mode: 'read',
						id: 'craft-planner-inventory',
					})
				},
				catch: (error) =>
					error instanceof DOMException && error.name === 'AbortError'
						? ''
						: 'Folder access was not granted. Use desktop Chrome or Edge and allow read access, or import a snapshot instead.',
			})
			const source = { kind: 'folder' as const, folder }
			const snapshot = yield* readLiveInventory(source, gameId)
			return ImportMessage.ReadLive({ request, source, snapshot, error: '' })
		}).pipe(
			Effect.catch((error) =>
				Effect.succeed(
					ImportMessage.ReadLive({
						request,
						source: null,
						snapshot: null,
						error,
					})
				)
			)
		)
)

const ConnectInventoryApi = Command.make(
	'ConnectInventoryApi',
	{
		args: {
			source: InventorySource,
			gameId: GameId,
			request: Schema.Number,
		},
	},
	({ source, gameId, request }) =>
		readLiveInventory(source, gameId).pipe(
			Effect.map((snapshot) =>
				ImportMessage.ReadLive({ request, source, snapshot, error: '' })
			),
			Effect.catch((error) =>
				Effect.succeed(
					ImportMessage.ReadLive({
						request,
						source: null,
						snapshot: null,
						error,
					})
				)
			)
		)
)

export class ReadInventory extends Command.Service<ReadInventory>()(
	'inventory/ReadInventory',
	{
		args: {
			file: Schema.instanceOf(File),
			gameId: GameId,
			request: Schema.Number,
		},
		success: ImportMessage.cases.ReadFile,
		mode: 'switch',
	}
) {
	static readonly layer = this.toLayer(({ file, gameId, request }) =>
		readInventoryInWorker(file, gameId).pipe(
			Effect.match({
				onSuccess: (snapshot) =>
					ImportMessage.ReadFile({ request, snapshot, error: '' }),
				onFailure: (error) =>
					ImportMessage.ReadFile({ request, snapshot: null, error }),
			})
		)
	)
}

/** Live sync needs one confirmation; manual imports keep their staged preview. */
export const InventoryImport = Html.component({
	name: 'InventoryImport',
	restore: false,
	props: Schema.Struct({
		gameId: GameId,
		live: Schema.optionalKey(Schema.Boolean),
	}),
	model: Schema.Struct({
		stage: Stage,
		page: Schema.Number,
		adjustMatches: Schema.Boolean,
		snapshot: Schema.NullOr(InventorySnapshot),
		selected: Schema.Array(ContainerId),
		aliases: Schema.Record(ExportItemId, ItemId),
		fileName: Schema.String,
		error: Schema.String,
		loading: Schema.Boolean,
		request: Schema.Number,
		fileKey: Schema.Number,
		transport: Schema.Literals(['link', 'folder', 'api']),
		port: Schema.String,
		token: Schema.String,
		source: Schema.NullOr(InventorySource),
	}),
	message: ImportMessage,
	events: InventoryImportEvents,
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
		stage: 'containers' as const,
		page: 0,
		adjustMatches: false,
		snapshot: null,
		selected: [],
		aliases: {},
		fileName: '',
		error: '',
		loading: false,
		request: 0,
		fileKey: 0,
		transport: 'link' as const,
		port: '43189',
		token: '',
		source: null,
	}),
	subscriptions: ({ model, props }) => [
		props.live &&
			model.transport === 'link' &&
			!model.snapshot &&
			Subscription.make('inventory-game-link', model.request, (request) =>
				Stream.fromEffectSchedule(
					readLiveInventory({ kind: 'link' }, props.gameId).pipe(
						Effect.match({
							onSuccess: (snapshot) =>
								ImportMessage.ReadLive({
									request,
									source: { kind: 'link' },
									snapshot,
									error: '',
								}),
							onFailure: (error) =>
								ImportMessage.ReadLive({
									request,
									source: null,
									snapshot: null,
									error,
								}),
						})
					),
					Schedule.spaced('1 second')
				)
			),
	],
	update: ($, message) => {
		switch (message._tag) {
			case 'ChangedStage':
				return $.evolve({ stage: message.stage, page: 0 })
			case 'ChangedPage':
				return $.evolve({ page: Math.max(0, message.page) })
			case 'ToggledMatches':
				return $.evolve({ adjustMatches: !$.model.adjustMatches, page: 0 })
			case 'ChangedTransport':
				return $.evolve({
					transport: message.transport,
					request: $.model.request + 1,
					loading: false,
					snapshot: null,
					source: null,
					selected: [],
					fileName: '',
					error: '',
					token: '',
				})
			case 'ChangedPort':
				return $.evolve({
					port: message.value,
					snapshot: null,
					source: null,
					selected: [],
					error: '',
				})
			case 'ChangedToken':
				return $.evolve({
					token: message.value,
					snapshot: null,
					source: null,
					selected: [],
					error: '',
				})
			case 'ConnectedApi': {
				const port = Number($.model.port)
				if (
					$.model.loading ||
					!$.model.token.trim() ||
					!Number.isInteger(port) ||
					port < 1 ||
					port > 65535
				)
					return $.model
				const request = $.model.request + 1
				return $.evolve({
					request,
					loading: true,
					snapshot: null,
					source: null,
					selected: [],
					error: '',
				}).run(
					ConnectInventoryApi.make({
						source: { kind: 'api', port, token: $.model.token.trim() },
						gameId: $.props.gameId,
						request,
					})
				)
			}
			case 'PickedFolder': {
				const request = $.model.request + 1
				return $.evolve({
					request,
					loading: true,
					error: '',
					snapshot: null,
					source: null,
					selected: [],
				}).run(ChooseInventoryFolder.make({ gameId: $.props.gameId, request }))
			}
			case 'ReadLive':
				if (message.request !== $.model.request) return $.model
				return $.evolve({
					source: message.source,
					snapshot: message.snapshot,
					selected:
						message.snapshot?.containers.map((container) => container.id) ?? [],
					fileName:
						message.source?.kind === 'folder'
							? message.source.folder.name
							: message.source?.kind === 'link'
								? 'Game link'
								: message.source
									? 'Local companion API'
									: '',
					error: message.error,
					loading: false,
				})
			case 'PickedFile': {
				if (!message.file) return $.model
				const request = $.model.request + 1
				return $.evolve({
					stage: 'containers',
					page: 0,
					snapshot: null,
					selected: [],
					fileName: message.file.name,
					error: '',
					loading: true,
					request,
				}).run(
					ReadInventory.make({
						file: message.file,
						gameId: $.props.gameId,
						request,
					})
				)
			}
			case 'ReadFile':
				if (message.request !== $.model.request) return $.model
				return $.evolve({
					snapshot: message.snapshot,
					selected:
						message.snapshot?.containers.map((container) => container.id) ?? [],
					error: message.error,
					loading: false,
				})
			case 'ToggledContainer':
				if (
					$.model.snapshot?.base &&
					$.model.snapshot.containers.some(
						(container) =>
							container.id === message.id && container.kind !== 'backpack'
					)
				)
					return $.model
				return $.evolve({
					selected: $.model.selected.includes(message.id)
						? $.model.selected.filter((id) => id !== message.id)
						: [...$.model.selected, message.id],
				})
			case 'MappedItem':
				return $.evolve({
					aliases: { ...$.model.aliases, [message.id]: message.item },
				})
			case 'ResetMatches':
				return $.evolve({ aliases: {}, page: 0 })
			case 'Cancelled':
				return $.evolve({
					stage: 'containers',
					source: null,
					token: '',
					snapshot: null,
					selected: [],
					fileName: '',
					error: '',
					loading: false,
					request: $.model.request + 1,
					fileKey: $.model.fileKey + 1,
				})
					.run(Command.interrupt(ReadInventory))
					.emit(InventoryImportEvents.Cancelled())
			case 'Applied': {
				if (
					$.reads.room.liveSync ||
					($.reads.room.id !== null && $.reads.room.status !== 'connected') ||
					(!$.props.live && $.model.stage !== 'review') ||
					!$.model.snapshot ||
					!AsyncResult.isSuccess($.queries.game) ||
					(!$.props.live && $.model.selected.length === 0)
				)
					return $.model
				const preview = inventoryPreview(
					$.model.snapshot,
					$.model.selected,
					$.model.aliases,
					$.queries.game.value
				)
				if (
					!$.props.live &&
					preview.unknown.length > 0 &&
					Object.keys(preview.inventory).length === 0
				)
					return $.model
				if ($.props.live) {
					if (!$.model.source || !$.model.snapshot.live) return $.model
					return $.emit(
						InventoryImportEvents.StartedLive({
							connection: {
								source: $.model.source,
								session: $.model.snapshot.live.session,
								...($.model.snapshot.base
									? { base: $.model.snapshot.base }
									: {}),
								selected: $.model.selected,
								includeBackpack: true,
								aliases: $.model.aliases,
							},
						})
					)
				}
				return $.evolve({
					stage: 'containers',
					snapshot: null,
					selected: [],
					fileName: '',
					request: $.model.request + 1,
					fileKey: $.model.fileKey + 1,
				})
					.run(
						SavedPlans.set($.props.gameId, {
							...$.reads.saved,
							inventory: replaceInventory(
								$.reads.saved.inventory,
								preview.inventory,
								$.props.gameId,
								preview.flame
							),
						})
					)
					.emit(InventoryImportEvents.Replaced())
			}
		}
	},
	view: (h, model) => {
		const snapshot = model.snapshot
		const game = h.queries.game
		const nameOf = (item: ItemId) =>
			itemName(AsyncResult.isSuccess(game) ? game.value : undefined, item)
		const preview =
			snapshot && AsyncResult.isSuccess(game)
				? inventoryPreview(snapshot, model.selected, model.aliases, game.value)
				: null
		const matched = preview ? Rec.keys(preview.inventory).length : 0
		const canReplace =
			!h.reads.room.liveSync &&
			(h.reads.room.id === null || h.reads.room.status === 'connected') &&
			!!preview &&
			!model.loading &&
			(h.props.live ||
				(model.selected.length > 0 &&
					!(preview.unknown.length > 0 && matched === 0)))
		const sources = preview
			? model.adjustMatches
				? preview.sources
				: preview.unknown
			: []
		const pages = Math.max(1, Math.ceil(sources.length / PAGE_SIZE))
		const page = Math.min(model.page, pages - 1)
		const current = h.reads.saved.inventory
		const next = preview
			? replaceInventory(
					current,
					preview.inventory,
					h.props.gameId,
					preview.flame
				)
			: current
		const planItems = new Set(
			AsyncResult.isSuccess(h.queries.plan)
				? h.queries.plan.value.nodes.map((node) => node.item)
				: []
		)
		if (AsyncResult.isSuccess(game))
			for (const item of planItems)
				for (const member of groupMembers(game.value.ingredientGroups?.[item]))
					planItems.add(member)
		const changes = [...new Set([...Rec.keys(current), ...Rec.keys(next)])]
			.sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
			.map((item) => ({ item, old: current[item] ?? 0, next: next[item] ?? 0 }))
			.filter((change) => change.old !== change.next)
		const affected = changes.filter((change) => planItems.has(change.item))
		const other = changes.filter((change) => !planItems.has(change.item))
		const added = changes.filter((change) => change.old === 0).length
		const removed = changes.filter((change) => change.next === 0).length
		const changeList = (rows: typeof changes) =>
			h.ul.class('text-sm').children(
				rows.map((change) =>
					h.li
						.key(change.item)
						.class('flex justify-between gap-3 border-b border-border py-2')
						.children(
							h.span.children(nameOf(change.item)),
							h.span
								.class('shrink-0 tabular-nums')
								.children(
									`${formatQty(change.old)} → ${formatQty(change.next)}`
								)
						)
				)
			)
		return h.section.class('flex min-h-0 flex-col gap-3').children(
			!h.props.live &&
				h.p
					.attr('role', 'status')
					.class('text-xs text-muted-foreground')
					.children(
						model.stage === 'containers'
							? '1. File & containers'
							: model.stage === 'matches'
								? '2. Match items'
								: '3. Review replacement'
					),
			h.div
				.class(model.stage === 'containers' ? 'flex flex-col gap-3' : 'hidden')
				.children(
					h.p
						.class('text-sm text-muted-foreground')
						.children(
							h.props.live
								? model.transport === 'link'
									? 'Install both mods from the download, then host your world. The planner finds the game on this PC by itself. Counts update automatically while you host.'
									: 'Choose your export folder, then press OK. Containers and item counts update automatically while you host.'
								: 'Export your backpack, nearby chests, and workstation storage with the host-only mod. Files stay in this browser.'
						),
					h.reads.room.id !== null &&
						h.p
							.class('text-sm text-muted-foreground')
							.children(
								'Replacing or live syncing inventory shares the counts with everyone in this room. Files and pairing tokens stay in this browser.'
							),
					h.a
						.attrs({
							href: '/downloads/enshrouded-inventory.zip',
							download: '',
						})
						.class(
							'text-sm text-ember underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ember'
						)
						.children('Download export mod & instructions'),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							'Experimental mod. Back up your saves before installing. Press F8 in game to track your main altar base instead of following your position. Only readable chests and automated workstations are included. Unfinished crafts do not count as owned.'
						),
					h.props.live &&
						h.fieldset.class('flex flex-wrap gap-x-5 gap-y-2').children(
							h.legend
								.class('mb-1 text-sm font-medium')
								.children('Connection method'),
							(['link', 'folder', 'api'] as const).map((transport) =>
								h.label
									.class(
										'flex min-h-11 cursor-pointer items-center gap-2 text-sm'
									)
									.children(
										h.input
											.attrs({
												type: 'radio',
												name: 'inventory-transport',
												value: transport,
											})
											.checked(model.transport === transport)
											.on(
												'change',
												ImportMessage.ChangedTransport({ transport })
											),
										transport === 'link'
											? 'Game link'
											: transport === 'folder'
												? 'Export folder'
												: 'Companion API'
									)
							)
						),
					h.props.live &&
						model.transport === 'folder' &&
						FluidButton(h, {
							children: model.loading
								? 'Reading folder…'
								: 'Choose export folder',
							variant: 'secondary',
							disabled:
								model.loading ||
								typeof window.showDirectoryPicker !== 'function',
							onPress: ImportMessage.PickedFolder(),
						}),
					h.props.live &&
						model.transport === 'folder' &&
						typeof window.showDirectoryPicker !== 'function' &&
						h.p
							.class('text-sm text-muted-foreground')
							.children(
								'Folder access requires desktop Chrome or Edge on HTTPS. You can use Companion API or manual snapshot import instead.'
							),
					h.props.live &&
						model.transport === 'api' &&
						h.form
							.class('flex flex-col gap-3')
							.on('submit', ImportMessage.ConnectedApi(), {
								preventDefault: true,
							})
							.children(
								h.p
									.class('text-sm text-muted-foreground')
									.children(
										'Set the mod to Companion API and run start-companion.cmd from the installed mod folder. Paste the pairing token shown in its window. Allow local-network access if your browser asks.'
									),
								h.label
									.attr('for', 'inventory-api-port')
									.class('text-sm font-medium')
									.children('Companion port'),
								Input(h, {
									id: 'inventory-api-port',
									type: 'number',
									value: model.port,
									min: 1,
									max: 65535,
									step: 1,
									required: true,
									disabled: model.loading,
									onInput: (value) => ImportMessage.ChangedPort({ value }),
								}),
								h.label
									.attr('for', 'inventory-api-token')
									.class('text-sm font-medium')
									.children('Pairing token'),
								Input(h, {
									id: 'inventory-api-token',
									type: 'password',
									value: model.token,
									autoComplete: 'off',
									required: true,
									maxLength: 256,
									disabled: model.loading,
									onInput: (value) => ImportMessage.ChangedToken({ value }),
								}),
								h.p
									.class('text-xs text-muted-foreground')
									.children(
										'Connects only to this PC. The token is kept in memory until you disconnect or leave the planner.'
									),
								FluidButton(h, {
									type: 'submit',
									children: model.loading
										? 'Connecting…'
										: 'Connect to companion',
									variant: 'secondary',
									disabled:
										model.loading ||
										!model.token.trim() ||
										!Number.isInteger(Number(model.port)) ||
										Number(model.port) < 1 ||
										Number(model.port) > 65535,
								})
							),
					!h.props.live &&
						h.label
							.attr('for', 'inventory-file')
							.class('text-sm')
							.children('Inventory export file'),
					!h.props.live &&
						Input(h, {
							id: 'inventory-file',
							type: 'file',
							accept: '.json,application/json',
							disabled: model.loading,
							ariaLabel: 'Inventory export file',
							onFiles: (files) =>
								ImportMessage.PickedFile({ file: files[0] ?? null }),
						}).key(`inventory-file-${model.fileKey}`),
					model.fileName &&
						h.p
							.class('text-xs text-muted-foreground')
							.children(
								`Selected ${h.props.live ? 'source' : 'file'}: ${model.fileName}`
							),
					model.loading &&
						h.p
							.attr('role', 'status')
							.class('text-sm text-muted-foreground')
							.children('Reading inventory…'),
					// Waiting for the game is normal while it starts, not an error.
					model.error &&
						(h.props.live && model.transport === 'link'
							? h.p
									.attr('role', 'status')
									.class('text-sm text-muted-foreground')
									.children(model.error)
							: h.p
									.attr('role', 'alert')
									.class('text-sm text-ember')
									.children(model.error)),
					snapshot &&
						h.div.class('flex flex-col gap-2').children(
							h.p
								.class('text-xs text-muted-foreground')
								.children(
									`Exported ${DateTime.formatLocal(DateTime.makeUnsafe(snapshot.exportedAt), { dateStyle: 'short', timeStyle: 'short' })} · ${snapshot.language} · ${snapshot.base?.name ?? `${snapshot.radius} m radius`}`
								),
							h.props.live &&
								h.p
									.class('text-sm text-muted-foreground')
									.children(
										`${snapshot.containers.length} container${snapshot.containers.length === 1 ? '' : 's'} · ${matched} matched item type${matched === 1 ? '' : 's'}${preview?.unknown.length ? ` · ${preview.unknown.length} unmapped item types skipped` : ''}. ${snapshot.base ? 'Tracks all readable storage in this base.' : 'Tracks all readable storage within the player radius.'} Your backpack is included and can be turned off after connecting.`
									),
							h.props.live &&
								h.p
									.class('text-xs text-muted-foreground')
									.children(
										'Replaces saved item counts. Removed or unloaded containers leave the totals automatically and return when readable. Crafting targets stay unchanged. Manual edits and craft recording are locked until you disconnect.'
									),
							!h.props.live &&
								snapshot.base &&
								h.p
									.class('text-sm text-muted-foreground')
									.children(
										'All base storage is included. Your backpack is optional.'
									),
							!h.props.live &&
								h.fieldset.class('max-h-48 overflow-y-auto').children(
									h.legend
										.class('mb-1 text-sm font-medium')
										.children('Containers to include'),
									snapshot.containers.length === 0 &&
										h.p
											.class('text-sm text-muted-foreground')
											.children(
												'No containers in this export. Export again while in your world.'
											),
									snapshot.containers.map((container) =>
										h.label
											.key(container.id)
											.class(
												'flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-hover'
											)
											.children(
												h.input
													.attrs({
														type: 'checkbox',
														'aria-label': `Include ${container.name}`,
													})
													.checked(model.selected.includes(container.id))
													.disabled(
														!!snapshot.base && container.kind !== 'backpack'
													)
													.on(
														'change',
														ImportMessage.ToggledContainer({ id: container.id })
													),
												h.span.class('min-w-0 flex-1').children(container.name),
												h.span
													.class('text-xs text-muted-foreground')
													.children(
														container.workstation
															? `Workstation · ${workstationLabels[container.workstation.state]}`
															: container.kind === 'backpack'
																? 'Backpack'
																: 'Chest'
													)
											)
									)
								),
							h.props.live &&
								Button(
									h,
									'Item matches (optional)',
									ImportMessage.ChangedStage({ stage: 'matches' }),
									'ghost'
								)
						)
				),
			model.stage === 'matches' &&
				preview &&
				h.div.class('flex flex-col gap-3').children(
					h.h3
						.class('text-sm font-medium')
						.children(
							`${matched} matched item ${matched === 1 ? 'type' : 'types'}`
						),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							'For recipe groups such as Any Wood, adjust the item match. Each stack counts toward one planner item only.'
						),
					preview.unknown.length > 0 &&
						h.p
							.class('text-sm text-ember')
							.children(
								`${preview.unknown.length} unmapped item ${preview.unknown.length === 1 ? 'type' : 'types'} will be skipped. Match below, or leave out items you do not need.`
							),
					h.div
						.class('flex flex-wrap gap-2')
						.children(
							Button(
								h,
								model.adjustMatches
									? 'Hide matched items'
									: 'Adjust item matches',
								ImportMessage.ToggledMatches(),
								'ghost'
							),
							Object.keys(model.aliases).length > 0 &&
								Button(
									h,
									'Reset item matches',
									ImportMessage.ResetMatches(),
									'ghost'
								)
						),
					h.div
						.key(`matches-${page}-${model.adjustMatches}`)
						.class('max-h-64 overflow-y-auto')
						.children(
							sources
								.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
								.map((stack) =>
									h.div
										.key(stack.id)
										.class('flex flex-col gap-1 border-b border-border py-2')
										.children(
											h.p
												.class('text-sm')
												.children(
													`${stack.name} × ${formatQty(stack.qty)}${stack.item ? ` → ${nameOf(stack.item)}` : ''}`
												),
											ItemPicker(h, {
												key: `map-${stack.id}`,
												props: {
													gameId: h.props.gameId,
													scope: 'all',
													label: `Match ${stack.name}`,
												},
												onEmit: {
													Added: () => undefined,
													Picked: ({ item }) =>
														ImportMessage.MappedItem({ id: stack.id, item }),
												},
											})
										)
								)
						),
					pages > 1 &&
						h.div.class('flex items-center gap-2').children(
							FluidButton(h, {
								children: 'Previous matches',
								onPress: ImportMessage.ChangedPage({ page: page - 1 }),
								variant: 'ghost',
								size: 'compact',
								disabled: page === 0,
							}),
							h.span
								.class('text-xs tabular-nums text-muted-foreground')
								.children(`Page ${page + 1} of ${pages}`),
							FluidButton(h, {
								children: 'Next matches',
								onPress: ImportMessage.ChangedPage({ page: page + 1 }),
								variant: 'ghost',
								size: 'compact',
								disabled: page === pages - 1,
							})
						)
				),
			model.stage === 'review' &&
				preview &&
				h.div
					.class('flex flex-col gap-3')
					.children(
						h.h3
							.class('text-sm font-medium')
							.children('Review inventory replacement'),
						h.p
							.class('text-sm')
							.children(
								`${affected.length} changed plan item${affected.length === 1 ? '' : 's'} · ${added} added item${added === 1 ? '' : 's'} · ${removed} removed item${removed === 1 ? '' : 's'}`
							),
						h.div
							.class('max-h-64 overflow-y-auto')
							.children(
								h.h4
									.class('text-sm font-medium')
									.children('Affected plan items'),
								affected.length > 0
									? changeList(affected)
									: h.p
											.class('py-2 text-sm text-muted-foreground')
											.children('No plan item counts change.'),
								other.length > 0 &&
									h.h4
										.class('mt-3 text-sm font-medium')
										.children('Other inventory changes'),
								changeList(other)
							),
						preview.unknown.length > 0 &&
							h.p
								.class('text-sm text-ember')
								.children(
									`${preview.unknown.length} unmapped item types will be skipped.`
								),
						h.p
							.class('text-sm text-muted-foreground')
							.children(
								preview.flame
									? 'Replaces all current item counts, including items absent from this snapshot, and syncs world flame strength. Crafting targets and Altar progress stay unchanged. Recorded-craft undo history is cleared.'
									: 'Replaces all current item counts, including items absent from this snapshot. Crafting targets and Flame / Altar progress stay unchanged. Recorded-craft undo history is cleared.'
							)
					),
			h.div.class('flex flex-wrap gap-2').children(
				model.stage !== 'containers' &&
					Button(
						h,
						h.props.live
							? 'Back to connection'
							: model.stage === 'review'
								? 'Back to matches'
								: 'Back to containers',
						ImportMessage.ChangedStage({
							stage: model.stage === 'review' ? 'matches' : 'containers',
						}),
						'ghost'
					),
				FluidButton(h, {
					children: h.props.live
						? 'OK'
						: model.stage === 'containers'
							? 'Match items'
							: model.stage === 'matches'
								? 'Review replacement'
								: preview && preview.unknown.length > 0
									? `Replace inventory, skip ${preview.unknown.length} unmapped`
									: 'Replace inventory',
					onPress:
						h.props.live || model.stage === 'review'
							? ImportMessage.Applied()
							: ImportMessage.ChangedStage({
									stage: model.stage === 'containers' ? 'matches' : 'review',
								}),
					variant: 'primary',
					size: 'compact',
					disabled: h.props.live
						? !canReplace
						: model.stage === 'containers'
							? !preview || model.selected.length === 0 || model.loading
							: !canReplace,
				}),
				Button(
					h,
					h.props.live ? 'Cancel live sync' : 'Cancel import',
					ImportMessage.Cancelled(),
					'ghost'
				)
			)
		)
	},
})
