import { GameId } from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import {
	localPlans,
	PlanTabId,
	PlanTabs,
	SavedPlan,
	SavedPlans,
} from '#state/SavedPlans'
import { Effect, Equal, Schema, Stream } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Mount, UiAtom, UiSchema } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'
import { AlertDialog, Sortable, SortableList, Tabs } from 'effect/ui/kit'
import { Pencil, Plus, X } from 'lucide'

import { Button as FluidButton } from '../fluid/components/button'
import { Icon } from '../fluid/components/icons'
import { LiveStock } from './Inventory.ts'
import { Planner } from './Planner.ts'
import { planArgs } from './plans.ts'

const Message = UiSchema.TaggedEnum({
	ChangedPlans: {},
	/** Tabs whose plan the last inventory change altered. */
	ComparedPlans: { changed: Schema.Array(PlanTabId) },
	Selected: { id: PlanTabId },
	Reordered: { from: Schema.Number, to: Schema.Number },
	RequestedAdd: {},
	Added: { id: PlanTabId },
	RequestedRename: { id: PlanTabId },
	ChangedName: { value: Schema.String },
	/** `refocus` returns focus to the rename button after Enter or Escape. */
	Renamed: { refocus: Schema.Boolean },
	CancelledRename: {},
	RequestedDelete: { id: PlanTabId },
	Deleted: {},
	Cancelled: {},
})
type Message = typeof Message.Type

const PlanName = Html.ref('PlanName', 'input')
const RenamePlan = Html.ref('RenamePlan', 'button')

const NewPlanId = Command.make('NewPlanId', {}, () =>
	Effect.sync(() => Message.Added({ id: PlanTabId.make(crypto.randomUUID()) }))
)

/** Plans each tab under the old and new inventory and reports the tabs whose plan differs. */
export class ComparePlans extends Command.Service<ComparePlans>()(
	'plans/ComparePlans',
	{
		args: {
			gameId: GameId,
			tabs: Schema.Array(Schema.Struct({ id: PlanTabId, plan: SavedPlan })),
			previous: SavedPlan.fields.inventory,
			inventory: SavedPlan.fields.inventory,
		},
		success: Message.cases.ComparedPlans,
		mode: 'queue',
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const context = yield* Effect.context<GetPlan>()
			const planned = (gameId: GameId, plan: SavedPlan) =>
				Effect.result(GetPlan.get(planArgs(gameId, plan)))
			return ({ gameId, tabs, previous, inventory }) =>
				Effect.filter(tabs, ({ plan }) =>
					Effect.zipWith(
						planned(gameId, { ...plan, inventory: previous }),
						planned(gameId, { ...plan, inventory }),
						(before, after) => !Equal.equals(before, after)
					)
				).pipe(
					Effect.map((tabs) =>
						Message.ComparedPlans({ changed: tabs.map((tab) => tab.id) })
					),
					Effect.provideContext(context)
				)
		})
	)
}

/** Reveal the selected tab on restore, creation, and keyboard navigation. */
const RevealActivePlan = Mount.make(
	'RevealActivePlan',
	{ args: { id: Schema.String } },
	(node: HTMLElement, _args, changes) =>
		Stream.runForEach(changes, () =>
			Effect.sync(() =>
				node
					.querySelector('[aria-selected="true"]')
					?.parentElement?.scrollIntoView({
						block: 'nearest',
						inline: 'nearest',
					})
			)
		).pipe(Effect.as(Component.noop))
)

/** The rename and close buttons on a tab. */
const tabAction =
	'grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground transition-[opacity,background-color,color] duration-150 hover:bg-active hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ember motion-reduce:transition-none'

/** Asks before closing a plan, which cannot be undone. */
function CloseDialog(h: Html.H<Message>, name: string | undefined) {
	return AlertDialog(h, {
		props: { open: name !== undefined },
		onEmit: {
			RequestedOpen: () => undefined,
			RequestedClose: () => Message.Cancelled(),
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
										.children(`Close “${name}”?`),
									dialog
										.description(h.p.class('text-sm text-muted-foreground'))
										.children(
											'This plan cannot be recovered. Your inventory stays saved.'
										),
									h.div.class('flex flex-wrap justify-end gap-2').children(
										FluidButton(h, {
											children: 'Cancel',
											variant: 'ghost',
											className: 'min-h-11',
											onPress: Message.Cancelled(),
										}),
										FluidButton(h, {
											children: 'Close plan',
											variant: 'destructive',
											className: 'min-h-11',
											onPress: Message.Deleted(),
										})
									)
								)
						)
				)
			),
	})
}

/** One planner stays mounted so switching plans does not disconnect live stock. */
export const PlanWorkspace = Html.component({
	name: 'PlanWorkspace',
	props: Schema.Struct({
		gameId: GameId,
		gameName: Schema.String,
		live: LiveStock,
		roomId: Schema.NullOr(RoomId),
	}),
	model: Schema.Struct({
		editing: Schema.Boolean,
		name: Schema.String,
		closing: Schema.NullOr(PlanTabId),
		inventory: Schema.NullOr(SavedPlan.fields.inventory),
		/** Session-only notifications, acknowledged when a plan is viewed. */
		changed: Schema.Array(PlanTabId),
	}),
	restore: false,
	message: Message,
	reads: {
		plans: { provider: PlanTabs, select: (_model, props) => props.gameId },
		local: {
			provider: UiAtom.family(localPlans, {
				name: 'LocalPlans',
				schema: SavedPlan,
			}),
			select: (_model, props) => props.gameId,
		},
		saved: {
			provider: SavedPlans,
			select: (_model, props) => props.gameId,
			onChange: () => Message.ChangedPlans(),
		},
	},
	queries: {
		game: {
			query: GetGame,
			args: ({ props }) => ({ id: props.gameId }),
			onChange: () => Message.ChangedPlans(),
		},
	},
}).make({
	init: () => ({
		editing: false,
		name: '',
		closing: null,
		inventory: null,
		changed: [],
	}),
	update: ($, message) => {
		const plans = $.reads.plans
		const closed = $.evolve({ editing: false, closing: null })
		switch (message._tag) {
			case 'ChangedPlans': {
				if (!AsyncResult.isSuccess($.queries.game)) return $.model
				const inventory = $.reads.saved.inventory
				const previous = $.model.inventory
				const inventoryChanged =
					previous !== null && !Equal.equals(previous, inventory)
				const next = $.evolve({
					inventory,
					changed: $.model.changed.filter(
						(id) =>
							id !== plans.activeId && plans.tabs.some((tab) => tab.id === id)
					),
				})
				const compared = plans.tabs.filter(
					(tab) =>
						tab.id !== plans.activeId && !$.model.changed.includes(tab.id)
				)
				return inventoryChanged && compared.length > 0
					? next.run(
							ComparePlans.make({
								gameId: $.props.gameId,
								tabs: compared.map((tab) => ({
									id: tab.id,
									plan: {
										...(tab.plan ?? $.reads.local),
										recipeChoice: $.reads.local.recipeChoice,
									},
								})),
								previous,
								inventory,
							})
						)
					: next
			}
			case 'ComparedPlans':
				return $.evolve({
					changed: [
						...$.model.changed,
						...message.changed.filter(
							(id) =>
								id !== plans.activeId &&
								!$.model.changed.includes(id) &&
								plans.tabs.some((tab) => tab.id === id)
						),
					],
				})
			case 'Selected':
				return closed.run(
					PlanTabs.set($.props.gameId, { ...plans, activeId: message.id })
				)
			case 'Reordered': {
				const { from, to } = message
				if (to < 0 || to >= plans.tabs.length || from === to) return $.model
				const tabs = [...plans.tabs]
				tabs.splice(to, 0, ...tabs.splice(from, 1))
				return $.run(PlanTabs.set($.props.gameId, { ...plans, tabs }))
			}
			case 'RequestedAdd':
				return closed.run(NewPlanId.make())
			case 'Added': {
				let n = 1
				while (plans.tabs.some((tab) => tab.name === `Plan ${n}`)) n++
				return closed.run(
					PlanTabs.set($.props.gameId, {
						activeId: message.id,
						tabs: [
							...plans.tabs,
							{
								id: message.id,
								name: `Plan ${n}`,
								plan: {
									targets: [],
									recipeChoice: {},
									gather: [],
									inventory: {},
								},
							},
						],
					})
				)
			}
			case 'RequestedRename':
				return $.evolve({
					editing: true,
					closing: null,
					name: plans.tabs.find((tab) => tab.id === message.id)?.name ?? '',
				}).run(
					PlanTabs.set($.props.gameId, { ...plans, activeId: message.id }),
					HtmlCommand.focus(PlanName, () => Component.noop),
					HtmlCommand.select(PlanName, () => Component.noop)
				)
			case 'ChangedName':
				return $.evolve({ name: message.value })
			case 'Renamed': {
				// The input also blurs as Enter or Escape removes it.
				if (!$.model.editing) return $.model
				const name = $.model.name.trim()
				const refocus = message.refocus
					? [
							HtmlCommand.focus(
								RenamePlan.at(plans.activeId),
								() => Component.noop
							),
						]
					: []
				// An empty name keeps the old one.
				return closed.run(
					...(name
						? [
								PlanTabs.set($.props.gameId, {
									...plans,
									tabs: plans.tabs.map((tab) =>
										tab.id === plans.activeId ? { ...tab, name } : tab
									),
								}),
							]
						: []),
					...refocus
				)
			}
			case 'CancelledRename':
				return closed.run(
					HtmlCommand.focus(RenamePlan.at(plans.activeId), () => Component.noop)
				)
			case 'RequestedDelete':
				return plans.tabs.length > 1
					? $.evolve({ editing: false, closing: message.id })
					: $.model
			case 'Deleted': {
				if (!$.model.closing || plans.tabs.length < 2) return $.model
				const index = plans.tabs.findIndex((tab) => tab.id === $.model.closing)
				const tabs = plans.tabs.filter((tab) => tab.id !== $.model.closing)
				const next = tabs[Math.max(0, index - 1)]
				return next
					? closed.run(
							PlanTabs.set($.props.gameId, {
								activeId:
									plans.activeId === $.model.closing ? next.id : plans.activeId,
								tabs,
							})
						)
					: $.model
			}
			case 'Cancelled':
				return closed
		}
	},
	view: (h, model) => {
		const plans = h.reads.plans
		const closing = plans.tabs.find((tab) => tab.id === model.closing)
		const renaming = (id: PlanTabId) => model.editing && id === plans.activeId
		return SortableList(h, {
			props: {
				items: plans.tabs.map((tab) => tab.id),
				orientation: 'horizontal',
				disabled: model.editing || closing !== undefined,
			},
			onEmit: { Reordered: ({ from, to }) => Message.Reordered({ from, to }) },
			view: (sortable) =>
				Tabs(h, {
					props: {
						value: plans.activeId,
						tabs: plans.tabs.map((tab) => ({ value: tab.id })),
					},
					onEmit: {
						Selected: ({ value }) =>
							Message.Selected({ id: PlanTabId.make(value) }),
					},
					view: (tabs) =>
						tabs
							.root(h.div.class('flex min-h-0 flex-1 flex-col'))
							.onMount(RevealActivePlan({ id: plans.activeId }))
							.children(
								sortable
									.list(
										h.div.class(
											'flex shrink-0 items-end gap-1 border-b border-border bg-surface-3 px-2 pt-2'
										)
									)
									.children(
										h.p
											.class('mb-3 shrink-0 px-2 text-sm font-semibold')
											.children(h.props.gameName),
										tabs
											.list(
												h.div
													.class('-mb-px flex min-w-0 gap-1 overflow-x-auto')
													.attr('aria-label', 'Crafting plans')
											)
											.children(
												...plans.tabs.map((tab, index) =>
													sortable
														.item({ element: h.div, id: tab.id })
														.attr('role', 'presentation')
														.style({
															translate:
																sortable.dragging &&
																sortable.moving?.id === tab.id
																	? 'var(--sortable-drag-x, 0px) 0px'
																	: undefined,
														})
														.class(
															'group relative flex w-48 min-w-32 shrink items-center rounded-t-lg border border-b-0',
															'data-dragging:z-10 data-dragging:border-ember data-dragging:bg-background',
															tab.id === plans.activeId
																? 'border-border bg-background'
																: 'border-transparent hover:bg-hover'
														)
														.children(
															h.span
																.attr('aria-hidden', 'true')
																.class(
																	'pointer-events-none absolute inset-y-1 z-20 hidden w-0.5 bg-ember group-data-[drop-position=before]:left-0 group-data-[drop-position=before]:block group-data-[drop-position=after]:right-0 group-data-[drop-position=after]:block'
																),
															tabs
																.tab({
																	value: tab.id,
																	element: h.button
																		.attrs({
																			type: 'button',
																			title: `${tab.name}${model.changed.includes(tab.id) ? ' · Plan changed after inventory update' : ''} · Drag or Ctrl+Shift+Left/Right to reorder · Double-click or F2 to rename`,
																			'aria-description':
																				model.changed.includes(tab.id)
																					? 'Plan changed after inventory update'
																					: undefined,
																			'aria-keyshortcuts':
																				'F2 Control+Shift+ArrowLeft Control+Shift+ArrowRight',
																			[Sortable.handle]: '',
																		})
																		.style({
																			touchAction: 'pan-y',
																			userSelect: 'none',
																		})
																		.class(
																			'flex min-h-11 w-full cursor-grab items-center gap-2 rounded-t-lg pr-17 pl-4 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ember active:cursor-grabbing aria-selected:text-foreground',
																			renaming(tab.id) && 'invisible'
																		),
																})
																.on(
																	'dblclick',
																	Message.RequestedRename({ id: tab.id })
																)
																.on(
																	'keyup',
																	({ key, composing, ctrl, shift }) => {
																		if (composing) return
																		if (key === 'F2')
																			return Message.RequestedRename({
																				id: tab.id,
																			})
																		if (
																			ctrl &&
																			shift &&
																			(key === 'ArrowLeft' ||
																				key === 'ArrowRight')
																		)
																			return Message.Reordered({
																				from: index,
																				to:
																					index +
																					(key === 'ArrowLeft' ? -1 : 1),
																			})
																	}
																)
																.children(
																	h.span.class('truncate').children(tab.name),
																	model.changed.includes(tab.id) &&
																		h.span
																			.attr('aria-hidden', 'true')
																			.class(
																				'size-2 shrink-0 rounded-full bg-ember'
																			)
																),
															renaming(tab.id)
																? h.form
																		.class(
																			'absolute inset-0 flex items-center px-1.5'
																		)
																		.on(
																			'submit',
																			Message.Renamed({ refocus: true }),
																			{
																				preventDefault: true,
																			}
																		)
																		.children(
																			h.input
																				.ref(PlanName)
																				.attrs({
																					type: 'text',
																					value: model.name,
																					maxlength: '60',
																					autocomplete: 'off',
																					spellcheck: 'false',
																					'aria-label': 'Plan name',
																					title:
																						'Enter to save · Escape to cancel',
																				})
																				.class(
																					'h-8 w-full min-w-0 rounded-md border border-ember bg-surface-3 px-2.5 text-sm text-foreground ring-2 ring-ember/15 outline-none selection:bg-ember/30'
																				)
																				.on('input', ({ value }) =>
																					Message.ChangedName({ value })
																				)
																				.on('keydown', ({ key }) =>
																					key === 'Escape'
																						? Message.CancelledRename()
																						: undefined
																				)
																				.on(
																					'blur',
																					Message.Renamed({ refocus: false })
																				)
																		)
																: h.div
																		.class(
																			'absolute inset-y-0 right-1 flex items-center'
																		)
																		.children(
																			h.button
																				.ref(RenamePlan.at(tab.id))
																				.attrs({
																					type: 'button',
																					'aria-label': `Rename ${tab.name}`,
																					title: `Rename ${tab.name}`,
																				})
																				.class(
																					tabAction,
																					tab.id === plans.activeId
																						? 'opacity-100'
																						: 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
																				)
																				.on(
																					'click',
																					Message.RequestedRename({
																						id: tab.id,
																					})
																				)
																				.children(
																					Icon(Pencil, {
																						className: 'size-3.5',
																					})
																				),
																			h.button
																				.attrs({
																					type: 'button',
																					'aria-label': `Close ${tab.name}`,
																					title: `Close ${tab.name}`,
																				})
																				.disabled(plans.tabs.length < 2)
																				.class(
																					tabAction,
																					'disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent'
																				)
																				.on(
																					'click',
																					Message.RequestedDelete({
																						id: tab.id,
																					})
																				)
																				.children(
																					Icon(X, { className: 'size-3.5' })
																				)
																		)
														)
												)
											),
										h.button
											.attrs({
												type: 'button',
												'aria-label': 'New plan',
												title: 'New plan',
											})
											.class(
												'mb-px grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ember'
											)
											.on('click', Message.RequestedAdd())
											.children(Icon(Plus, { className: 'size-4' }))
									),
								sortable
									.status(h.div.class('sr-only'))
									.children(
										sortable.announcement
											? `${plans.tabs.find((tab) => tab.id === sortable.announcement?.id)?.name}, position ${sortable.announcement.position} of ${sortable.announcement.count}. ${sortable.announcement._tag === 'Cancelled' ? 'Move cancelled.' : sortable.announcement._tag === 'Dropped' ? 'Move complete.' : 'Drag to reorder. Escape cancels.'}`
											: ''
									),
								tabs
									.panel({
										element: h.div.class(
											'flex min-h-0 flex-1 flex-col outline-none'
										),
										value: plans.activeId,
									})
									?.key('active-plan')
									.children(
										Planner(h, {
											key: h.props.gameId,
											props: {
												gameId: h.props.gameId,
												planId: plans.activeId,
												live: h.props.live,
												roomId: h.props.roomId,
											},
										})
									),
								CloseDialog(h, closing?.name)
							),
				}),
		})
	},
})
