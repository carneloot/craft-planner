import {
	InventorySnapshot,
	inventoryPreview,
	replaceInventory,
} from '#domain/inventory'
import { GetGame } from '#queries/GetGame'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { DateTime, Effect, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Button as FluidButton } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { readInventoryInWorker } from '../workers/InventoryReader.ts'
import { ItemPicker } from './ItemPicker.ts'
import { indexFor, planFor } from './plans.ts'
import { Button, formatQty } from './ui.ts'

const Stage = Schema.Literals(['containers', 'matches', 'review'])
const PAGE_SIZE = 20

const ImportMessage = UiSchema.TaggedEnum({
	ChangedStage: { stage: Stage },
	ChangedPage: { page: Schema.Number },
	PickedFile: { file: Schema.NullOr(Schema.instanceOf(File)) },
	ReadFile: {
		request: Schema.Number,
		snapshot: Schema.NullOr(InventorySnapshot),
		error: Schema.String,
	},
	ToggledContainer: { id: Schema.String },
	ToggledMatches: {},
	MappedItem: { id: Schema.String, item: Schema.String },
	ResetMatches: {},
	Applied: {},
	Cancelled: {},
})

export const InventoryImportEvents = UiSchema.TaggedEnum({
	Replaced: {},
	Cancelled: {},
})

export class ReadInventory extends Command.Service<ReadInventory>()(
	'inventory/ReadInventory',
	{
		args: {
			file: Schema.instanceOf(File),
			gameId: Schema.String,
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

/** A staged local preview. Only the final Replace action writes saved counts. */
export const InventoryImport = Html.component({
	name: 'InventoryImport',
	props: Schema.Struct({ gameId: Schema.String }),
	model: Schema.Struct({
		stage: Stage,
		page: Schema.Number,
		adjustMatches: Schema.Boolean,
		snapshot: Schema.NullOr(InventorySnapshot),
		selected: Schema.Array(Schema.String),
		aliases: Schema.Record(Schema.String, Schema.String),
		fileName: Schema.String,
		error: Schema.String,
		loading: Schema.Boolean,
		request: Schema.Number,
		fileKey: Schema.Number,
	}),
	message: ImportMessage,
	events: InventoryImportEvents,
	reads: {
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
		room: { provider: Rooms, select: (_model, props) => props.gameId },
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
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
	}),
	update: ($, message) => {
		switch (message._tag) {
			case 'ChangedStage':
				return $.evolve({ stage: message.stage, page: 0 })
			case 'ChangedPage':
				return $.evolve({ page: Math.max(0, message.page) })
			case 'ToggledMatches':
				return $.evolve({ adjustMatches: !$.model.adjustMatches, page: 0 })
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
					($.reads.room.id !== null && $.reads.room.status !== 'connected') ||
					$.model.stage !== 'review' ||
					!$.model.snapshot ||
					!AsyncResult.isSuccess($.queries.game) ||
					$.model.selected.length === 0
				)
					return $.model
				const preview = inventoryPreview(
					$.model.snapshot,
					$.model.selected,
					$.model.aliases,
					$.queries.game.value
				)
				if (
					preview.unknown.length > 0 &&
					Object.keys(preview.inventory).length === 0
				)
					return $.model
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
								$.props.gameId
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
		const preview =
			snapshot && AsyncResult.isSuccess(game)
				? inventoryPreview(snapshot, model.selected, model.aliases, game.value)
				: null
		const matched = preview ? Object.keys(preview.inventory).length : 0
		const canReplace =
			(h.reads.room.id === null || h.reads.room.status === 'connected') &&
			!!preview &&
			model.selected.length > 0 &&
			!(preview.unknown.length > 0 && matched === 0)
		const sources = preview
			? model.adjustMatches
				? preview.sources
				: preview.unknown
			: []
		const pages = Math.max(1, Math.ceil(sources.length / PAGE_SIZE))
		const page = Math.min(model.page, pages - 1)
		const current = h.reads.saved.inventory
		const next = preview
			? replaceInventory(current, preview.inventory, h.props.gameId)
			: current
		const planItems = new Set(
			AsyncResult.isSuccess(game)
				? planFor(indexFor(game.value), h.reads.saved).nodes.map(
						(node) => node.item
					)
				: []
		)
		const changes = [
			...new Set([...Object.keys(current), ...Object.keys(next)]),
		]
			.sort((a, b) => a.localeCompare(b))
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
							h.span.children(change.item),
							h.span
								.class('shrink-0 tabular-nums')
								.children(
									`${formatQty(change.old)} → ${formatQty(change.next)}`
								)
						)
				)
			)
		return h.section.class('flex min-h-0 flex-col gap-3').children(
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
							h.reads.room.id !== null
								? 'Export your backpack and nearby chests with the host-only mod. Files stay in this browser; replacing inventory shares the counts with everyone in this room.'
								: 'Export your backpack and nearby chests with the host-only mod. Files stay in this browser.'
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
							'Experimental mod. Back up your saves before installing. Only loaded chests within the export radius are included.'
						),
					h.label
						.attr('for', 'inventory-file')
						.class('text-sm')
						.children('Inventory export file'),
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
							.children(`Selected file: ${model.fileName}`),
					model.loading &&
						h.p
							.attr('role', 'status')
							.class('text-sm text-muted-foreground')
							.children('Reading inventory…'),
					model.error &&
						h.p
							.attr('role', 'alert')
							.class('text-sm text-ember')
							.children(model.error),
					snapshot &&
						h.div.class('flex flex-col gap-2').children(
							h.p
								.class('text-xs text-muted-foreground')
								.children(
									`Exported ${DateTime.formatLocal(DateTime.makeUnsafe(snapshot.exportedAt), { dateStyle: 'short', timeStyle: 'short' })} · ${snapshot.language} · ${snapshot.radius} m radius`
								),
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
												.on(
													'change',
													ImportMessage.ToggledContainer({ id: container.id })
												),
											h.span.class('min-w-0 flex-1').children(container.name),
											h.span
												.class('text-xs text-muted-foreground')
												.children(
													container.kind === 'backpack' ? 'Backpack' : 'Chest'
												)
										)
								)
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
													`${stack.name} × ${formatQty(stack.qty)}${stack.item ? ` → ${stack.item}` : ''}`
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
								'Replaces all current item counts, including items absent from this snapshot. Crafting targets and Flame / Altar progress stay unchanged. Recorded-craft undo history is cleared.'
							)
					),
			h.div.class('flex flex-wrap gap-2').children(
				model.stage !== 'containers' &&
					Button(
						h,
						model.stage === 'review' ? 'Back to matches' : 'Back to containers',
						ImportMessage.ChangedStage({
							stage: model.stage === 'review' ? 'matches' : 'containers',
						}),
						'ghost'
					),
				FluidButton(h, {
					children:
						model.stage === 'containers'
							? 'Match items'
							: model.stage === 'matches'
								? 'Review replacement'
								: preview && preview.unknown.length > 0
									? `Replace inventory, skip ${preview.unknown.length} unmapped`
									: 'Replace inventory',
					onPress:
						model.stage === 'review'
							? ImportMessage.Applied()
							: ImportMessage.ChangedStage({
									stage: model.stage === 'containers' ? 'matches' : 'review',
								}),
					variant: 'primary',
					size: 'compact',
					disabled:
						model.stage === 'containers'
							? !preview || model.selected.length === 0 || model.loading
							: !canReplace,
				}),
				Button(h, 'Cancel import', ImportMessage.Cancelled(), 'ghost')
			)
		)
	},
})
