import { groupMembers } from '#domain/ingredients'
import { IngredientChoice } from '#domain/planning/policy'
import { GameId, ItemId, itemName, RecipeId } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Rooms } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Equal, HashMap, Order, Schema, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Mount, UiSchema } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'
import {
	Check,
	ChevronRight,
	type IconNode,
	Maximize,
	Minus,
	Plus,
} from 'lucide'

import { Icon } from '../fluid/components/icons'
import { CollectionNotice, CollectionWarning } from './CollectionNotice.ts'
import { ActivityBar, CraftingActivity } from './CraftingActivity.ts'
import {
	Box,
	Camera,
	centreOn,
	dragCamera,
	fitCamera,
	zoomAround,
} from './graphCamera.ts'
import { NODE_HEIGHT, NODE_WIDTH, Point, roundedPath } from './graphGeometry.ts'
import {
	GetVisibleGraph,
	GraphEdge,
	GraphNode,
	type GraphPlan,
	ingredientNodes,
	keyItem,
	rootItem,
	type VisibleGraph,
	visibleItems,
	upgradeStart,
} from './graphPlan.ts'
import { EdgeLabel, GraphLayout, LayoutGraph } from './LayoutGraph.ts'
import {
	NodePanel,
	GroupMenu,
	nodePanelCases,
	RecipeMenu,
	RecipeMenuBox,
	RecipeSearch,
	subtitle,
} from './NodePanel.ts'
import { catalogFor, kindsFor, planArgs } from './plans.ts'
import { TrackViewport } from './TrackViewport.ts'
import { Button, formatQty, isDone, kindColor } from './ui.ts'

const WIDTH = NODE_WIDTH
const HEIGHT = NODE_HEIGHT
const PAD = 24
/** Movement in pixels under which a press counts as a click, not a drag. */
const CLICK_SLOP = 4

const Laid = Schema.Struct({
	width: Schema.Number,
	height: Schema.Number,
	nodes: Schema.Array(Schema.Struct({ node: GraphNode, ...Point.fields })),
	edges: Schema.Array(
		Schema.Struct({
			...GraphEdge.fields,
			points: Schema.Array(Point),
			label: Schema.optionalKey(Schema.NullOr(EdgeLabel)),
		})
	),
})
type Laid = typeof Laid.Type

/** Focus the open recipe menu's search box, or the menu when it has none. */
const focusMenu = (search: boolean) =>
	search
		? HtmlCommand.focus(RecipeSearch, () => Component.noop)
		: HtmlCommand.focus(RecipeMenuBox, () => Component.noop)

/** The recipe menu's spot: under its card's right edge, or above when the card is low. */
function menuPosition(
	card: { readonly x: number; readonly y: number },
	camera: Camera,
	box: Box
) {
	const MENU = { width: 300, height: 320, margin: 8 }
	const right = camera.x + (card.x + WIDTH) * camera.scale
	const top = camera.y + card.y * camera.scale
	const bottom = camera.y + (card.y + HEIGHT) * camera.scale
	const left = Math.max(
		MENU.margin,
		Math.min(right - MENU.width, box.width - MENU.width - MENU.margin)
	)
	const below = box.height - bottom - 6 - MENU.margin
	const above = top - 6 - MENU.margin
	return below >= MENU.height || below >= above
		? {
				left: `${left}px`,
				top: `${Math.max(MENU.margin, bottom + 6)}px`,
				maxHeight: `${Math.max(below, 160)}px`,
			}
		: {
				left: `${left}px`,
				bottom: `${box.height - top + 6}px`,
				maxHeight: `${above}px`,
			}
}

/** Keep the previous placement visible while a changed plan is being laid out. */
function layoutPlan(
	{ graph, layout }: VisibleGraph,
	result: GraphLayout
): Laid {
	const current = Equal.equals(result.graph, layout)
	const byItem = new Map(graph.nodes.map((node) => [node.item, node]))
	const byEdge = HashMap.fromIterable(
		graph.edges.map((edge) => [[edge.from, edge.to], edge] as const)
	)
	return {
		width: result.width,
		height: result.height,
		nodes: layout.nodes.map((item, i) => ({
			node: byItem.get(item)!,
			...(result.positions[item] ?? { x: PAD, y: PAD + i * (HEIGHT + 14) }),
		})),
		edges: layout.edges.map((edge, i) => ({
			...HashMap.getUnsafe(byEdge, [edge.from, edge.to]),
			points: current ? result.edges[i]!.points : [],
			label: current ? result.edges[i]!.label : null,
		})),
	}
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

/** A request to show an item; `seq` grows with each request. */
export const Focus = Schema.Struct({ item: Schema.String, seq: Schema.Number })

const PlanGraphMessage = UiSchema.TaggedEnum({
	...nodePanelCases,
	LayoutChanged: {},
	ClickedToggleIngredients: { item: Schema.String },
	/** `search` when the menu opens with a search box to focus. */
	ClickedRecipeChip: { item: Schema.String, search: Schema.Boolean },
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
	FocusedItem: { item: Schema.String },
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
	RequestedRecipeShare: {
		item: ItemId,
		recipeId: RecipeId,
		/** null removes the recipe; 0 keeps it unused. */
		crafts: Schema.NullOr(Schema.Number),
	},
	RequestedIngredient: { group: ItemId, item: IngredientChoice },
	RequestedIngredientShare: {
		group: ItemId,
		item: ItemId,
		/** null stops gathering the member for the group. */
		qty: Schema.NullOr(Schema.Number),
	},
	RequestedUses: { item: ItemId },
	RequestedShowFinished: { show: Schema.Boolean },
	RequestedClearTargets: {},
})

/** A card's recipe chip, by card, to return focus when its menu closes. */
const RecipeChip = Html.ref('RecipeChip', 'button')

/** The node for an item, or its first junction when the item is a group. */
function graphItem(nodes: ReadonlyArray<GraphNode>, item: string) {
	return (
		nodes.find((node) => node.item === item) ??
		nodes.find((node) =>
			node.upgrade?.steps.some((step) => step.item === item)
		) ??
		nodes.find((node) => node.choice?.group === item)
	)
}

/** Where an item's node, or its group's first junction, is placed. */
function placement(laid: Laid, item: string) {
	const node = graphItem(
		laid.nodes.map((entry) => entry.node),
		item
	)
	return laid.nodes.find((entry) => entry.node === node)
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
		/** Last applied positions, used to keep the selected node anchored. */
		layoutPositions: Schema.Record(Schema.String, Point),
		/** Keep the toggled card under the pointer after ELK moves it. */
		layoutAnchor: Schema.NullOr(
			Schema.Struct({ item: Schema.String, position: Point })
		),
		/** Match the camera's compensation to the cards' layout transition. */
		layoutGlide: Schema.Boolean,
		/** A node to centre once the box is measured. */
		pending: Schema.NullOr(Schema.String),
		/** The card whose recipe menu is open, and the menu's search. */
		recipeMenu: Schema.NullOr(Schema.String),
		recipeQuery: Schema.String,
		/** The open menu has a search box, which takes focus. */
		recipeSearch: Schema.Boolean,
		/** Refocus the menu once a menu edit's new layout is drawn. */
		refocusMenu: Schema.Boolean,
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
		visible: {
			query: GetVisibleGraph,
			args: ({ props, reads, model }) => ({
				...planArgs(props.gameId, reads.saved, props.inProgress),
				showFinished: props.showFinished ?? false,
				collapsed: model.collapsed,
			}),
		},
		/** The reference ignores progress and folding, including on the first render. */
		reference: {
			query: GetVisibleGraph,
			args: ({ props, reads }) => {
				const args = planArgs(props.gameId, reads.saved)
				// Which recipes or kinds share an item shapes the graph; their
				// counts do not, so editing a count keeps the layout and its panel.
				const recipeSplit = args.request.recipeSplit
				const ingredientSplit = args.request.ingredientSplit
				return {
					...args,
					request: {
						...args.request,
						inventory: {},
						...(recipeSplit
							? {
									recipeSplit: Object.fromEntries(
										Object.entries(recipeSplit).map(([item, shares]) => [
											item,
											shares.map((share) => ({ ...share, crafts: 1 })),
										])
									),
								}
							: {}),
						...(ingredientSplit
							? {
									ingredientSplit: Object.fromEntries(
										Object.entries(ingredientSplit).map(([group, shares]) => [
											group,
											shares.map((share) => ({ ...share, qty: 1 })),
										])
									),
								}
							: {}),
					},
					showFinished: true,
					collapsed: [],
				}
			},
		},
		referenceLayout: {
			query: LayoutGraph,
			args: ({ queries }) =>
				AsyncResult.isSuccess(queries.reference)
					? { graph: queries.reference.value.layout, order: [] }
					: undefined,
		},
		layout: {
			query: LayoutGraph,
			args: ({ queries }) => {
				if (
					!AsyncResult.isSuccess(queries.visible) ||
					!AsyncResult.isSuccess(queries.reference) ||
					queries.reference.waiting ||
					!AsyncResult.isSuccess(queries.referenceLayout) ||
					queries.referenceLayout.waiting ||
					!Equal.equals(
						queries.referenceLayout.value.graph,
						queries.reference.value.layout
					)
				)
					return undefined
				const { positions } = queries.referenceLayout.value
				return {
					graph: queries.visible.value.layout,
					reference: queries.referenceLayout.value,
					order: Object.keys(positions).sort(
						Order.combine(
							Order.mapInput(
								Order.Number,
								(item: string) => positions[item]!.y
							),
							Str.localeCompare
						)
					),
				}
			},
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
		recipeMenu: null,
		recipeQuery: '',
		recipeSearch: false,
		refocusMenu: false,
	}),
	onPropsChange: (props, previous) =>
		props.focus && props.focus.seq !== previous.focus?.seq
			? PlanGraphMessage.FocusedItem({ item: props.focus.item })
			: undefined,
	update: ($, message) => {
		const { camera, box } = $.model
		const showFinished = $.props.showFinished ?? false
		const visible = $.queries.visible
		const layoutReady = () =>
			AsyncResult.isSuccess($.queries.layout) &&
			AsyncResult.isSuccess(visible) &&
			Equal.equals($.queries.layout.value.graph, visible.value.layout)
		const laid = () =>
			AsyncResult.isSuccess(visible) && AsyncResult.isSuccess($.queries.layout)
				? layoutPlan(visible.value, $.queries.layout.value)
				: undefined
		const setCollapsed = (collapsed: ReadonlyArray<string>, item?: string) => {
			const anchor = item
				? laid()?.nodes.find(({ node }) => node.item === item)
				: undefined
			// Keep the selection only while its card stays visible.
			let kept = false
			if (AsyncResult.isSuccess(visible) && $.model.selected) {
				const { shown } = visible.value
				const items = visibleItems(
					shown,
					$.reads.saved.targets.map((target) => target.item),
					collapsed
				)
				kept = !!graphItem(
					shown.nodes.filter((node) => items.has(node.item)),
					$.model.selected
				)
			}
			return $.evolve({
				collapsed,
				layoutAnchor: anchor
					? { item: anchor.node.item, position: { x: anchor.x, y: anchor.y } }
					: null,
				layoutGlide: anchor !== undefined,
				fitted: anchor ? false : $.model.fitted,
				pending: null,
				hovered: null,
				selected: kept ? $.model.selected : null,
			}).emit(PlanGraphEvents.ChangedCollapsed({ items: collapsed }))
		}
		// The edited card keeps its place, and focus returns to its menu
		// now and again once the new layout redraws it.
		const edit = (fields: Partial<typeof $.model>, menu?: boolean) => {
			const card = menu ? laidCard($.model.recipeMenu) : undefined
			return menu
				? $.evolve({
						...fields,
						refocusMenu: true,
						...(card ? { layoutAnchor: card } : {}),
					}).run(focusMenu($.model.recipeSearch))
				: $.evolve(fields)
		}
		const laidCard = (item: string | null) => {
			const card = item
				? laid()?.nodes.find(({ node }) => node.item === item)
				: undefined
			return card
				? { item: card.node.item, position: { x: card.x, y: card.y } }
				: undefined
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
				// After a menu edit, the redrawn menu takes focus back.
				const refocus = $.model.refocusMenu
				const done = (fields: Partial<typeof $.model>) =>
					refocus
						? $.evolve({ ...fields, refocusMenu: false }).run(
								focusMenu($.model.recipeSearch)
							)
						: $.evolve(fields)
				if (!box) return done({ layoutPositions })
				const selected = $.model.selected
				const position = selected && $.model.layoutPositions[selected]
				const anchor =
					$.model.layoutAnchor ??
					(!$.model.pending && selected && position
						? { item: selected, position }
						: null)
				const node = anchor && placement(current, anchor.item)
				if (anchor && node)
					return done({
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
					return done({ layoutPositions, layoutAnchor: null })
				const centred = $.model.pending
					? centreOn(box, placement(current, $.model.pending), camera)
					: undefined
				return centred
					? done({
							camera: centred,
							fitted: false,
							pending: null,
							layoutPositions,
							layoutAnchor: null,
						})
					: $.model.fitted
						? done({
								camera: fitCamera(box, current),
								layoutPositions,
								layoutAnchor: null,
							})
						: done({ layoutPositions, layoutAnchor: null })
			},
			Resized: ({ box }) => {
				const current = laid()
				const centred =
					$.model.pending && current && layoutReady()
						? centreOn(box, placement(current, $.model.pending), camera)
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
				if (!AsyncResult.isSuccess(visible))
					return $.evolve({ selected: requested, pending: requested })
				const { shown, graph } = visible.value
				// Expand everything when the item is inside a collapsed branch.
				const collapsed = graphItem(graph.nodes, requested)
					? $.model.collapsed
					: []
				// A group is shown as junctions; focus the first one.
				const item =
					graphItem(
						collapsed === $.model.collapsed ? graph.nodes : shown.nodes,
						requested
					)?.item ?? requested
				const current = laid()
				const centred =
					box && current && collapsed === $.model.collapsed && layoutReady()
						? centreOn(box, placement(current, item), camera)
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
				const other = Object.entries($.model.pointers).find(
					([id]) => id !== String(pointerId)
				)?.[1]
				const moved = $.model.moved + Math.hypot(x - previous.x, y - previous.y)
				return $.evolve({
					pointers: { ...$.model.pointers, [pointerId]: { x, y } },
					moved,
					...(moved >= CLICK_SLOP
						? {
								camera: dragCamera(camera, box, previous, { x, y }, other),
								fitted: false,
							}
						: {}),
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
					...(click ? { selected: $.model.pressedNode, recipeMenu: null } : {}),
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
			ClickedRecipeChip: ({ item, search }) =>
				$.model.recipeMenu === item
					? $.evolve({ recipeMenu: null }).run(
							HtmlCommand.focus(RecipeChip.at(item), () => Component.noop)
						)
					: $.evolve({
							recipeMenu: item,
							recipeQuery: '',
							recipeSearch: search,
						}).run(focusMenu(search)),
			ClosedRecipeMenu: () => {
				const item = $.model.recipeMenu
				return item
					? $.evolve({ recipeMenu: null }).run(
							HtmlCommand.focus(RecipeChip.at(item), () => Component.noop)
						)
					: $.model
			},
			TypedRecipeQuery: ({ value }) => $.evolve({ recipeQuery: value }),
			RecordedCraft: ({ item, qty, change }) =>
				$.emit(PlanGraphEvents.RequestedRecord({ item, qty, change })),
			UpdatedOwned: ({ item, value }) =>
				$.emit(PlanGraphEvents.RequestedOwned({ item, value })),
			ClickedGatherInstead: ({ item }) =>
				$.emit(PlanGraphEvents.RequestedGatherInstead({ item })),
			ClickedCraft: ({ item }) =>
				$.emit(PlanGraphEvents.RequestedCraft({ item })),
			PickedRecipe: ({ item, recipeId, menu }) =>
				edit({}, menu).emit(
					PlanGraphEvents.RequestedRecipe({ item, recipeId })
				),
			ChangedRecipeShare: ({ item, recipeId, crafts, menu }) =>
				edit(
					{
						// A removed recipe's node disappears; its item stays selected.
						selected:
							crafts === null &&
							$.model.selected?.includes('\u0000recipe\u0000')
								? item
								: $.model.selected,
					},
					menu
				).emit(
					PlanGraphEvents.RequestedRecipeShare({ item, recipeId, crafts })
				),
			PickedIngredient: ({ group, item, menu }) =>
				edit(
					{
						selected:
							AsyncResult.isSuccess(visible) &&
							visible.value.graph.nodes.find(
								(node) => node.item === $.model.selected
							)?.alternative
								? null
								: $.model.selected,
						hovered: null,
					},
					menu
				).emit(PlanGraphEvents.RequestedIngredient({ group, item })),
			ChangedIngredientShare: ({ group, item, qty, menu }) =>
				edit({}, menu).emit(
					PlanGraphEvents.RequestedIngredientShare({ group, item, qty })
				),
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
		const graphed = h.queries.visible
		const layoutFailed =
			AsyncResult.isFailure(h.queries.reference) ||
			AsyncResult.isFailure(h.queries.referenceLayout) ||
			AsyncResult.isFailure(h.queries.layout)
		if (
			!AsyncResult.isSuccess(game) ||
			!AsyncResult.isSuccess(planned) ||
			!AsyncResult.isSuccess(graphed)
		)
			return h.div.class('flex-1')
		if (layoutFailed || !AsyncResult.isSuccess(h.queries.layout))
			return h.div
				.class('grid flex-1 place-items-center text-sm text-muted-foreground')
				.attr('role', 'status')
				.children(
					layoutFailed
						? 'Graph layout unavailable. Reload to try again.'
						: 'Arranging crafting graph…'
				)
		const catalog = catalogFor(game.value)
		const showFinished = h.props.showFinished ?? false
		const { full, finished, shown, graph: plan } = graphed.value
		const names = new Map(
			full.nodes.map((node) => [
				node.item,
				// A split item's recipe node is named by what sets it apart.
				node.recipeOf
					? `via ${itemName(game.value, node.recipe!.inputs[0]!.item)}`
					: itemName(game.value, node.upgrade?.base ?? rootItem(node.item)),
			])
		)
		const nameOf = (item: string) =>
			names.get(item) ?? itemName(game.value, rootItem(item))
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
		// Cards that make one item one way can switch or split recipes from a
		// chip; a group's junction can pick or split the kinds it gathers.
		const kindCount = (node: GraphNode) =>
			node.choice &&
			!node.alternative &&
			node.needed > node.fromInventory &&
			catalog.groups[node.choice.group]?.mode !== 'batches'
				? groupMembers(catalog.groups[node.choice.group]).length
				: 0
		const menuCount = (node: GraphNode) => kindCount(node) || recipeCount(node)
		const menuLabel = (node: GraphNode) =>
			`${menuCount(node)} ${kindCount(node) ? 'kinds' : 'recipes'}`
		const recipeCount = (node: GraphNode) =>
			node.recipeOf ||
			node.choice ||
			node.spare ||
			node.alternative ||
			node.upgrade
				? 0
				: (catalog.recipes.get(keyItem(node.item))?.length ?? 0)
		const laid = layoutPlan(graphed.value, h.queries.layout.value)
		// Hidden cards stay drawn, invisible, on the nearest shown card they
		// feed: finishing an item or collapsing a branch shrinks the cards into
		// it, and Undo or Expand grows them back out.
		const placed = new Map(laid.nodes.map((entry) => [entry.node.item, entry]))
		const anchorOf = (item: string) => {
			const seen = new Set([item])
			for (const queue = [item]; queue.length > 0;) {
				const current = queue.shift()!
				for (const edge of full.edges)
					if (edge.from === current && !seen.has(edge.to)) {
						const anchor = placed.get(edge.to)
						if (anchor) return anchor
						seen.add(edge.to)
						queue.push(edge.to)
					}
			}
			return undefined
		}
		const folded = full.nodes.flatMap((node) => {
			const anchor = placed.has(node.item) ? undefined : anchorOf(node.item)
			return anchor ? [{ node, x: anchor.x, y: anchor.y, folded: true }] : []
		})
		const cards = [
			...folded,
			...laid.nodes.map((entry) => ({ ...entry, folded: false })),
		]
		const menuCard = model.recipeMenu
			? laid.nodes.find(({ node }) => node.item === model.recipeMenu)
			: undefined
		const finishedCount = full.nodes.filter(
			(node) => finished.has(node.item) && !node.spare && !node.choice
		).length
		const complete = full.nodes.every(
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
		const chain = focus
			? supplyChain(plan, graphItem(plan.nodes, focus)?.item ?? focus)
			: undefined
		const dimmed = (item: string) => chain !== undefined && !chain.has(item)
		const selected = model.selected
			? graphItem(plan.nodes, model.selected)
			: undefined
		const dragging =
			Object.keys(model.pointers).length > 0 && model.moved >= CLICK_SLOP
		const { x, y, scale } = model.camera

		const canvas = h.div
			.class('relative min-h-0 flex-1 overflow-hidden')
			.children(
				h.svg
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
																x: String(mid.x - mid.width / 2),
																y: String(mid.y - 8),
																width: String(mid.width),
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
										// The bottom row leaves room for the recipe chip.
										const barWidth =
											WIDTH -
											(menuCount(node) > 1 ? 120 : canCollapse ? 64 : 24)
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
										const upgrade = node.upgrade
										const startLevel = upgrade ? upgradeStart(upgrade) : 0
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
													upgrade &&
														h.g.attrs({ 'aria-hidden': 'true' }).children(
															upgrade.steps.map((step, index) =>
																h.rect.attrs({
																	x: String(
																		12 +
																			index *
																				((WIDTH - 24) / upgrade.steps.length)
																	),
																	y: '64',
																	width: String(
																		(WIDTH - 24) / upgrade.steps.length - 3
																	),
																	height: '4',
																	rx: '2',
																	fill:
																		step.recipe.upgrade!.level <= startLevel
																			? 'var(--color-moss)'
																			: 'var(--border)',
																})
															)
														),
													!upgrade &&
														owned > 0 &&
														node.needed > 0 &&
														!done &&
														h.rect.attrs({
															x: '12',
															y: String(HEIGHT - 9),
															width: String(
																barWidth * Math.min(owned / node.needed, 1)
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
																	width: String(barWidth),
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
								),
								h.g.children(
									cards
										.filter(({ node }) => menuCount(node) > 1)
										.map(({ node, x, y, folded }) => {
											const count = menuCount(node)
											const open = model.recipeMenu === node.item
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
															x: String(WIDTH - 112),
															y: String(HEIGHT - 34),
															width: '104',
															height: '30',
														})
														.class('pointer-events-none')
														.children(
															h.div
																.class('flex h-full items-center justify-end')
																.children(
																	h.button
																		.ref(RecipeChip.at(node.item))
																		.attrs({
																			type: 'button',
																			'aria-label': `${menuLabel(node)} for ${nameOf(node.item)}`,
																			'aria-haspopup': 'dialog',
																			'aria-expanded': open ? 'true' : 'false',
																			...(folded ? { tabindex: '-1' } : {}),
																		})
																		.class(
																			'pointer-events-auto h-6 cursor-pointer rounded-full border px-2.5 text-[11px] tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ember',
																			open
																				? 'border-ember bg-ember/15 text-ember'
																				: 'border-border text-muted-foreground hover:border-muted-foreground hover:text-foreground'
																		)
																		// Consume the press without starting the canvas pan gesture.
																		.on('pointerdown', () => undefined)
																		.on(
																			'click',
																			PlanGraphMessage.ClickedRecipeChip({
																				item: node.item,
																				search: count > 8,
																			})
																		)
																		.children(menuLabel(node))
																)
														)
												)
										})
								)
							)
					),
				menuCard &&
					model.box &&
					h.div
						.key(`recipes-${menuCard.node.item}`)
						.class('absolute z-10 flex flex-col')
						.style(menuPosition(menuCard, model.camera, model.box))
						.children(
							(menuCard.node.choice ? GroupMenu : RecipeMenu)(
								h,
								menuCard.node,
								catalog,
								h.reads.saved,
								game.value,
								model.recipeQuery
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
						full,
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
