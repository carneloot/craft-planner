import { applyChange } from '#domain/craft'
import {
	emptyInventorySync,
	type InventorySync,
	workstationInProgress,
} from '#domain/inventory'
import type { CraftNode } from '#domain/plan'
import type { Catalog } from '#domain/planning/catalog'
import { IngredientChoice } from '#domain/planning/policy'
import {
	craftSteps,
	gatherDemand,
	materials as planMaterials,
	recipeShares,
} from '#domain/planning/views'
import {
	type GameData,
	GameId,
	ItemId,
	itemName,
	RecipeId,
} from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { stepDuration } from '#domain/time'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { isEmptyPlan } from '#state/planLink'
import { Rooms, type RoomState } from '#state/Rooms'
import { PlanTabId, type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Duration, Effect, Option, Record as Rec, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Input as KitInput } from 'effect/ui/kit'
import {
	Check,
	ChevronRight,
	Ellipsis,
	LocateFixed,
	Minus,
	Package,
	Plus,
	Timer,
	X,
} from 'lucide'

import { Button as FluidButton } from '../fluid/components/button'
import { Icon } from '../fluid/components/icons'
import { Select } from '../fluid/components/select'
import { Tabs } from '../fluid/components/tabs'
import { AppRoute } from '../routes.ts'
import {
	CollectionNotice,
	collectionNotices,
	CollectionWarning,
} from './CollectionNotice.ts'
import {
	ActivityBar,
	CraftingActivity,
	craftingActivities,
} from './CraftingActivity.ts'
import { LiveStock, pauseReasonFor } from './Inventory.ts'
import { ItemPicker } from './ItemPicker.ts'
import { recipeLabel } from './NodePanel.ts'
import { Focus, PlanGraph } from './PlanGraph.ts'
import { catalogFor, kindsFor, planArgs } from './plans.ts'
import { RecordCraft } from './RecordCraft.ts'
import {
	Button,
	DoneMark,
	formatCraftTime,
	formatQty,
	isDone,
	type ItemKind,
	ItemName,
	kindClass,
	KindLegend,
	StackList,
	parseQty,
	Progress,
	QtyInput,
	SectionTitle,
} from './ui.ts'
import { UsesView } from './UsesView.ts'

const Tab = Schema.Literals(['graph', 'steps', 'uses'])

/** Whether the last Copy link worked, shown on the button for a moment. */
const CopyState = Schema.Literals(['idle', 'copied', 'failed'])

/** Puts a page path, made absolute, on the clipboard; false if refused. */
const CopyLink = Command.make(
	'CopyLink',
	{ args: { href: Schema.String } },
	({ href }) =>
		Effect.tryPromise(() =>
			navigator.clipboard.writeText(new URL(href, location.origin).href)
		).pipe(
			Effect.as(true),
			Effect.orElseSucceed(() => false)
		)
)

/** Scrolls the first highlighted step into view once it is drawn. */
const ScrollToFocus = Command.make('ScrollToFocus', {}, () =>
	Effect.promise(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => {
					document
						.querySelector('ol [aria-current="true"]')
						?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
					resolve()
				})
			)
	)
)

/** Waits before the Copy link button goes back to its label. */
const SettleCopy = Command.make('SettleCopy', {}, () =>
	Effect.sleep(Duration.seconds(2))
)

const PlannerMessage = UiSchema.TaggedEnum({
	AddedCraftItems: { items: Schema.Array(ItemId) },
	UpdatedTargetQty: { item: ItemId, value: Schema.String },
	ClickedRemoveTarget: { item: ItemId },
	ClickedClearTargets: {},
	ClickedShowFinished: { show: Schema.Boolean },
	ClickedHideDone: { hide: Schema.Boolean },
	UpdatedOwned: { item: ItemId, value: Schema.String },
	ClickedGatherInstead: { item: ItemId },
	ClickedCraft: {
		item: ItemId,
		recipeId: RecipeId,
	},
	PickedRecipe: { item: ItemId, recipeId: RecipeId },
	ChangedRecipeShare: {
		item: ItemId,
		recipeId: RecipeId,
		/** null removes the recipe; 0 keeps it unused. */
		crafts: Schema.NullOr(Schema.Number),
	},
	PickedIngredient: { group: ItemId, item: IngredientChoice },
	ChangedIngredientShare: {
		group: ItemId,
		item: ItemId,
		/** null stops gathering the member for the group. */
		qty: Schema.NullOr(Schema.Number),
	},
	ClickedTab: { tab: Tab },
	PickedUsesItem: { item: ItemId },
	ClickedCopyLink: {},
	CopiedLink: { ok: Schema.Boolean },
	SettledCopy: {},
	ClickedUsesItem: { item: ItemId },
	ClickedPlanFromUses: { item: ItemId },
	RequestedUsesInGraph: { item: ItemId },
	ChangedGraphCollapsed: { items: Schema.Array(Schema.String) },
	ClickedRecord: { item: ItemId },
	ClickedMore: { item: ItemId },
	ClosedStep: {},
	ReplacedInventory: {},
	RecordedCraft: {
		item: ItemId,
		qty: Schema.Number,
		change: Schema.Record(ItemId, Schema.Number),
	},
	ChangedPlanTab: {},
	ClickedUndo: {},
	ClickedShow: { item: ItemId },
	ChangedRoomInventory: {},
})

/** A recorded craft, kept so Undo can reverse exactly what it changed. */
const RecordedCraft = Schema.Struct({
	item: ItemId,
	qty: Schema.Number,
	change: Schema.Record(ItemId, Schema.Number),
})

/** The Steps row showing its Record form or its other settings. */
const OpenStep = Schema.Struct({
	item: ItemId,
	panel: Schema.Literals(['record', 'more']),
})

type SavedPlanMessage = Exclude<
	PlannerMessage,
	{
		_tag:
			| 'ClickedTab'
			| 'PickedUsesItem'
			| 'ClickedUsesItem'
			| 'RequestedUsesInGraph'
			| 'ClickedPlanFromUses'
			| 'ClickedCopyLink'
			| 'CopiedLink'
			| 'SettledCopy'
			| 'ClickedRecord'
			| 'ClickedMore'
			| 'ClosedStep'
			| 'ReplacedInventory'
			| 'RecordedCraft'
			| 'ChangedPlanTab'
			| 'ClickedUndo'
			| 'ClickedShow'
			| 'ClickedShowFinished'
			| 'ClickedHideDone'
			| 'ChangedRoomInventory'
			| 'ChangedGraphCollapsed'
	}
>

const addTarget = (saved: SavedPlan, item: ItemId, qty: number): SavedPlan => ({
	...saved,
	targets: saved.targets.some((target) => target.item === item)
		? saved.targets.map((target) =>
				target.item === item ? { item, qty: target.qty + qty } : target
			)
		: [...saved.targets, { item, qty }],
})

/** Applies a change to the saved plan and returns the new value. */
function change(saved: SavedPlan, message: SavedPlanMessage): SavedPlan {
	switch (message._tag) {
		case 'AddedCraftItems':
			return message.items.reduce(
				(plan, item) => addTarget(plan, item, 1),
				saved
			)
		case 'UpdatedTargetQty':
			return {
				...saved,
				targets: saved.targets.map((target) =>
					target.item === message.item
						? { item: message.item, qty: parseQty(message.value) }
						: target
				),
			}
		case 'ClickedClearTargets':
			return {
				...saved,
				targets: [],
			}
		case 'ClickedRemoveTarget': {
			const targets = saved.targets.filter(
				(target) => target.item !== message.item
			)
			return { ...saved, targets }
		}
		case 'UpdatedOwned':
			return {
				...saved,
				inventory: {
					...saved.inventory,
					[message.item]: parseQty(message.value),
				},
			}
		case 'ClickedGatherInstead':
			return { ...saved, gather: [...saved.gather, message.item] }
		case 'ClickedCraft':
			return {
				...saved,
				gather: saved.gather.filter((entry) => entry !== message.item),
				recipeChoice: {
					...saved.recipeChoice,
					[message.item]: message.recipeId,
				},
			}
		case 'PickedRecipe':
			return withShare(
				{
					...saved,
					// Picking a recipe crafts the item, even one gathered before.
					gather: saved.gather.filter((entry) => entry !== message.item),
					recipeChoice: {
						...saved.recipeChoice,
						[message.item]: message.recipeId,
					},
				},
				message.item,
				message.recipeId,
				null
			)
		case 'ChangedRecipeShare':
			return withShare(saved, message.item, message.recipeId, message.crafts)
		case 'ChangedIngredientShare':
			return withIngredientShare(
				saved,
				message.group,
				message.item,
				message.qty
			)
		case 'PickedIngredient':
			return withIngredientShare(
				{
					...saved,
					ingredientChoice: {
						...saved.ingredientChoice,
						[message.group]: message.item,
					},
					gather: saved.gather.filter(
						(item) => item !== message.group && item !== message.item
					),
				},
				message.group,
				// The picked member gathers the rest, so it leaves the shares.
				message.item || message.group,
				null
			)
	}
}

/** Sets the units a member gathers for a group, keeping its place; null removes it. */
function withIngredientShare(
	saved: SavedPlan,
	group: ItemId,
	item: ItemId,
	qty: number | null
): SavedPlan {
	const current = saved.ingredientSplit?.[group] ?? []
	const shares =
		qty !== null
			? current.some((share) => share.item === item)
				? current.map((share) => (share.item === item ? { item, qty } : share))
				: [...current, { item, qty }]
			: current.filter((share) => share.item !== item)
	if (qty === null && shares.length === current.length) return saved
	const { [group]: _, ...others } = saved.ingredientSplit ?? {}
	return {
		...saved,
		ingredientSplit:
			shares.length > 0 ? { ...others, [group]: shares } : others,
	}
}
type PlannerMessage = typeof PlannerMessage.Type

/** Sets an extra recipe's crafts for an item, keeping its place; null removes it. */
function withShare(
	saved: SavedPlan,
	item: ItemId,
	recipe: RecipeId,
	crafts: number | null
): SavedPlan {
	const current = saved.recipeSplit?.[item] ?? []
	const shares =
		crafts !== null
			? current.some((share) => share.recipe === recipe)
				? current.map((share) =>
						share.recipe === recipe ? { recipe, crafts } : share
					)
				: [...current, { recipe, crafts }]
			: current.filter((share) => share.recipe !== recipe)
	if (crafts === null && shares.length === current.length) return saved
	const { [item]: _, ...others } = saved.recipeSplit ?? {}
	return {
		...saved,
		recipeSplit: shares.length > 0 ? { ...others, [item]: shares } : others,
	}
}

/** The sidebar's way to the inventory page, one quiet row with live sync's state. */
function InventoryLink<M>(
	h: Html.H<M>,
	options: {
		readonly gameId: GameId
		readonly roomId: RoomId | null
		readonly count: number
		/** Present while this browser or the room host syncs live. */
		readonly sync: InventorySync | null
		readonly paused: boolean
		readonly disconnected: boolean
	}
) {
	const { sync, paused } = options
	const running =
		sync?.stations.filter((station) => station.state === 'running').length ?? 0
	const reason = sync && paused && pauseReasonFor(sync, options.disconnected)
	const status = !sync
		? null
		: paused
			? { label: 'Paused', full: 'Live sync paused', tone: 'text-ember' }
			: sync.updatedAt
				? { label: 'Live', full: 'Live sync connected', tone: 'text-moss' }
				: {
						label: 'Waiting',
						full: 'Live sync waiting',
						tone: 'text-base-item',
					}
	const items = `${formatQty(options.count)} item${options.count === 1 ? '' : 's'}`
	return h.div.class('flex flex-col').children(
		h.a
			.attr(
				'aria-label',
				`Inventory, ${items}${status ? `, ${status.full}` : ''}`
			)
			.attr(
				'href',
				AppRoute.Inventory.href({
					params: { gameId: options.gameId },
					search: options.roomId ? { room: options.roomId } : {},
				})
			)
			.class(
				'flex min-h-10 items-center gap-2 rounded-md px-3 text-sm hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ember'
			)
			.children(
				Icon(Package, { className: 'size-4 shrink-0 text-muted-foreground' }),
				h.span.children('Inventory'),
				h.span.class('text-muted-foreground tabular-nums').children(items),
				status &&
					h.span
						.attr('title', status.full)
						.class(
							'ml-auto flex shrink-0 items-center gap-1.5 text-xs',
							status.tone
						)
						.children(
							h.span
								.attr('aria-hidden', 'true')
								.class('size-1.5 rounded-full bg-current'),
							h.span.attr('aria-hidden', 'true').children(status.label),
							h.span.class('sr-only').children(status.full),
							!paused &&
								sync?.updatedAt &&
								h.span
									.class('text-muted-foreground')
									.children(`· ${running} crafting`)
						)
			),
		reason &&
			h.p
				.attr('title', reason)
				.class('mr-3 mb-1 ml-9 line-clamp-2 text-xs text-ember')
				.children(reason)
	)
}

/** Targets, the gather list and the plan, for one game. */
/**
 * Batches running in workstations, from this browser's live sync or the
 * room host's. Paused or disconnected sync counts nothing as in progress.
 */
function activeBatches(
	live: typeof LiveStock.Type | undefined,
	room: RoomState,
	game: GameData
) {
	const shared = room.id !== null && !room.hosting
	const sync = shared ? room.inventorySync : (live?.sync ?? null)
	const paused =
		sync?.paused === true || (shared && room.status !== 'connected')
	return {
		sync,
		paused,
		inProgress: paused ? {} : workstationInProgress(sync?.stations ?? [], game),
	}
}

export const Planner = Html.component({
	name: 'Planner',
	props: Schema.Struct({
		gameId: GameId,
		planId: Schema.optionalKey(PlanTabId),
		/** Live sync, owned by the game page so it outlives this view. */
		live: Schema.optionalKey(LiveStock),
		/** The room invite in the URL, kept by links to other pages. */
		roomId: Schema.optionalKey(Schema.NullOr(RoomId)),
	}),
	model: Schema.Struct({
		tab: Tab,
		/** Session-only graph presentation, retained while another tab is open. */
		graphCollapsed: Schema.Array(Schema.String),
		/** The item whose uses the Uses tab shows. */
		usesItem: Schema.NullOr(ItemId),
		copy: CopyState,
		/** The sidebar item to show in Graph or Steps. */
		focus: Schema.NullOr(Focus),
		open: Schema.NullOr(OpenStep),
		/** Recorded crafts, oldest first. Undo reverses the newest. */
		recorded: Schema.Array(RecordedCraft),
		/** Shows finished items in the graph and finished steps in Steps. */
		showFinished: Schema.Boolean,
		/** Hides gathered materials from the sidebar, for every plan tab. */
		hideDone: Schema.Boolean,
	}),
	message: PlannerMessage,
	reads: {
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
		settings: { provider: Settings, select: (_model, props) => props.gameId },
		room: {
			provider: Rooms,
			select: (_model, props) => props.gameId,
			onChange: () => PlannerMessage.ChangedRoomInventory(),
		},
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
		plan: {
			query: GetPlan,
			// Waits for the game, since active batches need its recipe outputs.
			args: ({ props, reads, queries }) =>
				AsyncResult.isSuccess(queries.game)
					? planArgs(
							props.gameId,
							reads.saved,
							activeBatches(props.live, reads.room, queries.game.value)
								.inProgress
						)
					: undefined,
		},
	},
}).make({
	init: () => ({
		tab: 'graph' as const,
		graphCollapsed: [],
		usesItem: null,
		copy: 'idle' as const,
		focus: null,
		open: null,
		recorded: [],
		showFinished: false,
		hideDone: false,
	}),
	onPropsChange: (props, previous) =>
		props.planId !== previous.planId
			? PlannerMessage.ChangedPlanTab()
			: props.live?.active !== previous.live?.active ||
				  props.live?.replaced !== previous.live?.replaced
				? PlannerMessage.ReplacedInventory()
				: undefined,
	update: ($, message) => {
		switch (message._tag) {
			case 'ChangedPlanTab':
				return $.evolve({
					graphCollapsed: [],
					focus: null,
					open: null,
					recorded: [],
					copy: 'idle',
					showFinished: false,
				})
			case 'ChangedRoomInventory':
				return $.evolve({ recorded: [] })
			case 'ClickedHideDone':
				return $.evolve({ hideDone: message.hide })
			case 'ClickedCopyLink':
				// Built from the plan, not read off the address bar, which the
				// router may not have rewritten yet after the last edit.
				return $.run(
					CopyLink.make({
						href: AppRoute.Planner.href({
							params: { gameId: $.props.gameId },
							search: {
								plan: { ...$.reads.saved, settings: $.reads.settings },
							},
						}),
					}).pipe(Command.map((ok) => PlannerMessage.CopiedLink({ ok })))
				)
			case 'CopiedLink':
				return $.evolve({ copy: message.ok ? 'copied' : 'failed' }).run(
					SettleCopy.make().pipe(
						Command.map(() => PlannerMessage.SettledCopy())
					)
				)
			case 'SettledCopy':
				return $.evolve({ copy: 'idle' })
			case 'ClickedTab':
				return $.evolve({ tab: message.tab, focus: null })
			case 'ChangedGraphCollapsed':
				return $.evolve({ graphCollapsed: message.items })
			case 'ClickedShow': {
				const tab = $.model.tab === 'uses' ? 'graph' : $.model.tab
				const planned = $.queries.plan
				const node = AsyncResult.isSuccess(planned)
					? planned.value.nodes.find((node) => node.item === message.item)
					: undefined
				// A finished item is folded away, so showing it unfolds the rest.
				const finished =
					node !== undefined &&
					(node.needed === 0 ||
						(tab === 'steps' &&
							isDone($.reads.saved.inventory[node.item] ?? 0, node.needed)))
				const next = $.evolve({
					tab,
					...($.model.tab === 'uses' ? { graphCollapsed: [] } : {}),
					...(finished ? { showFinished: true } : {}),
					focus: { item: message.item, seq: ($.model.focus?.seq ?? 0) + 1 },
				})
				return tab === 'steps'
					? next.run(ScrollToFocus.make().pipe(Command.asNoop))
					: next
			}
			case 'ClickedRecord':
			case 'ClickedMore': {
				const panel = message._tag === 'ClickedRecord' ? 'record' : 'more'
				const open = $.model.open
				return $.evolve({
					open:
						open?.item === message.item && open.panel === panel
							? null
							: { item: message.item, panel },
				})
			}
			case 'ClickedShowFinished':
				return $.evolve({ showFinished: message.show })
			case 'ClosedStep':
				return $.evolve({ open: null })
			case 'ReplacedInventory':
				return $.evolve({ recorded: [], open: null })
			case 'RecordedCraft': {
				if (
					($.props.live?.active ?? false) ||
					$.reads.room.liveSync ||
					($.reads.room.id !== null &&
						($.reads.room.status !== 'connected' || $.reads.room.pending))
				)
					return $.model
				const { item, qty, change } = message
				return $.evolve({
					open: null,
					recorded: $.reads.room.id
						? []
						: [...$.model.recorded, { item, qty, change }],
				}).run(
					SavedPlans.set($.props.gameId, {
						...$.reads.saved,
						inventory: applyChange($.reads.saved.inventory, change),
					})
				)
			}
			case 'ClickedUndo': {
				if ($.reads.room.id || ($.props.live?.active ?? false)) return $.model
				const last = $.model.recorded.at(-1)
				if (!last) return $.model
				return $.evolve({ recorded: $.model.recorded.slice(0, -1) }).run(
					SavedPlans.set($.props.gameId, {
						...$.reads.saved,
						inventory: applyChange($.reads.saved.inventory, last.change, -1),
					})
				)
			}
			case 'PickedUsesItem':
			case 'ClickedUsesItem':
			case 'RequestedUsesInGraph':
				return $.evolve({ tab: 'uses', usesItem: message.item })
			case 'ClickedPlanFromUses':
				return $.run(
					SavedPlans.set(
						$.props.gameId,
						addTarget($.reads.saved, message.item, 1)
					)
				)
			default:
				if (
					message._tag === 'UpdatedOwned' &&
					(($.props.live?.active ?? false) || $.reads.room.liveSync)
				)
					return $.model
				return $.run(
					SavedPlans.set($.props.gameId, change($.reads.saved, message))
				)
		}
	},
	view: (h, model) =>
		AsyncResult.match(h.queries.game, {
			onInitial: () =>
				h.p
					.class('p-6 text-sm text-muted-foreground')
					.children('Loading recipes…'),
			onFailure: () =>
				h.p
					.attr('role', 'alert')
					.class('p-6 text-sm text-red-300')
					.children(`Could not load the ${h.props.gameId} recipes.`),
			onSuccess: ({ value: game }) => {
				const saved = h.reads.saved
				const live = h.props.live
				const inventoryReadOnly =
					live?.active === true ||
					h.reads.room.liveSync ||
					(h.reads.room.id !== null && h.reads.room.status !== 'connected')
				const nameOf = (item: ItemId) => itemName(game, item)
				const catalog = catalogFor(game)
				const room = h.reads.room
				const { sync, paused, inProgress } = activeBatches(
					h.props.live,
					h.reads.room,
					game
				)
				const planned = h.queries.plan
				if (!AsyncResult.isSuccess(planned))
					return AsyncResult.isFailure(planned)
						? h.p
								.attr('role', 'alert')
								.class('p-6 text-sm text-red-300')
								.children(
									Option.match(AsyncResult.error(planned), {
										onNone: () => 'Could not plan these targets.',
										onSome: (error) =>
											`Could not plan these targets: ${error.message}`,
									})
								)
						: h.p
								.class('p-6 text-sm text-muted-foreground')
								.children('Planning…')
				const plan = planned.value
				const collections = collectionNotices(
					plan,
					saved.inventory,
					sync?.access ?? null,
					paused,
					game
				)
				const activities = craftingActivities(
					sync?.stations ?? [],
					game,
					paused
				)
				const kindOf = kindsFor(catalog, plan, saved.targets)
				const where = model.tab === 'steps' ? 'steps' : 'graph'
				const ShowButton = (item: ItemId) =>
					plan.nodes.some((node) => node.item === item) &&
					FluidButton(h, {
						children: Icon(LocateFixed),
						label: `Show ${nameOf(item)} in ${where}`,
						variant: 'ghost',
						size: 'icon-compact',
						onPress: PlannerMessage.ClickedShow({ item }),
					})
				const needed = (item: ItemId) => gatherDemand(plan, item).needed
				const done = (item: ItemId) =>
					isDone(gatherDemand(plan, item).fromInventory, needed(item)) ||
					needed(item) === 0
				/** A count edited in place: plain text until hovered or focused. */
				const Count = (options: {
					readonly label: string
					readonly value: number
					readonly disabled?: boolean
					/** A fixed width, such as one that fits the digits. */
					readonly width?: string
					/** Width and alignment, which differ between targets and materials. */
					readonly className: string
					readonly onInput: (value: string) => PlannerMessage
				}) =>
					KitInput(h, {
						element: h.input
							.attrs({
								type: 'number',
								min: '0',
								placeholder: '0',
								'aria-label': options.label,
							})
							.class(
								'h-8 shrink-0 [appearance:textfield] rounded-md border border-transparent bg-transparent px-1 text-sm tabular-nums placeholder:text-muted-foreground hover:border-border focus:border-ember focus:outline-none disabled:hover:border-transparent [&::-webkit-inner-spin-button]:appearance-none',
								options.className
							)
							.style({ width: options.width }),
						props: {
							value: options.value ? String(options.value) : '',
							disabled: options.disabled,
						},
						onUpdate: ({ value }) => options.onInput(value),
					})
				/** Changes a target's quantity by one, without going below zero. */
				const Step = (
					target: { readonly item: ItemId; readonly qty: number },
					by: 1 | -1
				) =>
					h.span.class('sidebar-row-stepper flex shrink-0').children(
						FluidButton(h, {
							children: Icon(by === 1 ? Plus : Minus, { className: 'size-4' }),
							label: `${by === 1 ? 'Increase' : 'Decrease'} ${nameOf(target.item)}`,
							variant: 'ghost',
							size: 'icon-compact',
							disabled: by === -1 && target.qty <= 0,
							onPress: PlannerMessage.UpdatedTargetQty({
								item: target.item,
								value: String(target.qty + by),
							}),
						})
					)
				const DoneTick = (item: ItemId) =>
					done(item) &&
					h.span
						.attrs({ role: 'img', 'aria-label': 'Done' })
						.class('mr-1.5 inline-flex align-[-2px] text-moss')
						.children(Icon(Check, { className: 'size-4 stroke-2' }))
				// Keep all plan materials, even when owned crafts remove their
				// demand. Unrelated stock belongs in the inventory modal only.
				const materials = planMaterials(plan)
				const steps = craftSteps(plan)
				// An ingredient its consumers no longer need is finished too.
				// Stock still to collect from storage keeps its step open.
				const stepDone = (step: CraftNode) =>
					!collections[step.item] &&
					(isDone(saved.inventory[step.item] ?? 0, step.needed) ||
						step.needed === 0)
				const openSteps = steps.filter((step) => !stepDone(step))
				const speed = h.reads.settings.productionSpeed
				const total = steps.reduce(
					(sum, step) => Duration.sum(sum, stepDuration(step, speed)),
					Duration.zero
				)
				return h.div.class('flex min-h-0 flex-1 flex-col lg:flex-row').children(
					h.aside
						.class(
							'flex shrink-0 flex-col gap-6 overflow-y-auto border-border p-4 lg:w-[360px] lg:border-r'
						)
						.children(
							h.section.class('flex flex-col gap-3').children(
								SectionTitle(h).children('Craft'),
								ItemPicker(h, {
									key: 'craft',
									props: {
										gameId: h.props.gameId,
										scope: 'craftable',
										label: 'Search an item to craft',
										placeholder: 'Search items…',
									},
									onEmit: {
										Picked: () => undefined,
										Added: ({ items }) =>
											PlannerMessage.AddedCraftItems({ items }),
									},
								}),
								saved.targets.length === 0
									? h.p
											.class('text-sm text-muted-foreground')
											.children(
												'Add what you want to make. The plan shows every intermediate craft and the base resources to gather.'
											)
									: h.ul.class('flex flex-col').children(
											saved.targets.map((target) =>
												h.li
													.key(target.item)
													.class(
														'sidebar-row flex min-h-10 items-center gap-1 rounded-md pl-3 hover:bg-hover'
													)
													.children(
														h.span
															.attr('title', nameOf(target.item))
															.class(
																'min-w-0 flex-1 truncate text-sm',
																done(target.item) && 'text-moss'
															)
															.children(
																DoneTick(target.item),
																nameOf(target.item)
															),
														h.span
															.attr('aria-hidden', 'true')
															.class('text-sm text-muted-foreground')
															.children('×'),
														h.span.class('flex shrink-0 items-center').children(
															Step(target, -1),
															Count({
																label: `${nameOf(target.item)} quantity`,
																value: target.qty,
																className: 'text-center',
																width: `calc(${String(target.qty || 0).length}ch + 0.5rem + 2px)`,
																onInput: (value) =>
																	PlannerMessage.UpdatedTargetQty({
																		item: target.item,
																		value,
																	}),
															}),
															Step(target, 1)
														),
														h.span
															.class(
																'sidebar-row-actions flex shrink-0 items-center'
															)
															.children(
																ShowButton(target.item),
																FluidButton(h, {
																	children: Icon(X, { className: 'size-4' }),
																	label: `Remove ${nameOf(target.item)}`,
																	variant: 'ghost',
																	size: 'icon-compact',
																	onPress: PlannerMessage.ClickedRemoveTarget({
																		item: target.item,
																	}),
																})
															)
													)
											)
										)
							),
							InventoryLink(h, {
								gameId: h.props.gameId,
								roomId: h.props.roomId ?? null,
								count: Object.values(saved.inventory).filter((qty) => qty > 0)
									.length,
								sync:
									live?.active || (room.liveSync && !room.hosting)
										? (sync ?? emptyInventorySync)
										: null,
								paused:
									paused || (room.id !== null && room.status !== 'connected'),
								disconnected: room.id !== null && room.status !== 'connected',
							}),
							h.section.class('flex flex-col gap-1').children(
								h.div.class('flex flex-wrap items-center gap-1').children(
									SectionTitle(h)
										.class('mr-auto')
										.children(
											materials.length === 0
												? 'Gather'
												: `Gather · ${formatQty(materials.filter((stack) => !done(stack.item)).length)} left`
										),
									materials.length > 0 &&
										h.button
											.attrs({
												type: 'button',
												'aria-pressed': model.hideDone ? 'true' : 'false',
											})
											.class(
												'group flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember aria-pressed:text-foreground'
											)
											.on(
												'click',
												PlannerMessage.ClickedHideDone({
													hide: !model.hideDone,
												})
											)
											.children(
												h.span
													.attr('aria-hidden', 'true')
													.class(
														'relative h-3.5 w-6 rounded-full bg-surface-5 group-aria-pressed:bg-ember'
													)
													.children(
														h.span.class(
															'absolute top-0.5 left-0.5 size-2.5 rounded-full bg-foreground transition-transform group-aria-pressed:translate-x-2.5 motion-reduce:transition-none'
														)
													),
												'Hide done'
											)
								),
								h.ul.class('flex flex-col').children(
									materials
										.filter((stack) => !model.hideDone || !done(stack.item))
										.map((stack) => {
											const node = plan.nodes.find(
												(node) => node.item === stack.item
											)
											const group = game.ingredientGroups?.[stack.item]
											const owned = group
												? (node?.fromInventory ?? 0)
												: (saved.inventory[stack.item] ?? 0)
											const share =
												needed(stack.item) === 0
													? 1
													: Math.min(1, owned / needed(stack.item))
											return h.li
												.key(stack.item)
												.attr('title', `${formatQty(stack.qty)} left to gather`)
												.class(
													'sidebar-row relative flex min-h-10 items-center gap-1 pl-3 hover:bg-hover'
												)
												.children(
													h.span
														.class('min-w-0 flex-1 text-sm')
														.children(
															h.span
																.class(
																	'block truncate',
																	done(stack.item)
																		? 'text-moss'
																		: kindClass(kindOf(stack.item))
																)
																.children(
																	DoneTick(stack.item),
																	nameOf(stack.item)
																),
															needed(stack.item) === 0 &&
																h.span
																	.class('text-xs text-muted-foreground')
																	.children('No more needed')
														),
													h.span
														.class(
															'sidebar-row-actions flex shrink-0 items-center'
														)
														.children(
															ShowButton(stack.item),
															catalog.recipes.has(stack.item) &&
																(saved.gather.includes(stack.item) ||
																	catalog.recipes
																		.get(stack.item)
																		?.every((recipe) => recipe.explicitOnly)) &&
																Button(
																	h,
																	'Craft',
																	PlannerMessage.ClickedCraft({
																		item: stack.item,
																		recipeId:
																			saved.recipeChoice[stack.item] ??
																			catalog.recipes.get(stack.item)![0]!.id,
																	}),
																	'ghost'
																)
														),
													group
														? h.span
																.class(
																	'w-14 shrink-0 px-1 text-right text-sm tabular-nums',
																	owned === 0 && 'text-muted-foreground'
																)
																.attr(
																	'aria-label',
																	`${nameOf(stack.item)} covered by inventory`
																)
																.children(formatQty(owned))
														: Count({
																label: `${nameOf(stack.item)} owned`,
																value: owned,
																className: 'w-14 text-right',
																disabled: inventoryReadOnly,
																onInput: (value) =>
																	PlannerMessage.UpdatedOwned({
																		item: stack.item,
																		value,
																	}),
															}),
													h.span
														.class(
															'w-14 shrink-0 pr-2 text-sm text-muted-foreground tabular-nums'
														)
														.children(`/ ${formatQty(needed(stack.item))}`),
													h.span
														.attr('aria-hidden', 'true')
														.class(
															'absolute inset-x-0 bottom-0 h-0.5 bg-border'
														)
														.children(
															h.span
																.class(
																	'block h-full',
																	done(stack.item) ? 'bg-moss' : 'bg-ember'
																)
																.style({ width: `${share * 100}%` })
														)
												)
										})
								),
								model.hideDone &&
									materials.some((stack) => done(stack.item)) &&
									h.p
										.class('px-3 pt-2 text-xs text-muted-foreground')
										.children(
											`${formatQty(materials.filter((stack) => done(stack.item)).length)} done hidden`
										)
							),
							h.p.class('mt-auto text-xs text-muted-foreground').children(
								`${formatQty(game.recipes.length)} recipes from the `,
								h.a
									.attrs({
										href: game.source.url,
										target: '_blank',
										rel: 'noreferrer',
									})
									.class('underline hover:text-foreground')
									.children(game.source.name),
								` (${game.source.license}), ${game.importedAt}`
							)
						),
					h.main.class('flex min-h-[70vh] flex-1 flex-col lg:min-h-0').children(
						h.div
							.class(
								'flex items-center justify-between gap-3 border-b border-border px-4 py-2'
							)
							.children(
								h.div.class('min-w-0 flex-1').children(
									Tabs(h, {
										key: 'planner-tabs',
										label: 'Plan views',
										size: 'compact',
										value: model.tab,
										items: [
											{ value: 'graph', label: 'Graph' },
											{ value: 'steps', label: `Steps (${openSteps.length})` },
											{ value: 'uses', label: 'Uses' },
										],
										onSelect: (value) =>
											PlannerMessage.ClickedTab({
												tab: Schema.decodeUnknownSync(Tab)(value),
											}),
									})
								),
								!isEmptyPlan(saved) &&
									!h.reads.room.id &&
									Button(
										h,
										model.copy === 'copied'
											? 'Link copied'
											: model.copy === 'failed'
												? 'Copy the address bar instead'
												: 'Copy link',
										PlannerMessage.ClickedCopyLink()
									)
							),
						model.tab !== 'uses' &&
							saved.targets.length > 0 &&
							h.div
								.class(
									'flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-2'
								)
								.children(
									h.p
										.class('text-sm text-muted-foreground')
										.children(
											'Total crafting time ',
											h.b
												.class('text-foreground')
												.children(formatCraftTime(total)),
											', if every timed step runs one after another'
										),
									KindLegend(h)
								),
						model.tab === 'uses'
							? h.div.class('flex min-h-0 flex-1 flex-col').children(
									h.div.class('border-b border-border p-4').children(
										ItemPicker(h, {
											key: 'uses',
											props: {
												gameId: h.props.gameId,
												scope: 'all',
												label: 'Search any item to see what it makes',
											},
											onEmit: {
												Added: () => undefined,
												Picked: ({ item }) =>
													PlannerMessage.PickedUsesItem({ item }),
											},
										})
									),
									model.usesItem === null
										? h.p
												.class('m-auto p-6 text-sm text-muted-foreground')
												.children(
													'Pick an item, such as an ore or a material, to see every recipe that uses it and everything it leads to.'
												)
										: UsesView(h, {
												game,
												item: model.usesItem,
												onShowUses: (item) =>
													PlannerMessage.ClickedUsesItem({ item }),
												onPlan: (item) =>
													PlannerMessage.ClickedPlanFromUses({ item }),
											})
								)
							: saved.targets.length === 0
								? h.p
										.class('m-auto p-6 text-sm text-muted-foreground')
										.children('Nothing planned yet.')
								: model.tab === 'graph'
									? PlanGraph(h, {
											key: h.props.planId ?? 'default',
											props: {
												gameId: h.props.gameId,
												targets: saved.targets.map((target) => target.item),
												initialCollapsed: model.graphCollapsed,
												inventoryReadOnly,
												inProgress,
												activities,
												collections,
												...(model.focus ? { focus: model.focus } : {}),
												showFinished: model.showFinished,
											},
											onEmit: {
												ChangedCollapsed: ({ items }) =>
													PlannerMessage.ChangedGraphCollapsed({ items }),
												RequestedRecord: ({ item, qty, change }) =>
													PlannerMessage.RecordedCraft({ item, qty, change }),
												RequestedOwned: ({ item, value }) =>
													PlannerMessage.UpdatedOwned({ item, value }),
												RequestedGatherInstead: ({ item }) =>
													PlannerMessage.ClickedGatherInstead({ item }),
												RequestedCraft: ({ item }) =>
													PlannerMessage.ClickedCraft({
														item,
														recipeId:
															saved.recipeChoice[item] ??
															catalog.recipes.get(item)![0]!.id,
													}),
												RequestedRecipe: ({ item, recipeId }) =>
													PlannerMessage.PickedRecipe({ item, recipeId }),
												RequestedRecipeShare: ({ item, recipeId, crafts }) =>
													PlannerMessage.ChangedRecipeShare({
														item,
														recipeId,
														crafts,
													}),
												RequestedIngredient: ({ group, item }) =>
													PlannerMessage.PickedIngredient({ group, item }),
												RequestedIngredientShare: ({ group, item, qty }) =>
													PlannerMessage.ChangedIngredientShare({
														group,
														item,
														qty,
													}),
												RequestedUses: ({ item }) =>
													PlannerMessage.RequestedUsesInGraph({ item }),
												RequestedShowFinished: ({ show }) =>
													PlannerMessage.ClickedShowFinished({ show }),
												RequestedClearTargets: () =>
													PlannerMessage.ClickedClearTargets(),
											},
										})
									: StepItems(
											h,
											game,
											steps.toReversed(),
											stepDone,
											model.showFinished,
											kindOf,
											model.focus?.item ?? null,
											catalog,
											saved,
											h.reads.settings.productionSpeed,
											model.open,
											inventoryReadOnly,
											activities,
											collections
										),
						model.tab !== 'uses' && UndoBar(h, model.recorded, kindOf, game)
					)
				)
			},
		}),
})

/** Crafts in an order where every ingredient is made before it is used. */
function StepItems<M extends PlannerMessage>(
	h: Html.H<M>,
	game: GameData,
	steps: ReadonlyArray<CraftNode>,
	stepDone: (step: CraftNode) => boolean,
	showFinished: boolean,
	kindOf: (item: ItemId) => ItemKind,
	focus: string | null,
	catalog: Catalog,
	saved: SavedPlan,
	speed: number,
	open: typeof OpenStep.Type | null,
	inventoryReadOnly: boolean,
	activities: Readonly<Record<ItemId, CraftingActivity>>,
	collections: Readonly<Record<ItemId, CollectionNotice>>
) {
	const message = (value: PlannerMessage) => value as M
	const nameOf = (item: ItemId) => itemName(game, item)
	const remaining = steps.filter((step) => !stepDone(step))
	const finished = steps.filter(stepDone)
	return h.div
		.class('flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4')
		.children(
			remaining.length > 0 &&
				h.ol
					.class('flex flex-col gap-2')
					.children(remaining.map((step, position) => Step(step, position))),
			finished.length > 0 &&
				h.section.class('flex flex-col gap-2').children(
					h.button
						.attrs({
							type: 'button',
							'aria-expanded': showFinished ? 'true' : 'false',
						})
						.class(
							'flex min-h-11 cursor-pointer items-center gap-2 self-start rounded-md px-2 text-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember'
						)
						.on(
							'click',
							message(
								PlannerMessage.ClickedShowFinished({ show: !showFinished })
							)
						)
						.children(
							h.span
								.attr('aria-hidden', 'true')
								.class(
									'inline-block transition-transform duration-150',
									showFinished && 'rotate-90'
								)
								.children(Icon(ChevronRight, { className: 'size-4' })),
							`Done (${finished.length})`
						),
					showFinished &&
						h.ol
							.class('flex flex-col gap-2')
							.children(finished.map((step) => Step(step, null)))
				)
		)

	function Step(step: CraftNode, position: number | null) {
		const parts = recipeShares(step)
		const crafts = parts.reduce((sum, part) => sum + part.crafts, 0)
		const made = parts.reduce(
			(sum, part) => sum + part.crafts * part.recipe.output.qty,
			0
		)
		const options = catalog.recipes.get(step.item) ?? []
		const duration = stepDuration(step, speed)
		const owned = saved.inventory[step.item] ?? 0
		const done = position === null
		const panel = open?.item === step.item ? open.panel : null
		// A gathered item shows the steps that use it.
		const focused =
			focus !== null &&
			(step.item === focus ||
				parts.some((part) =>
					part.recipe.inputs.some((input) => input.item === focus)
				))
		return h.li
			.key(step.item)
			.attr('aria-current', focused ? 'true' : 'false')
			.class(
				focused && 'ring-2 ring-ember',
				'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-3 px-4 py-3',
				collections[step.item] ? 'border-ember/60' : done && 'plan-item-done'
			)
			.children(
				DoneMark(h, done),
				h.span
					.class('w-6 text-sm text-muted-foreground')
					.children(position === null ? '' : `${position + 1}.`),
				h.div.class('min-w-48 flex-1').children(
					crafts === 0
						? h.p
								.class('text-sm text-muted-foreground')
								.children(
									ItemName(h, nameOf(step.item), kindOf(step.item)),
									`: ${step.needed === 0 ? 'no more needed' : step.fromInProgress ? 'in progress' : 'covered by inventory'}`
								)
						: h.p
								.class('text-sm')
								.children(
									'Craft ',
									h.b(`${formatQty(crafts)}×`),
									' ',
									ItemName(h, nameOf(step.item), kindOf(step.item)),
									h.span
										.class('text-muted-foreground')
										.children(
											` → ${formatQty(made)}`,
											parts.length > 1 ? ` with ${parts.length} recipes` : '',
											step.surplus > 0
												? `, ${formatQty(step.surplus)} spare`
												: ''
										)
								),
					(step.fromInProgress ?? 0) > 0 &&
						step.crafts > 0 &&
						h.p
							.class('text-xs text-muted-foreground')
							.children(
								`${formatQty(step.fromInProgress!)} already in progress`
							),
					crafts > 0 &&
						h.p.class('text-xs text-muted-foreground').children(
							...StackList(
								h,
								parts.flatMap((part) =>
									part.recipe.inputs.map((input) => ({
										item: input.item,
										qty: input.qty * part.crafts,
									}))
								),
								kindOf,
								game
							)
						),
					ActivityBar(h, nameOf(step.item), activities[step.item]),
					CollectionWarning(h, nameOf(step.item), collections[step.item])
				),
				Duration.isPositive(duration) &&
					h.span
						.class('inline-flex items-center gap-1 text-sm text-ember')
						.children(
							Icon(Timer, { className: 'size-4' }),
							formatCraftTime(duration)
						),
				Progress(h, owned, step.needed),
				FluidButton(h, {
					children: 'Record',
					label: `Record ${nameOf(step.item)}`,
					variant: done ? 'tertiary' : 'secondary',
					size: 'compact',
					'aria-expanded': panel === 'record',
					disabled: inventoryReadOnly,
					onPress: message(PlannerMessage.ClickedRecord({ item: step.item })),
				}),
				FluidButton(h, {
					children: Icon(Ellipsis),
					label: `More for ${nameOf(step.item)}`,
					variant: 'ghost',
					size: 'icon-compact',
					'aria-expanded': panel === 'more',
					onPress: message(PlannerMessage.ClickedMore({ item: step.item })),
				}),
				panel === 'record' &&
					h.div.class('basis-full').children(
						RecordCraft(h, {
							key: `record-${step.item}`,
							props: {
								gameId: game.id,
								item: step.item,
								cancellable: true,
								disabled: inventoryReadOnly,
							},
							onEmit: {
								Recorded: ({ item, qty, change }) =>
									message(PlannerMessage.RecordedCraft({ item, qty, change })),
								Cancelled: () => message(PlannerMessage.ClosedStep()),
							},
						})
					),
				panel === 'more' &&
					h.div
						.class('flex basis-full flex-wrap items-center gap-x-4 gap-y-2')
						.children(
							options.length > 1
								? Select(h, {
										key: `recipe-${step.item}`,
										props: {
											label: `Recipe for ${nameOf(step.item)}`,
											value: step.recipe.id,
											size: 'compact',
											items: options.map((option) => ({
												value: option.id,
												label: recipeLabel(option, game),
											})),
										},
										onPick: (recipeId) =>
											message(
												PlannerMessage.PickedRecipe({
													item: step.item,
													recipeId: RecipeId.make(recipeId),
												})
											),
									})
								: h.span
										.class('text-sm text-muted-foreground')
										.children(recipeLabel(step.recipe, game)),
							h.label
								.class('flex items-center gap-2 text-xs text-muted-foreground')
								.children(
									'Have',
									QtyInput(h, {
										label: `${nameOf(step.item)} owned`,
										value: owned,
										disabled: inventoryReadOnly,
										onInput: (value) =>
											message(
												PlannerMessage.UpdatedOwned({
													item: step.item,
													value,
												})
											),
									})
								),
							Button(
								h,
								'Gather instead',
								message(
									PlannerMessage.ClickedGatherInstead({ item: step.item })
								)
							)
						)
			)
	}
}

/** The newest recorded craft, with Undo; earlier ones undo in turn. */
function UndoBar<M extends PlannerMessage>(
	h: Html.H<M>,
	recorded: ReadonlyArray<typeof RecordedCraft.Type>,
	kindOf: (item: ItemId) => ItemKind,
	game: GameData
) {
	const last = recorded.at(-1)
	if (!last) return null
	const used = Rec.toEntries(last.change)
		.filter(([, qty]) => qty < 0)
		.map(([item, qty]) => ({ item, qty: -qty }))
	return h.div
		.attrs({ role: 'status' })
		.class(
			'flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-2 text-sm'
		)
		.children(
			h.span
				.class('min-w-0 flex-1')
				.children(
					`Recorded ${formatQty(last.qty)} `,
					ItemName(h, itemName(game, last.item), kindOf(last.item)),
					used.length > 0 ? ', used ' : '',
					...StackList(h, used, kindOf, game, ', ')
				),
			recorded.length > 1 &&
				h.span
					.class('text-xs text-muted-foreground')
					.children(`${recorded.length} to undo`),
			Button(h, 'Undo', PlannerMessage.ClickedUndo() as M)
		)
}
