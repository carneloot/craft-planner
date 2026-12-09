import { groupMembers, ingredientOptions } from '#domain/ingredients'
import type { Catalog } from '#domain/planning/catalog'
import { IngredientChoice } from '#domain/planning/policy'
import {
	type GameData,
	GameId,
	ItemId,
	itemName,
	Recipe,
	RecipeId,
} from '#domain/Recipe'
import { stepDuration } from '#domain/time'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Rooms } from '#state/Rooms'
import { type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Duration, Equal, HashMap, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Mount, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import {
	Check,
	ChevronRight,
	type IconNode,
	Maximize,
	Minus,
	Plus,
	Timer,
	X,
} from 'lucide'

import { Icon } from '../fluid/components/icons'
import { Select } from '../fluid/components/select'
import { CollectionNotice, CollectionWarning } from './CollectionNotice.ts'
import { ActivityBar, CraftingActivity } from './CraftingActivity.ts'
import { NODE_HEIGHT, NODE_WIDTH, Point, roundedPath } from './graphGeometry.ts'
import {
	type Choice,
	GetPlanGraph,
	GraphEdge,
	GraphNode,
	GraphPlan,
	ingredientNodes,
} from './graphPlan.ts'
import {
	type GraphLayout,
	type LayoutInput,
	LayoutGraph,
} from './LayoutGraph.ts'
import { catalogFor, kindsFor, planArgs } from './plans.ts'
import { RecordCraft } from './RecordCraft.ts'
import { TrackViewport } from './TrackViewport.ts'
import {
	Button,
	formatCraftTime,
	formatQty,
	isDone,
	type ItemKind,
	kindClass,
	kindColor,
	Progress,
	QtyInput,
} from './ui.ts'

const WIDTH = NODE_WIDTH
const HEIGHT = NODE_HEIGHT
const PAD = 24
const MIN_SCALE = 0.1
const MAX_SCALE = 3
/** Movement in pixels under which a press counts as a click, not a drag. */
const CLICK_SLOP = 4

const Laid = Schema.Struct({
	nodes: Schema.Array(Schema.Struct({ node: GraphNode, ...Point.fields })),
	edges: Schema.Array(
		Schema.Struct({
			...GraphEdge.fields,
			points: Schema.Array(Point),
			label: Schema.optionalKey(Schema.NullOr(Point)),
		})
	),
})
type Laid = typeof Laid.Type

/**
 * A graph key as an item ID, for item lookups and plan edits. Plan and option
 * boxes are keyed by their item ID; a junction's or alternative's synthetic
 * key matches no item.
 */
const keyItem = (key: string) => ItemId.make(key)

/** The item a graph key starts with: the box's own item, or a junction's group. */
const rootItem = (key: string) => ItemId.make(key.split('\u0000')[0]!)

const Finished = Schema.Struct({
	/** Items with nothing more needed that are not targets. */
	items: Schema.ReadonlySet(Schema.String),
	/** The graph without finished items. */
	open: GraphPlan,
})
type Finished = typeof Finished.Type

const finishedGraphs = new WeakMap<GraphPlan, Finished>()

/**
 * The finished part of a plan. An unused group option is finished with the
 * junctions it feeds, so it folds away with them.
 */
function finishedOf(plan: GraphPlan, targets: ReadonlySet<string>): Finished {
	const cached = finishedGraphs.get(plan)
	if (cached) return cached
	const items = new Set<string>()
	for (const node of plan.nodes)
		if (!targets.has(node.item) && !node.spare && node.needed === 0)
			items.add(node.item)
	for (const node of plan.nodes)
		if (
			node.spare &&
			plan.edges.every((edge) => edge.from !== node.item || items.has(edge.to))
		)
			items.add(node.item)
	const finished: Finished = {
		items,
		open: {
			nodes: plan.nodes.filter((node) => !items.has(node.item)),
			edges: plan.edges.filter(
				(edge) => !items.has(edge.from) && !items.has(edge.to)
			),
		},
	}
	finishedGraphs.set(plan, finished)
	return finished
}

const layoutInputs = new WeakMap<GraphPlan, LayoutInput>()

function layoutInput(plan: GraphPlan): LayoutInput {
	const cached = layoutInputs.get(plan)
	if (cached) return cached
	const input = {
		nodes: plan.nodes
			.map((node) => node.item)
			.sort((a, b) => a.localeCompare(b)),
		edges: [...plan.edges]
			.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
			.map(({ from, to, qty, note }) => ({
				from,
				to,
				label: note ?? (qty > 0 ? formatQty(qty) : ''),
			})),
	}
	layoutInputs.set(plan, input)
	return input
}

/** Keep the previous placement visible while a changed plan is being laid out. */
function layoutPlan(plan: GraphPlan, result: GraphLayout): Laid {
	const input = layoutInput(plan)
	const current = Equal.equals(result.graph, input)
	const byItem = new Map(plan.nodes.map((node) => [node.item, node]))
	const byEdge = HashMap.fromIterable(
		plan.edges.map((edge) => [[edge.from, edge.to], edge] as const)
	)
	const laid: Laid = {
		nodes: input.nodes.map((item, i) => ({
			node: byItem.get(item)!,
			...(result.positions[item] ?? { x: PAD, y: PAD + i * (HEIGHT + 14) }),
		})),
		edges: input.edges.map((edge, i) => ({
			...HashMap.getUnsafe(byEdge, [edge.from, edge.to]),
			points: current ? result.edges[i]!.points : [],
			label: current ? result.edges[i]!.label : null,
		})),
	}
	return laid
}

/** The item, everything that goes into it, and everything it goes into. */
function supplyChain(plan: GraphPlan, item: string): ReadonlySet<string> {
	const chain = new Set([item])
	const walk = (from: 'from' | 'to', to: 'from' | 'to') => {
		const queue = [item]
		for (let current = queue.pop(); current; current = queue.pop())
			for (const edge of plan.edges)
				if (edge[to] === current && !chain.has(edge[from])) {
					chain.add(edge[from])
					queue.push(edge[from])
				}
	}
	walk('from', 'to')
	walk('to', 'from')
	return chain
}

const truncate = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text

function subtitle(node: GraphNode, catalog: Catalog): string {
	if (node.alternative)
		return `Alternative · ${subtitle({ ...node, alternative: undefined }, catalog)}`
	if (node.spare)
		return node.spare === 'owned'
			? 'Owned, not used'
			: catalog.recipes.has(keyItem(node.item))
				? 'Craftable alternative'
				: 'Not owned'
	const choice = node.choice
	if (choice && node.needed > 0 && node.gather > 0)
		return choice.mode === 'units'
			? `${formatQty(node.gather)} short`
			: `${formatQty(choice.batches - choice.coveredBatches)} of ${formatQty(choice.batches)} batches short`
	if (node.needed === 0) return 'No more needed'
	if (node.needed > 0 && node.fromInventory >= node.needed)
		return 'Covered by inventory'
	if (node.fromInProgress && node.crafts === 0 && node.gather === 0)
		return 'In progress'
	if (node.recipe) {
		const where = node.recipe.stations.join(' + ') || 'By hand'
		return `Craft ${formatQty(node.crafts)}× · ${where}`
	}
	if (node.fromCrafting)
		return `${formatQty(node.fromCrafting)} from planned crafts`
	return node.gather > 0
		? `Gather ${formatQty(node.gather)}`
		: 'Covered by inventory'
}

const recipeLabel = (recipe: Recipe) =>
	`${recipe.stations.join(' + ') || 'By hand'} (makes ${formatQty(recipe.output.qty)})`

const Box = Schema.Struct({
	left: Schema.Number,
	top: Schema.Number,
	width: Schema.Number,
	height: Schema.Number,
})
type Box = typeof Box.Type

/** A request to show an item; `seq` grows with each request. */
export const Focus = Schema.Struct({ item: Schema.String, seq: Schema.Number })

const Camera = Schema.Struct({
	x: Schema.Number,
	y: Schema.Number,
	scale: Schema.Number,
})
type Camera = typeof Camera.Type

const clampScale = (scale: number) =>
	Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/** Shows the whole graph centred in the box, never above 100%. */
function fitCamera(box: Box, laid: Laid): Camera {
	if (laid.nodes.length === 0)
		return { x: box.width / 2, y: box.height / 2, scale: 1 }
	const points = laid.edges.flatMap((edge) => {
		const width = (edge.note ?? formatQty(edge.qty)).length * 6.5 + 10
		return edge.label
			? [
					...edge.points,
					{ x: edge.label.x - width / 2, y: edge.label.y - 8 },
					{ x: edge.label.x + width / 2, y: edge.label.y + 8 },
				]
			: edge.points
	})
	const left =
		Math.min(
			...laid.nodes.map((node) => node.x),
			...points.map((point) => point.x)
		) - PAD
	const top =
		Math.min(
			...laid.nodes.map((node) => node.y),
			...points.map((point) => point.y)
		) - PAD
	const right =
		Math.max(
			...laid.nodes.map((node) => node.x + WIDTH),
			...points.map((point) => point.x)
		) + PAD
	const bottom =
		Math.max(
			...laid.nodes.map((node) => node.y + HEIGHT),
			...points.map((point) => point.y)
		) + PAD
	const scale = clampScale(
		Math.min(box.width / (right - left), box.height / (bottom - top), 1)
	)
	return {
		scale,
		x: (box.width - (right - left) * scale) / 2 - left * scale,
		y: (box.height - (bottom - top) * scale) / 2 - top * scale,
	}
}

/**
 * Puts an item's node in the middle of the space left of its panel, zoomed
 * in to at least 100%.
 */
function centreOn(
	box: Box,
	laid: Laid,
	item: string,
	camera: Camera
): Camera | undefined {
	const found = graphItem(laid, item)
	if (!found) return undefined
	const scale = clampScale(Math.max(camera.scale, 1))
	const panel = box.width >= 640 ? 300 : 0
	return {
		scale,
		x: (box.width - panel) / 2 - (found.x + WIDTH / 2) * scale,
		y: box.height / 2 - (found.y + HEIGHT / 2) * scale,
	}
}

/** Scales by `factor` and keeps the graph point under (px, py) in place. */
function zoomAround(
	camera: Camera,
	px: number,
	py: number,
	factor: number
): Camera {
	const scale = clampScale(camera.scale * factor)
	const ratio = scale / camera.scale
	return {
		scale,
		x: px - (px - camera.x) * ratio,
		y: py - (py - camera.y) * ratio,
	}
}

const PlanGraphMessage = UiSchema.TaggedEnum({
	LayoutChanged: {},
	ClickedToggleIngredients: { item: Schema.String },
	ClickedExpandAll: {},
	Resized: { box: Box },
	Wheeled: {
		x: Schema.Number,
		y: Schema.Number,
		deltaY: Schema.Number,
		pinch: Schema.Boolean,
	},
	PressedGraph: {
		pointerId: Schema.Number,
		x: Schema.Number,
		y: Schema.Number,
		touch: Schema.Boolean,
		/** The node pressed, or null for empty space. */
		item: Schema.NullOr(Schema.String),
	},
	MovedPointer: {
		pointerId: Schema.Number,
		x: Schema.Number,
		y: Schema.Number,
	},
	ReleasedPointer: { pointerId: Schema.Number },
	CancelledPointer: { pointerId: Schema.Number },
	HoveredNode: { item: Schema.String },
	LeftNode: { item: Schema.String },
	PressedNodeKey: { item: Schema.String, key: Schema.String },
	ClickedZoomIn: {},
	ClickedZoomOut: {},
	ClickedFit: {},
	ClickedClosePanel: {},
	FocusedItem: { item: Schema.String },
	RecordedCraft: {
		item: ItemId,
		qty: Schema.Number,
		change: Schema.Record(ItemId, Schema.Number),
	},
	UpdatedOwned: { item: ItemId, value: Schema.String },
	ClickedGatherInstead: { item: ItemId },
	ClickedCraft: { item: ItemId },
	PickedRecipe: { item: ItemId, recipeId: RecipeId },
	PickedIngredient: { group: ItemId, item: IngredientChoice },
	ClickedSeeUses: { item: ItemId },
	ClickedShowFinished: {},
	ClickedClearTargets: {},
})

/** Plan edits and graph presentation changes reported to the planner. */
export const PlanGraphEvents = UiSchema.TaggedEnum({
	ChangedCollapsed: { items: Schema.Array(Schema.String) },
	RequestedRecord: {
		item: ItemId,
		qty: Schema.Number,
		change: Schema.Record(ItemId, Schema.Number),
	},
	RequestedOwned: { item: ItemId, value: Schema.String },
	RequestedGatherInstead: { item: ItemId },
	RequestedCraft: { item: ItemId },
	RequestedRecipe: { item: ItemId, recipeId: RecipeId },
	RequestedIngredient: { group: ItemId, item: IngredientChoice },
	RequestedUses: { item: ItemId },
	RequestedShowFinished: { show: Schema.Boolean },
	RequestedClearTargets: {},
})

const collapsedGraphs = new WeakMap<
	GraphPlan,
	{ collapsed: ReadonlyArray<string>; graph: GraphPlan }
>()

/** The whole graph, and what of it is finished. */
function fullGraphFor(plan: GraphPlan, saved: SavedPlan) {
	const targets = new Set(saved.targets.map((target) => target.item))
	return { plan, finished: finishedOf(plan, targets) }
}

/**
 * The graph to show. Finished items are left out unless they are asked for;
 * collapsed branches are then hidden from what remains.
 */
function graphFor(
	whole: GraphPlan,
	saved: SavedPlan,
	showFinished: boolean,
	collapsed: ReadonlyArray<string> = []
) {
	const { plan: full, finished } = fullGraphFor(whole, saved)
	const plan = showFinished ? full : finished.open
	if (collapsed.length === 0) return plan
	const cached = collapsedGraphs.get(plan)
	if (cached?.collapsed === collapsed) return cached.graph
	const folded = new Set(collapsed)
	const visible = ingredientNodes(
		plan,
		saved.targets.map((target) => target.item),
		folded
	)
	const graph = {
		nodes: plan.nodes.filter((node) => visible.has(node.item)),
		edges: plan.edges.filter(
			(edge) =>
				visible.has(edge.from) && visible.has(edge.to) && !folded.has(edge.to)
		),
	}
	collapsedGraphs.set(plan, { collapsed, graph })
	return graph
}

/** The node for an item, or its first junction when the item is a group. */
function graphItem(laid: Laid, item: string) {
	return (
		laid.nodes.find(({ node }) => node.item === item) ??
		laid.nodes.find(({ node }) => node.choice?.group === item)
	)
}

function layoutOf(
	graph: AsyncResult.AsyncResult<GraphPlan, unknown>,
	layout: AsyncResult.AsyncResult<GraphLayout, unknown>,
	saved: SavedPlan,
	showFinished: boolean,
	collapsed: ReadonlyArray<string> = []
) {
	if (!AsyncResult.isSuccess(graph) || !AsyncResult.isSuccess(layout))
		return undefined
	return layoutPlan(
		graphFor(graph.value, saved, showFinished, collapsed),
		layout.value
	)
}

/**
 * The crafting tree, ingredients on the left flowing into what they make.
 * Drag to pan, and scroll or pinch to zoom. ELK arranges the nodes.
 * Hover a node to trace its supply chain, and click one to edit it.
 */
export const PlanGraph = Html.component({
	name: 'PlanGraph',
	props: Schema.Struct({
		gameId: GameId,
		targets: Schema.Array(ItemId),
		/** Restores the previous graph instance's presentation after a tab switch. */
		initialCollapsed: Schema.optionalKey(Schema.Array(Schema.String)),
		inventoryReadOnly: Schema.optionalKey(Schema.Boolean),
		inProgress: Schema.optionalKey(Schema.Record(ItemId, Schema.Number)),
		activities: Schema.optionalKey(Schema.Record(ItemId, CraftingActivity)),
		collections: Schema.optionalKey(Schema.Record(ItemId, CollectionNotice)),
		/** An item to select and centre; a new `seq` asks again. */
		focus: Schema.optional(Focus),
		/** Shows items with nothing more needed instead of folding them away. */
		showFinished: Schema.optionalKey(Schema.Boolean),
	}),
	model: Schema.Struct({
		camera: Camera,
		/** Refits the graph to the box until the user pans or zooms. */
		fitted: Schema.Boolean,
		box: Schema.NullOr(Box),
		/** Pointers held down on the graph, by pointer ID. */
		pointers: Schema.Record(Schema.String, Point),
		/** How far the pointers moved since the press, in pixels. */
		moved: Schema.Number,
		/** The node a press started on, opened if the press was a click. */
		pressedNode: Schema.NullOr(Schema.String),
		hovered: Schema.NullOr(Schema.String),
		selected: Schema.NullOr(Schema.String),
		/** Presentation only; the crafting plan and its totals stay unchanged. */
		collapsed: Schema.Array(Schema.String),
		/** Last applied placement, before a query replaces its coordinates. */
		layoutPositions: Schema.Record(Schema.String, Point),
		/** Keep the toggled card under the pointer after ELK moves it. */
		layoutAnchor: Schema.NullOr(
			Schema.Struct({ item: Schema.String, position: Point })
		),
		/** Match the camera's compensation to the cards' layout transition. */
		layoutGlide: Schema.Boolean,
		/** A node to centre once the box is measured. */
		pending: Schema.NullOr(Schema.String),
	}),
	message: PlanGraphMessage,
	events: PlanGraphEvents,
	reads: {
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
		settings: { provider: Settings, select: (_model, props) => props.gameId },
		room: { provider: Rooms, select: (_model, props) => props.gameId },
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
		plan: {
			query: GetPlan,
			args: ({ props, reads }) =>
				planArgs(props.gameId, reads.saved, props.inProgress),
		},
		graph: {
			query: GetPlanGraph,
			args: ({ props, reads }) =>
				planArgs(props.gameId, reads.saved, props.inProgress),
		},
		layout: {
			query: LayoutGraph,
			args: ({ queries, reads, props, model }) =>
				AsyncResult.isSuccess(queries.graph)
					? {
							graph: layoutInput(
								graphFor(
									queries.graph.value,
									reads.saved,
									props.showFinished ?? false,
									model.collapsed
								)
							),
						}
					: undefined,
			onChange: () => PlanGraphMessage.LayoutChanged(),
		},
	},
}).make({
	init: ($) => ({
		camera: { x: 0, y: 0, scale: 1 },
		fitted: true,
		box: null,
		pointers: {},
		moved: 0,
		pressedNode: null,
		hovered: null,
		collapsed: $.props.initialCollapsed ?? [],
		layoutPositions: {},
		layoutAnchor: null,
		layoutGlide: false,
		selected: $.props.focus?.item ?? null,
		pending: $.props.focus?.item ?? null,
	}),
	onPropsChange: (props, previous) =>
		props.focus && props.focus.seq !== previous.focus?.seq
			? PlanGraphMessage.FocusedItem({ item: props.focus.item })
			: undefined,
	update: ($, message) => {
		const { camera, box } = $.model
		const showFinished = $.props.showFinished ?? false
		const layoutKey = () => {
			return AsyncResult.isSuccess($.queries.graph)
				? layoutInput(
						graphFor(
							$.queries.graph.value,
							$.reads.saved,
							showFinished,
							$.model.collapsed
						)
					)
				: null
		}
		const layoutReady = () =>
			AsyncResult.isSuccess($.queries.layout) &&
			Equal.equals($.queries.layout.value.graph, layoutKey())
		const laid = () =>
			layoutOf(
				$.queries.graph,
				$.queries.layout,
				$.reads.saved,
				showFinished,
				$.model.collapsed
			)
		const setCollapsed = (collapsed: ReadonlyArray<string>, item?: string) => {
			const anchor = item
				? laid()?.nodes.find(({ node }) => node.item === item)
				: undefined
			const current = layoutOf(
				$.queries.graph,
				$.queries.layout,
				$.reads.saved,
				showFinished,
				collapsed
			)
			return $.evolve({
				collapsed,
				layoutAnchor: anchor
					? { item: anchor.node.item, position: { x: anchor.x, y: anchor.y } }
					: null,
				layoutGlide: anchor !== undefined,
				fitted: anchor ? false : $.model.fitted,
				pending: null,
				hovered: null,
				selected:
					current && $.model.selected && graphItem(current, $.model.selected)
						? $.model.selected
						: null,
			}).emit(PlanGraphEvents.ChangedCollapsed({ items: collapsed }))
		}
		const zoomCentre = (factor: number) =>
			box
				? $.evolve({
						camera: zoomAround(camera, box.width / 2, box.height / 2, factor),
						layoutGlide: false,
						fitted: false,
					})
				: $.model
		return PlanGraphMessage.match(message, {
			ClickedToggleIngredients: ({ item }) =>
				setCollapsed(
					$.model.collapsed.includes(item)
						? $.model.collapsed.filter((entry) => entry !== item)
						: [...$.model.collapsed, item],
					item
				),
			ClickedExpandAll: () => setCollapsed([]),
			LayoutChanged: () => {
				const result = $.queries.layout
				const current = laid()
				if (
					!current ||
					!AsyncResult.isSuccess(result) ||
					!layoutReady() ||
					result.waiting
				)
					return $.model
				const layoutPositions = result.value.positions
				if (!box) return $.evolve({ layoutPositions })
				const selected = $.model.selected
				const position = selected && $.model.layoutPositions[selected]
				const anchor =
					$.model.layoutAnchor ??
					(!$.model.pending && selected && position
						? { item: selected, position }
						: null)
				const node = anchor && graphItem(current, anchor.item)
				if (anchor && node)
					return $.evolve({
						camera: {
							...camera,
							x: camera.x + (anchor.position.x - node.x) * camera.scale,
							y: camera.y + (anchor.position.y - node.y) * camera.scale,
						},
						layoutPositions,
						layoutAnchor: null,
						layoutGlide: Object.keys($.model.pointers).length === 0,
						fitted: false,
					})
				if (Object.keys($.model.pointers).length > 0)
					return $.evolve({ layoutPositions, layoutAnchor: null })
				const centred = $.model.pending
					? centreOn(box, current, $.model.pending, camera)
					: undefined
				return centred
					? $.evolve({
							camera: centred,
							fitted: false,
							pending: null,
							layoutPositions,
							layoutAnchor: null,
						})
					: $.model.fitted
						? $.evolve({
								camera: fitCamera(box, current),
								layoutPositions,
								layoutAnchor: null,
							})
						: $.evolve({ layoutPositions, layoutAnchor: null })
			},
			Resized: ({ box }) => {
				const current = laid()
				const centred =
					$.model.pending && current && layoutReady()
						? centreOn(box, current, $.model.pending, camera)
						: undefined
				return centred
					? $.evolve({ box, camera: centred, fitted: false, pending: null })
					: $.evolve({
							box,
							camera: (camera) =>
								$.model.fitted && current && layoutReady()
									? fitCamera(box, current)
									: camera,
						})
			},
			FocusedItem: ({ item: requested }) => {
				const visible = laid()
				const collapsed =
					visible && !graphItem(visible, requested) ? [] : $.model.collapsed
				const current = layoutOf(
					$.queries.graph,
					$.queries.layout,
					$.reads.saved,
					showFinished,
					collapsed
				)
				// A group is shown as junctions; focus the first one.
				const item = current
					? (graphItem(current, requested)?.node.item ?? requested)
					: requested
				const centred =
					box && current && collapsed === $.model.collapsed && layoutReady()
						? centreOn(box, current, item, camera)
						: undefined
				const next = centred
					? $.evolve({
							collapsed,
							layoutAnchor: null,
							layoutGlide: false,
							selected: item,
							camera: centred,
							fitted: false,
						})
					: $.evolve({
							collapsed,
							layoutAnchor: null,
							layoutGlide: false,
							selected: item,
							pending: item,
						})
				return collapsed !== $.model.collapsed
					? next.emit(PlanGraphEvents.ChangedCollapsed({ items: collapsed }))
					: next
			},
			Wheeled: ({ x, y, deltaY, pinch }) =>
				box
					? $.evolve({
							camera: zoomAround(
								camera,
								x - box.left,
								y - box.top,
								Math.exp(-deltaY * (pinch ? 0.01 : 0.0015))
							),
							layoutGlide: false,
							fitted: false,
						})
					: $.model,
			// A mouse has one pointer, so a press drops any pointer whose release
			// was missed. Touches add up, so two fingers pinch.
			PressedGraph: ({ pointerId, x, y, touch, item }) => {
				const held = touch ? $.model.pointers : {}
				const single = Object.keys(held).length === 0
				return $.evolve({
					pointers: { ...held, [pointerId]: { x, y } },
					layoutGlide: false,
					moved: single ? 0 : CLICK_SLOP,
					pressedNode: single ? item : null,
				})
			},
			MovedPointer: ({ pointerId, x, y }) => {
				const previous = $.model.pointers[pointerId]
				if (!previous || !box) return $.model
				const pointers = { ...$.model.pointers, [pointerId]: { x, y } }
				const other = Object.entries($.model.pointers).find(
					([id]) => id !== String(pointerId)
				)?.[1]
				const moved = $.model.moved + Math.hypot(x - previous.x, y - previous.y)
				let next: Camera
				if (other) {
					// Two fingers: scale by the change in their distance around
					// their midpoint, and pan by the midpoint's movement.
					const before = Math.hypot(previous.x - other.x, previous.y - other.y)
					const after = Math.hypot(x - other.x, y - other.y)
					const midX = (x + other.x) / 2 - box.left
					const midY = (y + other.y) / 2 - box.top
					const zoomed = zoomAround(
						camera,
						midX,
						midY,
						before > 0 ? after / before : 1
					)
					next = {
						...zoomed,
						x: zoomed.x + (x - previous.x) / 2,
						y: zoomed.y + (y - previous.y) / 2,
					}
				} else {
					next = {
						...camera,
						x: camera.x + x - previous.x,
						y: camera.y + y - previous.y,
					}
				}
				return $.evolve({
					pointers,
					moved,
					...(moved >= CLICK_SLOP ? { camera: next, fitted: false } : {}),
				})
			},
			ReleasedPointer: ({ pointerId }) => {
				if (!$.model.pointers[pointerId]) return $.model
				const { [pointerId]: _, ...pointers } = $.model.pointers
				const click =
					Object.keys(pointers).length === 0 && $.model.moved < CLICK_SLOP
				return $.evolve({
					pointers,
					pressedNode: null,
					...(click ? { selected: $.model.pressedNode } : {}),
				})
			},
			CancelledPointer: ({ pointerId }) => {
				const { [pointerId]: _, ...pointers } = $.model.pointers
				return $.evolve({
					pointers,
					pressedNode: null,
					moved: CLICK_SLOP,
				})
			},
			HoveredNode: ({ item }) => $.evolve({ hovered: item }),
			LeftNode: ({ item }) =>
				$.model.hovered === item ? $.evolve({ hovered: null }) : $.model,
			PressedNodeKey: ({ item, key }) =>
				key === 'Escape'
					? $.evolve({ selected: null })
					: $.evolve({ selected: item }),
			ClickedZoomIn: () => zoomCentre(1.25),
			ClickedZoomOut: () => zoomCentre(0.8),
			ClickedFit: () => {
				const current = laid()
				return box && current
					? $.evolve({
							camera: fitCamera(box, current),
							fitted: true,
							layoutAnchor: null,
						})
					: $.model
			},
			ClickedClosePanel: () => $.evolve({ selected: null }),
			RecordedCraft: ({ item, qty, change }) =>
				$.emit(PlanGraphEvents.RequestedRecord({ item, qty, change })),
			UpdatedOwned: ({ item, value }) =>
				$.emit(PlanGraphEvents.RequestedOwned({ item, value })),
			ClickedGatherInstead: ({ item }) =>
				$.emit(PlanGraphEvents.RequestedGatherInstead({ item })),
			ClickedCraft: ({ item }) =>
				$.emit(PlanGraphEvents.RequestedCraft({ item })),
			PickedRecipe: ({ item, recipeId }) =>
				$.emit(PlanGraphEvents.RequestedRecipe({ item, recipeId })),
			PickedIngredient: ({ group, item }) =>
				$.evolve({
					selected: laid()?.nodes.find(
						({ node }) => node.item === $.model.selected
					)?.node.alternative
						? null
						: $.model.selected,
					hovered: null,
				}).emit(PlanGraphEvents.RequestedIngredient({ group, item })),
			ClickedSeeUses: ({ item }) =>
				$.emit(PlanGraphEvents.RequestedUses({ item })),
			ClickedShowFinished: () =>
				$.emit(PlanGraphEvents.RequestedShowFinished({ show: !showFinished })),
			ClickedClearTargets: () =>
				$.emit(PlanGraphEvents.RequestedClearTargets()),
		})
	},
	view: (h, model) => {
		const game = h.queries.game
		const planned = h.queries.plan
		const graphed = h.queries.graph
		if (
			!AsyncResult.isSuccess(game) ||
			!AsyncResult.isSuccess(planned) ||
			!AsyncResult.isSuccess(graphed)
		)
			return h.div.class('flex-1')
		if (!AsyncResult.isSuccess(h.queries.layout))
			return h.div
				.class('grid flex-1 place-items-center text-sm text-muted-foreground')
				.attr('role', 'status')
				.children(
					AsyncResult.isFailure(h.queries.layout)
						? 'Graph layout unavailable. Reload to try again.'
						: 'Arranging crafting graph…'
				)
		const nameOf = (item: string) => itemName(game.value, rootItem(item))
		const catalog = catalogFor(game.value)
		const showFinished = h.props.showFinished ?? false
		const full = fullGraphFor(graphed.value, h.reads.saved)
		const shown = graphFor(graphed.value, h.reads.saved, showFinished)
		const plan = graphFor(
			graphed.value,
			h.reads.saved,
			showFinished,
			model.collapsed
		)
		const visible = new Set(plan.nodes.map((node) => node.item))
		// Count and offer only what expanding would show: finished items
		// stay folded until Show finished.
		const collapsible = new Set(shown.edges.map((edge) => edge.to))
		const hidden = new Map(
			model.collapsed.map((item) => [
				item,
				[...ingredientNodes(shown, [item], new Set())].filter(
					(ingredient) => !visible.has(ingredient)
				).length,
			])
		)
		const itemKind = kindsFor(catalog, planned.value, h.reads.saved.targets)
		const kindOf = (item: string) => itemKind(rootItem(item))
		const laid = layoutOf(
			graphed,
			h.queries.layout,
			h.reads.saved,
			showFinished,
			model.collapsed
		)!
		// Hidden cards stay drawn, invisible, on the nearest shown card they
		// feed: finishing an item or collapsing a branch shrinks the cards into
		// it, and Undo or Expand grows them back out.
		const placed = new Map(laid.nodes.map((entry) => [entry.node.item, entry]))
		const anchorOf = (item: string) => {
			const seen = new Set([item])
			for (const queue = [item]; queue.length > 0;) {
				const current = queue.shift()!
				for (const edge of full.plan.edges)
					if (edge.from === current && !seen.has(edge.to)) {
						const anchor = placed.get(edge.to)
						if (anchor) return anchor
						seen.add(edge.to)
						queue.push(edge.to)
					}
			}
			return undefined
		}
		const folded = full.plan.nodes.flatMap((node) => {
			const anchor = placed.has(node.item) ? undefined : anchorOf(node.item)
			return anchor ? [{ node, x: anchor.x, y: anchor.y, folded: true }] : []
		})
		const cards = [
			...folded,
			...laid.nodes.map((entry) => ({ ...entry, folded: false })),
		]
		const finishedCount = full.plan.nodes.filter(
			(node) =>
				full.finished.items.has(node.item) && !node.spare && !node.choice
		).length
		const complete = full.plan.nodes.every(
			(node) =>
				!h.props.targets.includes(keyItem(node.item)) ||
				(node.needed > 0 &&
					node.fromInventory >= node.needed &&
					!h.props.collections?.[keyItem(node.item)])
		)
		// Connections fade back in once the cards finish moving, whenever the
		// set of cards or connections changes.
		const shape = `${laid.nodes.map(({ node }) => node.item).join('\u0001')}\u0002${laid.edges.map((edge) => `${edge.from}\u0003${edge.to}`).join('\u0001')}`
		const routing = h.queries.layout.waiting
		const targets = new Set<string>(h.props.targets)
		const focus = model.hovered ?? model.selected
		const chain = focus ? supplyChain(plan, focus) : undefined
		const dimmed = (item: string) => chain !== undefined && !chain.has(item)
		const selected = model.selected
			? graphItem(laid, model.selected)?.node
			: undefined
		const dragging =
			Object.keys(model.pointers).length > 0 && model.moved >= CLICK_SLOP
		const { x, y, scale } = model.camera

		const canvas = h.div
			.class('relative min-h-0 flex-1 overflow-hidden')
			.onMount(
				TrackViewport().pipe(
					Mount.map((report) =>
						report._tag === 'Resized'
							? PlanGraphMessage.Resized({
									box: {
										left: report.left,
										top: report.top,
										width: report.width,
										height: report.height,
									},
								})
							: PlanGraphMessage.Wheeled({
									x: report.x,
									y: report.y,
									deltaY: report.deltaY,
									pinch: report.pinch,
								})
					)
				)
			)
			.children(
				h.svg
					.attrs({
						role: 'img',
						'aria-busy': routing ? 'true' : 'false',
						'aria-label': `Crafting graph with ${laid.nodes.length} items. Drag to pan, scroll to zoom, click an item to edit.`,
					})
					.class(
						'absolute inset-0 size-full touch-none select-none',
						dragging ? 'cursor-grabbing' : 'cursor-grab',
						// Before the first measurement the camera isn't fitted yet.
						model.box === null && 'invisible'
					)
					.on(
						'pointerdown',
						({ pointerId, x, y, button, pointerType }) =>
							button === 0
								? PlanGraphMessage.PressedGraph({
										pointerId,
										x,
										y,
										touch: pointerType === 'touch',
										item: null,
									})
								: undefined,
						{ capturePointer: true }
					)
					.on('pointermove', ({ pointerId, x, y }) =>
						model.pointers[pointerId]
							? PlanGraphMessage.MovedPointer({ pointerId, x, y })
							: undefined
					)
					.on('pointerup', ({ pointerId }) =>
						PlanGraphMessage.ReleasedPointer({ pointerId })
					)
					.on('pointercancel', ({ pointerId }) =>
						PlanGraphMessage.CancelledPointer({ pointerId })
					)
					.children(
						h.defs.children(
							h.marker
								.attrs({
									id: 'arrow',
									// Lucide's 24px grid; the chevron's tip sits at (15, 12).
									viewBox: '0 0 24 24',
									refX: '15',
									refY: '12',
									markerUnits: 'userSpaceOnUse',
									markerWidth: '18',
									markerHeight: '18',
									orient: 'auto',
								})
								.children(
									Icon(ChevronRight).attrs({
										width: '24',
										height: '24',
										stroke: 'context-stroke',
										'stroke-width': '2',
									})
								)
						),
						h.g
							.attr('transform', `translate(${x} ${y}) scale(${scale})`)
							// Refitting follows the cards; the user's pans and zooms don't wait.
							.class(
								(model.fitted || model.layoutGlide) &&
									Object.keys(model.pointers).length === 0 &&
									'graph-camera-glide'
							)
							.children(
								h.g
									.key(shape)
									.class('graph-edges')
									.children(
										laid.edges.map((edge) => {
											const mid = edge.label
											const label = edge.note ?? formatQty(edge.qty)
											// SVG text can't be measured before render; ~6.5px per 11px glyph.
											const labelWidth = label.length * 6.5 + 10
											const lit =
												chain !== undefined &&
												chain.has(edge.from) &&
												chain.has(edge.to)
											return h.g
												.attr(
													'opacity',
													chain === undefined || lit ? '1' : '0.15'
												)
												.children(
													h.path.attrs({
														d: roundedPath(edge.points),
														fill: 'none',
														stroke: lit
															? 'var(--color-ember)'
															: 'color-mix(in oklab, var(--foreground) 35%, transparent)',
														'stroke-width': lit ? '2' : '1.5',
														'stroke-dasharray': edge.qty > 0 ? 'none' : '4 4',
														'marker-end': 'url(#arrow)',
													}),
													mid &&
														(edge.qty > 0 || edge.note) &&
														h.g.children(
															h.rect.attrs({
																x: String(mid.x - labelWidth / 2),
																y: String(mid.y - 8),
																width: String(labelWidth),
																height: '16',
																rx: '5',
																fill: 'var(--surface-3)',
																stroke: lit
																	? 'var(--color-ember)'
																	: 'color-mix(in oklab, var(--foreground) 20%, transparent)',
																'stroke-width': '1',
															}),
															h.svgText
																.attrs({
																	x: String(mid.x),
																	y: String(mid.y),
																	'text-anchor': 'middle',
																	'dominant-baseline': 'central',
																	'font-size': '11',
																	fill: lit
																		? 'var(--foreground)'
																		: 'var(--muted-foreground)',
																})
																.children(label)
														)
												)
										})
									),
								h.g.children(
									cards.map(({ node, x, y, folded }) => {
										const isSelected = node.item === selected?.item
										const canCollapse = collapsible.has(node.item)
										const owned = node.inventoryUsed
											? node.fromInventory
											: (h.reads.saved.inventory[
													keyItem(node.alternative?.item ?? node.item)
												] ?? 0)
										const activity = h.props.activities?.[keyItem(node.item)]
										const collection =
											h.props.collections?.[
												node.choice?.group ?? keyItem(node.item)
											]
										const done =
											!node.spare &&
											!node.alternative &&
											(isDone(owned, node.needed) || node.needed === 0)
										const count = node.spare
											? owned > 0
												? formatQty(owned)
												: ''
											: node.needed === 0
												? ''
												: owned > 0
													? `${formatQty(owned)} / ${formatQty(node.needed)}`
													: formatQty(node.needed)
										const stroke = isSelected
											? 'var(--foreground)'
											: collection && !collection.queued
												? 'var(--color-ember)'
												: done
													? 'var(--color-moss)'
													: node.choice || targets.has(node.item)
														? 'var(--color-ember)'
														: `color-mix(in oklch, ${kindColor(kindOf(node.item))} 45%, transparent)`
										return (
											h.g
												.key(node.item)
												.style({ translate: `${x}px ${y}px` })
												.attrs(
													folded
														? { 'aria-hidden': 'true' }
														: {
																role: 'button',
																tabindex: '0',
																'aria-label': `${nameOf(node.item)}${node.choice ? ` for ${node.choice.consumers.map(nameOf).join(', ')}` : ''}, ${node.spare ? `${formatQty(owned)} owned` : `${formatQty(node.needed)} needed`}. ${done ? 'Done. ' : ''}${subtitle(node, catalog)}${activity ? `. ${activity.label}` : ''}${collection ? `. ${collection.label}` : ''}`,
																'aria-pressed': isSelected ? 'true' : 'false',
																'aria-description': `Press Enter to edit.${activity ? ` ${activity.detail}` : ''}${collection ? ` ${collection.detail}` : ''}`,
															}
												)
												.class(
													'graph-node outline-none focus-visible:[&>rect]:stroke-foreground focus-visible:[&>rect]:stroke-2',
													folded
														? 'graph-node-folded'
														: dimmed(node.item) && 'graph-node-dimmed',
													dragging ? 'cursor-grabbing' : 'cursor-pointer'
												)
												// A node's handler takes the press, so the graph's doesn't run:
												// a drag pans the canvas; a click opens this card.
												.on(
													'pointerdown',
													({ pointerId, x, y, button, pointerType }) =>
														button === 0
															? PlanGraphMessage.PressedGraph({
																	pointerId,
																	x,
																	y,
																	touch: pointerType === 'touch',
																	item: node.item,
																})
															: undefined,
													{ capturePointer: true }
												)
												.on(
													'pointerenter',
													PlanGraphMessage.HoveredNode({ item: node.item })
												)
												.on(
													'pointerleave',
													PlanGraphMessage.LeftNode({ item: node.item })
												)
												.on(
													'keydown',
													({ key }) =>
														key === 'Enter' || key === ' ' || key === 'Escape'
															? PlanGraphMessage.PressedNodeKey({
																	item: node.item,
																	key,
																})
															: undefined,
													{ preventDefault: true }
												)
												.children(
													h.rect.attrs({
														width: String(WIDTH),
														height: String(HEIGHT),
														rx: '8',
														fill: done
															? 'color-mix(in oklch, var(--color-moss) 12%, var(--surface-3))'
															: isSelected
																? 'var(--surface-5)'
																: 'var(--surface-3)',
														stroke,
														'stroke-width': isSelected ? '2' : '1',
														'stroke-dasharray': node.choice ? '5 4' : 'none',
													}),
													h.svgText
														.attrs({
															x: '12',
															y: '26',
															'font-size': '13',
															fill: kindColor(kindOf(node.item)),
														})
														.children(
															truncate(
																nameOf(node.item),
																(count.length > 5 ? 19 : 24) -
																	(canCollapse ? 6 : 0)
															)
														),
													h.svgText
														.attrs({
															x: String(WIDTH - (canCollapse ? 52 : 12)),
															y: '26',
															'text-anchor': 'end',
															'font-size': '13',
															'font-weight': '600',
															fill: 'var(--foreground)',
														})
														.children(count),
													owned > 0 &&
														node.needed > 0 &&
														!done &&
														h.rect.attrs({
															x: '12',
															y: String(HEIGHT - 9),
															width: String(
																(WIDTH - (canCollapse ? 64 : 24)) *
																	Math.min(owned / node.needed, 1)
															),
															height: '3',
															rx: '1.5',
															fill: 'var(--color-ember)',
														}),
													activity || collection
														? h.foreignObject
																.attrs({
																	x: '12',
																	y: '52',
																	width: String(
																		WIDTH - (canCollapse ? 64 : 24)
																	),
																	height: '18',
																})
																.class('pointer-events-none')
																.children(
																	activity
																		? ActivityBar(
																				h,
																				nameOf(node.item),
																				collection
																					? {
																							...activity,
																							label: `${activity.label} · ${collection.label}`,
																							detail: `${activity.detail}. ${collection.detail}`,
																						}
																					: activity,
																				true
																			)
																		: CollectionWarning(
																				h,
																				nameOf(node.item),
																				collection,
																				true
																			)
																)
														: null,
													[
														done &&
															Icon(Check)
																.attrs({
																	x: '12',
																	y: '37',
																	width: '12',
																	height: '12',
																	'stroke-width': '2',
																})
																.style({ color: 'var(--color-moss)' }),
														h.svgText
															.attrs({
																x: done ? '28' : '12',
																y: '46',
																'font-size': '11',
																fill: done
																	? 'var(--color-moss)'
																	: 'var(--muted-foreground)',
															})
															.children(
																truncate(
																	`${done ? 'Done · ' : ''}${subtitle(node, catalog)}`,
																	(canCollapse ? 26 : 34) - (done ? 3 : 0)
																)
															),
													]
												)
										)
									})
								),
								h.g.children(
									cards
										.filter(({ node }) => collapsible.has(node.item))
										.map(({ node, x, y, folded }) => {
											const collapsed = model.collapsed.includes(node.item)
											const label = `${collapsed ? 'Expand' : 'Collapse'} ingredients for ${nameOf(node.item)}${node.choice ? ` for ${node.choice.consumers.map(nameOf).join(', ')}` : ''}`
											const count = hidden.get(node.item) ?? 0
											// Moves and folds with its card, drawn above every card.
											return h.g
												.key(node.item)
												.style({ translate: `${x}px ${y}px` })
												.attrs(folded ? { 'aria-hidden': 'true' } : {})
												.class(
													'graph-node',
													folded
														? 'graph-node-folded'
														: dimmed(node.item) && 'graph-node-dimmed'
												)
												.children(
													h.foreignObject
														.attrs({
															x: String(WIDTH - 46),
															y: '10',
															width: '44',
															height: '44',
														})
														.children(
															h.button
																.attrs({
																	type: 'button',
																	'aria-label': label,
																	'aria-expanded': collapsed ? 'false' : 'true',
																	title: `${label}${count ? ` (${count} hidden items)` : ''}`,
																	...(folded ? { tabindex: '-1' } : {}),
																})
																.class(
																	'grid size-11 cursor-pointer place-items-center rounded-md text-xs tabular-nums text-muted-foreground hover:bg-hover hover:text-foreground active:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ember'
																)
																// Consume the press without starting the canvas pan gesture.
																.on('pointerdown', () => undefined)
																.on(
																	'click',
																	PlanGraphMessage.ClickedToggleIngredients({
																		item: node.item,
																	})
																)
																.children(
																	h.span
																		.class(
																			'grid min-h-6 min-w-6 place-items-center rounded border border-border bg-surface-4 px-1'
																		)
																		.children(
																			collapsed
																				? count
																					? `+${count}`
																					: Icon(Plus, {
																							className: 'size-3.5',
																						})
																				: Icon(Minus, { className: 'size-3.5' })
																		)
																)
														)
												)
										})
								)
							)
					),
				complete &&
					h.div
						.attr('role', 'status')
						.class(
							'graph-complete absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-moss/50 bg-surface-3 py-1.5 pr-1.5 pl-4 text-sm shadow-xl'
						)
						.children(
							h.span
								.class('inline-flex items-center gap-1.5 text-moss')
								.children(
									Icon(Check, { className: 'size-4' }),
									'Plan complete'
								),
							Button(
								h,
								'Clear targets',
								PlanGraphMessage.ClickedClearTargets(),
								'ghost'
							)
						),
				selected &&
					NodePanel(
						h,
						selected,
						full.plan,
						catalog,
						h.reads.saved,
						h.reads.settings.productionSpeed,
						game.value,
						kindOf,
						(h.props.inventoryReadOnly ?? false) ||
							h.reads.room.liveSync ||
							(h.reads.room.id !== null && h.reads.room.status !== 'connected'),
						h.props.activities?.[keyItem(selected.item)],
						h.props.collections?.[
							selected.choice?.group ?? keyItem(selected.item)
						]
					)
			)
		return h.div.class('flex min-h-0 flex-1 flex-col').children(
			canvas,
			h.div
				.class(
					'flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border px-3 py-2'
				)
				.children(
					h.div
						.class(
							'flex overflow-hidden rounded-md border border-border bg-surface-3'
						)
						.children(
							ZoomButton(h, Plus, 'Zoom in', PlanGraphMessage.ClickedZoomIn()),
							ZoomButton(
								h,
								Minus,
								'Zoom out',
								PlanGraphMessage.ClickedZoomOut()
							),
							ZoomButton(
								h,
								Maximize,
								'Fit to view',
								PlanGraphMessage.ClickedFit()
							)
						),
					h.span
						.attr('role', 'status')
						.class('min-w-0 text-xs text-muted-foreground')
						.children(
							routing
								? 'Arranging crafting graph…'
								: 'Drag to pan · Click an item to edit'
						),
					h.div.class('flex shrink-0 flex-wrap items-center').children(
						h.button
							.attrs({ type: 'button' })
							.disabled(shown.nodes.length === plan.nodes.length)
							.class(
								'min-h-11 shrink-0 cursor-pointer rounded-md px-3 text-xs text-muted-foreground hover:bg-hover hover:text-foreground active:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember disabled:cursor-default disabled:text-muted-foreground disabled:hover:bg-transparent'
							)
							.on('click', PlanGraphMessage.ClickedExpandAll())
							.children('Expand all'),
						finishedCount > 0 &&
							h.button
								.attrs({
									type: 'button',
									'aria-pressed': showFinished ? 'true' : 'false',
									title: showFinished
										? 'Fold finished items into what they made'
										: 'Show items with nothing more needed',
								})
								.class(
									'min-h-11 shrink-0 cursor-pointer rounded-md px-3 text-xs text-muted-foreground tabular-nums hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember aria-pressed:text-foreground'
								)
								.on('click', PlanGraphMessage.ClickedShowFinished())
								.children(`Show finished (${finishedCount})`)
					)
				)
		)
	},
})

function ZoomButton<M>(
	h: Html.H<M>,
	icon: IconNode,
	label: string,
	message: M
) {
	return h.button
		.attrs({ type: 'button', 'aria-label': label, title: label })
		.on('click', message)
		.class(
			'grid size-11 cursor-pointer place-items-center border-r border-border text-sm text-muted-foreground last:border-0 hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ember'
		)
		.children(Icon<M>(icon, { className: 'size-4' }))
}

type PlanGraphMessage = typeof PlanGraphMessage.Type

/** Edits one item: owned count, recipe, and whether to craft or gather it. */
function NodePanel<M extends PlanGraphMessage>(
	h: Html.H<M>,
	node: GraphNode,
	plan: GraphPlan,
	catalog: Catalog,
	saved: SavedPlan,
	speed: number,
	game: GameData,
	kindOf: (item: string) => ItemKind,
	inventoryReadOnly: boolean,
	activity: CraftingActivity | undefined,
	collection: CollectionNotice | undefined
) {
	const message = (value: PlanGraphMessage) => value as M
	const alternative = node.alternative
	if (alternative) {
		const name = itemName(game, rootItem(alternative.item))
		return h.div
			.attrs({ role: 'dialog', 'aria-label': name })
			.on('keydown', ({ key }) =>
				key === 'Escape'
					? message(PlanGraphMessage.ClickedClosePanel())
					: undefined
			)
			.class(
				'absolute top-3 right-3 flex w-72 max-w-[calc(100%-1.5rem)] flex-col gap-3 rounded-lg border border-border bg-surface-3 p-4 shadow-xl'
			)
			.children(
				h.div.class('flex items-start justify-between gap-2').children(
					h.h3
						.class('text-sm font-semibold', kindClass(kindOf(node.item)))
						.children(name),
					h.button
						.attrs({ type: 'button', 'aria-label': 'Close' })
						.on('click', message(PlanGraphMessage.ClickedClosePanel()))
						.class(
							'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
						)
						.children(Icon(X, { className: 'size-4' }))
				),
				h.p
					.class('text-xs text-muted-foreground')
					.children(
						`${formatQty(node.needed)} if selected · ${subtitle(node, catalog)}`
					),
				h.p
					.class('text-xs text-muted-foreground')
					.children(
						`Recipe preview for ${itemName(game, alternative.option)}. Not included in required materials until selected.`
					),
				Button(
					h,
					`Use for ${itemName(game, alternative.group)}`,
					message(
						PlanGraphMessage.PickedIngredient({
							group: alternative.group,
							item: alternative.option,
						})
					)
				)
			)
	}
	const choice = node.choice
	const item = keyItem(node.item)
	const name = itemName(game, choice?.group ?? item)
	const owned = node.inventoryUsed
		? node.fromInventory
		: (saved.inventory[item] ?? 0)
	const group = choice ? undefined : game.ingredientGroups?.[item]
	const members = groupMembers(group)
	const duration = stepDuration(node, speed)
	const options = catalog.recipes.get(item) ?? []
	const craftable = (choice?.options ?? []).filter((option) =>
		catalog.recipes.has(option.item)
	)
	const alternativeGroups = node.spare
		? [
				...new Set(
					plan.nodes.flatMap((junction) =>
						junction.choice?.options.some((option) => option.item === node.item)
							? [junction.choice.group]
							: []
					)
				),
			]
		: []
	return h.div
		.attrs({ role: 'dialog', 'aria-label': name })
		.on('keydown', ({ key }) =>
			key === 'Escape'
				? message(PlanGraphMessage.ClickedClosePanel())
				: undefined
		)
		.class(
			'absolute top-3 right-3 flex w-72 max-w-[calc(100%-1.5rem)] flex-col gap-3 rounded-lg border border-border bg-surface-3 p-4 shadow-xl'
		)
		.children(
			h.div.class('flex items-start justify-between gap-2').children(
				h.div.children(
					h.h3
						.class('text-sm font-semibold', kindClass(kindOf(node.item)))
						.children(name),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							`${formatQty(node.needed)} needed${choice ? ` for ${choice.consumers.map((item) => itemName(game, item)).join(', ')}` : ''} · ${subtitle(node, catalog)}`
						)
				),
				h.button
					.attrs({ type: 'button', 'aria-label': 'Close' })
					.on('click', message(PlanGraphMessage.ClickedClosePanel()))
					.class(
						'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
					)
					.children(Icon(X, { className: 'size-4' }))
			),
			Progress(h, owned, node.needed),
			(node.fromInProgress ?? 0) > 0 &&
				h.p
					.class('text-xs text-muted-foreground')
					.children(
						`${formatQty(node.fromInProgress!)} already in progress. Not included in owned inventory.`
					),
			ActivityBar(h, name, activity),
			CollectionWarning(h, name, collection),
			node.recipe &&
				RecordCraft(h, {
					key: `record-${node.item}`,
					props: {
						gameId: game.id,
						item,
						cancellable: false,
						disabled: inventoryReadOnly,
					},
					onEmit: {
						Recorded: ({ item, qty, change }) =>
							message(PlanGraphMessage.RecordedCraft({ item, qty, change })),
						Cancelled: () => undefined,
					},
				}),
			Duration.isPositive(duration) &&
				h.p
					.class('flex items-center gap-1 text-xs text-ember')
					.children(
						Icon(Timer, { className: 'size-3.5' }),
						formatCraftTime(duration)
					),
			choice && ChoiceDetails(h, node, choice, game, saved, inventoryReadOnly),
			choice &&
				craftable.length > 1 &&
				h.div
					.class('flex flex-col gap-1 text-xs text-muted-foreground')
					.children(
						'Craft with',
						Select(h, {
							key: `ingredient-${choice.group}`,
							props: {
								label: `Ingredient to craft for ${name}`,
								value: saved.ingredientChoice?.[choice.group] ?? '',
								size: 'compact',
								items: [
									{ value: '', label: 'Automatic' },
									...craftable.map((option) => ({
										value: option.item,
										label: itemName(game, option.item),
									})),
								],
							},
							onPick: (item) =>
								message(
									PlanGraphMessage.PickedIngredient({
										group: choice.group,
										// '' is the Automatic option.
										item: item === '' ? '' : ItemId.make(item),
									})
								),
						}),
						h.p.children('Uses owned items first. Crafts only the shortfall.')
					),
			group &&
				h.div.class('flex flex-col gap-2').children(
					plan.nodes.flatMap(
						(consumer) =>
							consumer.recipe?.inputs
								.filter(
									(input) => input.item === node.item && group.mode !== 'units'
								)
								.map((input) =>
									h.p.class('text-xs text-muted-foreground').children(
										`${itemName(game, keyItem(consumer.item))}: ${ingredientOptions(
											input,
											game.ingredientGroups
										)
											.map(
												(alternative) =>
													`${formatQty(alternative.qty)} ${itemName(game, alternative.item)}`
											)
											.join(' or ')} per craft.`
									)
								) ?? []
					),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							'Covered by: ',
							node.inventoryUsed
								?.map(
									(stock) =>
										`${formatQty(stock.qty)} ${itemName(game, stock.item)}`
								)
								.join(', ') || 'no stock yet',
							'. Specific item requirements are reserved first.'
						),
					h.div.class('flex max-h-48 flex-col gap-2 overflow-y-auto').children(
						members.map((item) =>
							h.label
								.class(
									'flex items-center justify-between gap-2 text-xs text-muted-foreground'
								)
								.children(
									itemName(game, item),
									QtyInput(h, {
										label: `${itemName(game, item)} owned`,
										value: saved.inventory[item] ?? 0,
										disabled: inventoryReadOnly,
										onInput: (value) =>
											message(PlanGraphMessage.UpdatedOwned({ item, value })),
									})
								)
						)
					)
				),
			!choice &&
				(!group || (saved.inventory[item] ?? 0) > 0) &&
				h.label
					.class(
						'flex items-center justify-between gap-2 text-xs text-muted-foreground'
					)
					.children(
						'Have',
						QtyInput(h, {
							label: `${name} owned`,
							value: saved.inventory[item] ?? 0,
							disabled: inventoryReadOnly,
							onInput: (value) =>
								message(PlanGraphMessage.UpdatedOwned({ item, value })),
						})
					),
			node.recipe &&
				options.length > 1 &&
				h.div
					.class('flex flex-col gap-1 text-xs text-muted-foreground')
					.children(
						'Recipe',
						Select(h, {
							key: `recipe-${node.item}`,
							props: {
								label: `Recipe for ${name}`,
								value: node.recipe.id,
								size: 'compact',
								items: options.map((option) => ({
									value: option.id,
									label: recipeLabel(option),
								})),
							},
							onPick: (recipeId) =>
								message(
									PlanGraphMessage.PickedRecipe({
										item,
										recipeId: RecipeId.make(recipeId),
									})
								),
						})
					),
			node.recipe
				? Button(
						h,
						'Gather instead',
						message(PlanGraphMessage.ClickedGatherInstead({ item }))
					)
				: !node.spare &&
						catalog.recipes.has(item) &&
						Button(
							h,
							'Craft instead',
							message(PlanGraphMessage.ClickedCraft({ item }))
						),
			catalog.recipes.has(item) &&
				alternativeGroups.map((group) =>
					Button(
						h,
						`Use for ${itemName(game, group)}`,
						message(PlanGraphMessage.PickedIngredient({ group, item }))
					)
				),
			Button(
				h,
				'See what it makes',
				message(
					PlanGraphMessage.ClickedSeeUses({ item: choice?.group ?? item })
				)
			)
		)
}

/** A group's options, their combined use, and the shortfall. */
function ChoiceDetails<M extends PlanGraphMessage>(
	h: Html.H<M>,
	node: GraphNode,
	choice: Choice,
	game: GameData,
	saved: SavedPlan,
	inventoryReadOnly: boolean
) {
	const name = (item: ItemId) => itemName(game, item)
	const used = (item: ItemId) =>
		node.inventoryUsed?.find((stock) => stock.item === item)?.qty ?? 0
	return h.div
		.class('flex flex-col gap-2 text-xs text-muted-foreground')
		.children(
			h.p.children(
				choice.mode === 'units'
					? 'Any mix of these items, one per unit.'
					: `${formatQty(choice.perBatch)} per craft, ${formatQty(choice.batches)} ${choice.batches === 1 ? 'craft' : 'crafts'}. Each craft uses one option.`
			),
			h.p.children(
				'Covered by: ',
				node.inventoryUsed
					?.map((stock) => `${formatQty(stock.qty)} ${name(stock.item)}`)
					.join(', ') || 'no stock yet',
				'. Specific item requirements are reserved first.'
			),
			h.div.class('flex max-h-48 flex-col gap-2 overflow-y-auto').children(
				choice.options.map((option) =>
					h.label.class('flex items-center justify-between gap-2').children(
						h.span
							.class('flex min-w-0 flex-col')
							.children(
								h.span.class('text-foreground').children(name(option.item)),
								[
									choice.mode !== 'units' &&
										`${formatQty(option.qty)} per craft`,
									used(option.item) > 0 &&
										`${formatQty(used(option.item))} used`,
								]
									.filter(Boolean)
									.join(' · ')
							),
						QtyInput(h, {
							label: `${name(option.item)} owned`,
							value: saved.inventory[option.item] ?? 0,
							disabled: inventoryReadOnly,
							onInput: (value) =>
								PlanGraphMessage.UpdatedOwned({
									item: option.item,
									value,
								}) as M,
						})
					)
				)
			),
			node.gather > 0 &&
				h.p
					.class('text-ember')
					.children(
						choice.mode === 'units'
							? `${formatQty(node.gather)} missing: any mix of the items above.`
							: `Each missing craft needs ${choice.options.map((option) => `${formatQty(option.qty)} ${name(option.item)}`).join(' or ')}.`
					)
		)
}
