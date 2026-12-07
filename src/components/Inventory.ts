import { replaceInventory } from '#domain/inventory'
import { GetGame } from '#queries/GetGame'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, UiSchema } from 'effect/ui'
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
	CancelledImport: {},
	Replaced: {},
})

/** Full stock-taking is separate from the plan's short gather list. */
export const Inventory = Html.component({
	name: 'Inventory',
	props: Schema.Struct({ gameId: Schema.String, open: Schema.Boolean }),
	model: Schema.Struct({
		search: Schema.String,
		onlyPlan: Schema.Boolean,
		page: Schema.Number,
		importing: Schema.Boolean,
		confirmingClear: Schema.Boolean,
		notice: Schema.String,
	}),
	message: InventoryMessage,
	events: UiSchema.TaggedEnum({ Opened: {}, Closed: {}, Replaced: {} }),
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
		confirmingClear: false,
		notice: '',
	}),
	update: ($, message) => {
		if (
			$.reads.room.id !== null &&
			$.reads.room.status !== 'connected' &&
			[
				'PickedItem',
				'UpdatedOwned',
				'StartedImport',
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
				return $.evolve({ search: message.item, onlyPlan: false, page: 0 }).run(
					SavedPlans.set($.props.gameId, {
						...$.reads.saved,
						inventory: {
							...$.reads.saved.inventory,
							[message.item]: $.reads.saved.inventory[message.item] ?? 0,
						},
					})
				)
			case 'UpdatedOwned':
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
				return $.evolve({ importing: true, confirmingClear: false, notice: '' })
			case 'RequestedClear':
				return $.evolve({ confirmingClear: true, notice: '' })
			case 'CancelledClear':
				return $.evolve({ confirmingClear: false }).run(
					HtmlCommand.focus(InventoryTitle, () => Component.noop)
				)
			case 'ConfirmedClear':
				if (!$.model.confirmingClear) return $.model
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
								$.props.gameId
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
		const readOnly =
			h.reads.room.id !== null && h.reads.room.status !== 'connected'
		const retained = replaceInventory(saved.inventory, {}, h.props.gameId)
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
		const count = Object.values(saved.inventory).filter((qty) => qty > 0).length
		const items = [...new Set([...Object.keys(saved.inventory), ...planItems])]
			.filter(
				(item) =>
					(!model.onlyPlan || planItems.has(item)) &&
					item.toLowerCase().includes(model.search.trim().toLowerCase())
			)
			.sort(
				(a, b) =>
					Number(planItems.has(b)) - Number(planItems.has(a)) ||
					a.localeCompare(b)
			)
		const page = Math.min(
			model.page,
			Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1)
		)
		return Dialog(h, {
			props: { open: h.props.open, modal: true, disablePointerDismissal: true },
			onEmit: {
				RequestedOpen: () => InventoryMessage.Opened(),
				RequestedClose: () => InventoryMessage.Closed(),
				Settled: () => undefined,
			},
			view: (dialog) =>
				h.div.children(
					dialog
						.trigger(h.button)
						.attrs({ type: 'button' })
						.class(
							'min-h-11 cursor-pointer rounded-md px-2 text-sm text-ember hover:bg-hover focus-visible:outline-2 focus-visible:outline-ember'
						)
						.children(`Inventory (${formatQty(count)})`),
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
															readOnly
																? 'Room disconnected. Reconnect before editing shared inventory.'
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
										model.importing
											? h.div
													.class(
														'min-h-0 flex-1 overflow-y-auto overscroll-contain p-5'
													)
													.children(
														InventoryImport(h, {
															key: 'inventory-import',
															props: { gameId: h.props.gameId },
															onEmit: {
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
																			disabled: !canClear,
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
																				disabled: readOnly,
																				onPress:
																					InventoryMessage.StartedImport(),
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
																				'Clear all saved item quantities for this game? Your crafting targets and progression will stay. This cannot be undone.'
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
																								.children(item),
																							planItems.has(item) &&
																								h.span
																									.class(
																										'text-xs text-muted-foreground'
																									)
																									.children('In this plan')
																						),
																					QtyInput(h, {
																						label: `${item} inventory`,
																						value: saved.inventory[item] ?? 0,
																						readOnly,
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
