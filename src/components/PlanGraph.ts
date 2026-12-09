import { groupMembers, ingredientOptions } from '#domain/ingredients'
import {
	planCrafting,
	type Plan,
	type PlanNode,
	type RecipeIndex,
} from '#domain/plan'
import {
	type GameData,
	type IngredientGroup,
	type IngredientGroups,
	type Recipe,
	type Stack,
	itemName,
} from '#domain/Recipe'
import { stepDuration } from '#domain/time'
import { GetGame } from '#queries/GetGame'
import { Rooms } from '#state/Rooms'
import { NodePosition, type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { Graph, layout } from '@dagrejs/dagre'
import { Duration, Schema } from 'effect'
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
import {
	NODE_HEIGHT,
	NODE_WIDTH,
	roundedPath,
	routeMidpoint,
} from './graphRouting.ts'
import { RoutedGraph, type RoutingInput } from './graphRoutingRpc.ts'
import { indexFor, kindsFor, planFor } from './plans.ts'
import { RecordCraft } from './RecordCraft.ts'
import { RouteGraph } from './RouteGraph.ts'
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

/** One recipe's group requirement and its ingredient substitution rule. */
interface Choice {
	readonly group: string
	readonly consumers: ReadonlyArray<string>
	readonly mode: IngredientGroup['mode']
	/** Recipe batches, and the group amount each one needs. */
	readonly batches: number
	readonly perBatch: number
	/** Native costs per batch. */
	readonly options: ReadonlyArray<Stack>
	readonly coveredBatches: number
}

interface GraphNode extends PlanNode {
	readonly choice?: Choice
	/** A separate recipe preview, excluded from the selected plan's totals. */
	readonly alternative?: {
		readonly group: string
		readonly option: string
		readonly item: string
	}
	/** A group option this plan does not use, owned or still to gather. */
	readonly spare?: 'owned' | 'missing'
}

interface GraphEdge {
	from: string
	to: string
	qty: number
	/** Shown instead of a quantity on an unused alternative. */
	note?: string
}

interface GraphPlan {
	readonly nodes: ReadonlyArray<GraphNode>
	readonly edges: ReadonlyArray<GraphEdge>
}

interface Laid {
	readonly nodes: ReadonlyArray<{ node: GraphNode; x: number; y: number }>
	readonly edges: ReadonlyArray<{
		from: string
		to: string
		qty: number
		note?: string
		points: ReadonlyArray<{ x: number; y: number }>
	}>
}

const choiceId = (group: string, consumer: string) =>
	`${group}\u0000${consumer}`

const graphs = new WeakMap<Plan, GraphPlan>()

/**
 * Shows each recipe's group requirement as its own junction, fed by allocated
 * native stock, so per-craft costs and mixing rules stay visible.
 * A junction with unmet demand and no allocation shows every native option.
 * Groups that are targets keep their node.
 */
function choiceGraph(
	plan: Plan,
	groups: IngredientGroups,
	inventory: Readonly<Record<string, number>>,
	targets: ReadonlySet<string>
): GraphPlan {
	const cached = graphs.get(plan)
	if (cached) return cached
	const byItem = new Map<string, GraphNode>(
		plan.nodes.map((node) => [node.item, node])
	)
	const extra = new Map<string, GraphNode>()
	const edges: GraphEdge[] = []
	const replaced = new Set<string>()
	for (const edge of plan.edges) {
		// Native craft inputs are connected to the consumer-specific junction below.
		if (groups[edge.to] && !targets.has(edge.to)) continue
		const group = groups[edge.from]
		const groupNode = byItem.get(edge.from)
		const consumer = byItem.get(edge.to)
		const input = consumer?.recipe?.inputs.find(
			(input) => input.item === edge.from
		)
		if (!group || !groupNode || !consumer || !input || targets.has(edge.from)) {
			edges.push(edge)
			continue
		}
		replaced.add(edge.from)
		const id = choiceId(edge.from, edge.to)
		const previous = extra.get(id)
		const options = ingredientOptions(input, groups)
		const stocks = groupNode.inventoryByConsumer?.[edge.to] ?? []
		const crafted = plan.edges.filter(
			(input) => input.to === edge.from && input.consumer === edge.to
		)
		// Units per native item: a batch option pays `qty` for `perBatch` units.
		const perUnit = (item: string) =>
			item === edge.from
				? 1
				: options.find((option) => option.item === item)!.qty / input.qty
		const covered = stocks.reduce(
			(sum, stock) => sum + stock.qty / perUnit(stock.item),
			0
		)
		const fromCrafting = crafted.reduce(
			(sum, input) => sum + input.qty / perUnit(input.from),
			0
		)
		const showOptions = covered === 0 && edge.qty > 0
		const members = [edge.from, ...options.map((option) => option.item)]
		for (const item of members) {
			const used = stocks
				.filter((stock) => stock.item === item)
				.reduce((sum, stock) => sum + stock.qty, 0)
			const planned = crafted
				.filter((input) => input.from === item)
				.reduce((sum, input) => sum + input.qty, 0)
			const owned = (inventory[item] ?? 0) > 0
			if (used + planned === 0 && (!showOptions || item === edge.from)) continue
			const option = options.find((option) => option.item === item)
			const connection = edges.find(
				(edge) => edge.from === item && edge.to === id
			)
			if (connection) connection.qty += used + planned
			else
				edges.push({
					from: item,
					to: id,
					qty: used + planned,
					...(used + planned === 0 && option && group.mode !== 'units'
						? { note: `${formatQty(option.qty)}/batch` }
						: {}),
				})
			// Stock entered for the group itself becomes its own native node.
			const known =
				extra.get(item) ?? (item === edge.from ? undefined : byItem.get(item))
			extra.set(
				item,
				known
					? {
							...known,
							needed: known.needed + used,
							fromInventory: known.fromInventory + used,
							...(used + planned > 0 ? { spare: undefined } : {}),
						}
					: {
							item,
							needed: used,
							fromInventory: used,
							crafts: 0,
							surplus: 0,
							gather: 0,
							...(used === 0 ? { spare: owned ? 'owned' : 'missing' } : {}),
						}
			)
		}
		const inventoryUsed = new Map(
			previous?.inventoryUsed?.map((stock) => [stock.item, stock.qty])
		)
		for (const stock of stocks)
			inventoryUsed.set(
				stock.item,
				(inventoryUsed.get(stock.item) ?? 0) + stock.qty
			)
		extra.set(id, {
			item: id,
			needed: (previous?.needed ?? 0) + edge.qty,
			fromInventory: (previous?.fromInventory ?? 0) + covered,
			fromCrafting: (previous?.fromCrafting ?? 0) + fromCrafting,
			inventoryUsed: [...inventoryUsed].map(([item, qty]) => ({ item, qty })),
			crafts: 0,
			surplus: 0,
			gather: (previous?.gather ?? 0) + edge.qty - covered - fromCrafting,
			choice: {
				group: edge.from,
				consumers: [...(previous?.choice?.consumers ?? []), edge.to],
				mode: group.mode,
				batches: consumer.crafts,
				perBatch: input.qty,
				options,
				coveredBatches: covered / input.qty,
			},
		})
		edges.push({ from: id, to: edge.to, qty: edge.qty })
	}
	const nodes = [
		...plan.nodes
			.filter((node) => !replaced.has(node.item))
			.map((node) => extra.get(node.item) ?? node),
		...[...extra.values()].filter(
			(node) => !byItem.has(node.item) || replaced.has(node.item)
		),
	]
	const graph = { nodes, edges }
	graphs.set(plan, graph)
	return graph
}

interface Finished {
	/** Items with nothing more needed that are not targets. */
	readonly items: ReadonlySet<string>
	/** The graph without finished items. */
	readonly open: GraphPlan
}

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

const layouts = new WeakMap<GraphPlan, Laid>()

function routingInput(laid: Laid): RoutingInput {
	return {
		nodes: laid.nodes.map(({ node, x, y }) => ({ item: node.item, x, y })),
		edges: laid.edges.map(({ from, to }) => ({ from, to })),
	}
}

/** Lays the plan out once per plan, ingredients left of what they make. */
function layoutPlan(plan: GraphPlan): Laid {
	const cached = layouts.get(plan)
	if (cached) return cached
	// Stable insertion order keeps target selection order out of the layout.
	const shown = [...plan.nodes].sort((a, b) => a.item.localeCompare(b.item))
	const shownEdges = [...plan.edges].sort(
		(a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)
	)
	const graph = new Graph()
	graph.setGraph({
		rankdir: 'LR',
		align: 'UR',
		nodesep: 14,
		edgesep: 8,
		ranksep: 80,
	})
	graph.setDefaultEdgeLabel(() => ({}))
	for (const node of shown)
		graph.setNode(node.item, { width: WIDTH, height: HEIGHT })
	for (const edge of shownEdges) graph.setEdge(edge.from, edge.to)
	// A layout-only sink aligns terminal items on the right. Its links outweigh
	// the real links so short recipes cannot pull a finished item leftward.
	const ends = graph.sinks()
	if (ends.length > 1) {
		const weight = graph.edgeCount() + 1
		graph.setNode('\0end', { width: 0, height: 0 })
		for (const item of ends) graph.setEdge(item, '\0end', { weight })
	}
	layout(graph, {
		customOrder: (ranked, order) => {
			// The invisible sink aligns columns, but its fan-in must not steer
			// crossing reduction for the connections people actually see.
			const end = ranked.node('\0end')
			const links = (ranked.inEdges('\0end') ?? []).map((edge) => ({
				edge,
				label: ranked.edge(edge),
			}))
			ranked.removeNode('\0end')
			order(ranked)
			if (end) {
				ranked.setNode('\0end', { ...end, order: 0 })
				for (const { edge, label } of links) ranked.setEdge(edge, label)
			}
		},
	})
	const laid: Laid = {
		nodes: shown.map((node) => {
			const { x, y } = graph.node(node.item)
			return { node, x: x - WIDTH / 2 + PAD, y: y - HEIGHT / 2 + PAD }
		}),
		edges: shownEdges.map((edge) => ({
			from: edge.from,
			to: edge.to,
			qty: edge.qty,
			...(edge.note ? { note: edge.note } : {}),
			points: (graph.edge(edge.from, edge.to).points ?? []).map(
				(p: { x: number; y: number }) => ({ x: p.x + PAD, y: p.y + PAD })
			),
		})),
	}
	layouts.set(plan, laid)
	return laid
}

/** Reconnect moved cards from their current boundaries, without stale bends. */
function positionLayout(
	laid: Laid,
	positions: NonNullable<SavedPlan['nodePositions']>
): Laid {
	const nodes = laid.nodes.map((entry) => ({
		...entry,
		...positions[entry.node.item],
	}))
	const byItem = new Map(nodes.map((entry) => [entry.node.item, entry]))
	return {
		nodes,
		edges: laid.edges.map((edge) => {
			if (!positions[edge.from] && !positions[edge.to]) return edge
			const from = byItem.get(edge.from)!
			const to = byItem.get(edge.to)!
			const dx = to.x - from.x
			const dy = to.y - from.y
			// Intersect the centre-to-centre line with each card's rectangle.
			const distance = Math.max(
				Math.abs(dx) / (WIDTH / 2),
				Math.abs(dy) / (HEIGHT / 2)
			)
			const insetX = distance ? dx / distance : WIDTH / 2
			const insetY = distance ? dy / distance : 0
			const start = {
				x: from.x + WIDTH / 2 + insetX,
				y: from.y + HEIGHT / 2 + insetY,
			}
			const end = {
				x: to.x + WIDTH / 2 - insetX,
				y: to.y + HEIGHT / 2 - insetY,
			}
			return {
				...edge,
				points: [
					start,
					{ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
					end,
				],
			}
		}),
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

function subtitle(node: GraphNode, index: RecipeIndex): string {
	if (node.alternative)
		return `Alternative · ${subtitle({ ...node, alternative: undefined }, index)}`
	if (node.spare)
		return node.spare === 'owned'
			? 'Owned, not used'
			: index.has(node.item)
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

const DraggedNode = Schema.Struct({
	item: Schema.String,
	position: NodePosition,
})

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
	const points = laid.edges.flatMap((edge) => edge.points)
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
	Routed: { result: RoutedGraph },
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
	ClickedResetLayout: {},
	ClickedClosePanel: {},
	FocusedItem: { item: Schema.String },
	RecordedCraft: {
		item: Schema.String,
		qty: Schema.Number,
		change: Schema.Record(Schema.String, Schema.Number),
	},
	UpdatedOwned: { item: Schema.String, value: Schema.String },
	ClickedGatherInstead: { item: Schema.String },
	ClickedCraft: { item: Schema.String },
	PickedRecipe: { item: Schema.String, recipeId: Schema.String },
	PickedIngredient: { group: Schema.String, item: Schema.String },
	ClickedSeeUses: { item: Schema.String },
	ClickedShowFinished: {},
	ClickedClearTargets: {},
})

/** Plan edits and graph presentation changes reported to the planner. */
export const PlanGraphEvents = UiSchema.TaggedEnum({
	ChangedCollapsed: { items: Schema.Array(Schema.String) },
	RequestedRecord: {
		item: Schema.String,
		qty: Schema.Number,
		change: Schema.Record(Schema.String, Schema.Number),
	},
	RequestedOwned: { item: Schema.String, value: Schema.String },
	RequestedGatherInstead: { item: Schema.String },
	RequestedCraft: { item: Schema.String },
	RequestedRecipe: { item: Schema.String, recipeId: Schema.String },
	RequestedIngredient: { group: Schema.String, item: Schema.String },
	RequestedUses: { item: Schema.String },
	RequestedMoveNode: { item: Schema.String, position: NodePosition },
	RequestedResetLayout: {},
	RequestedShowFinished: { show: Schema.Boolean },
	RequestedClearTargets: {},
})

const collapsedGraphs = new WeakMap<
	GraphPlan,
	{ collapsed: ReadonlyArray<string>; graph: GraphPlan }
>()

/** Walk from targets, stopping at collapsed nodes without hiding shared inputs. */
function ingredientNodes(
	plan: GraphPlan,
	roots: ReadonlyArray<string>,
	collapsed: ReadonlySet<string>
) {
	const inputs = new Map<string, string[]>()
	for (const edge of plan.edges) {
		const items = inputs.get(edge.to) ?? []
		items.push(edge.from)
		inputs.set(edge.to, items)
	}
	const visible = new Set<string>()
	const pending = [...roots]
	for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
		if (visible.has(item)) continue
		visible.add(item)
		if (!collapsed.has(item)) pending.push(...(inputs.get(item) ?? []))
	}
	return visible
}

/** The whole graph, and what of it is finished. */
function fullGraphFor(
	game: GameData,
	saved: SavedPlan,
	inProgress?: Readonly<Record<string, number>>
) {
	const targets = new Set(saved.targets.map((target) => target.item))
	const selected = choiceGraph(
		planFor(indexFor(game), saved, inProgress),
		game.ingredientGroups ?? {},
		saved.inventory,
		targets
	)
	const plan = alternativeGraph(selected, game, saved, targets, inProgress)
	return { plan, finished: finishedOf(plan, targets) }
}

const alternativeGraphs = new WeakMap<GraphPlan, GraphPlan>()

/** Show each unselected recipe as a separate branch, never as required demand. */
function alternativeGraph(
	selected: GraphPlan,
	game: GameData,
	saved: SavedPlan,
	targets: ReadonlySet<string>,
	inProgress?: Readonly<Record<string, number>>
): GraphPlan {
	const cached = alternativeGraphs.get(selected)
	if (cached) return cached
	const index = indexFor(game)
	const nodes = [...selected.nodes]
	let edges = [...selected.edges]
	for (const junction of selected.nodes) {
		const choice = junction.choice
		if (!choice || junction.needed <= junction.fromInventory) continue
		const craftable = choice.options.filter((option) =>
			index
				.get(option.item)
				?.some(
					(recipe) =>
						!recipe.explicitOnly ||
						recipe.id === saved.recipeChoice[option.item] ||
						option.item === saved.ingredientChoice?.[choice.group]
				)
		)
		const chosen =
			craftable.find(
				(option) => option.item === saved.ingredientChoice?.[choice.group]
			) ?? craftable[0]
		for (const option of craftable) {
			if (option === chosen) continue
			const switched = choiceGraph(
				planCrafting(index, saved.targets, {
					...saved,
					inProgress,
					ingredientChoice: {
						...saved.ingredientChoice,
						[choice.group]: option.item,
					},
				}),
				game.ingredientGroups ?? {},
				saved.inventory,
				targets
			)
			const branch = ingredientNodes(switched, [option.item], new Set())
			const root = switched.nodes.find((node) => node.item === option.item)
			if (!root || root.needed === 0) continue
			const id = (item: string) =>
				`${item}\u0000alternative\u0000${junction.item}\u0000${option.item}`
			for (const node of switched.nodes) {
				if (!branch.has(node.item)) continue
				nodes.push({
					...node,
					item: id(node.item),
					alternative: {
						group: choice.group,
						option: option.item,
						item: node.item,
					},
				})
			}
			for (const edge of switched.edges)
				if (branch.has(edge.from) && branch.has(edge.to))
					edges.push({ ...edge, from: id(edge.from), to: id(edge.to) })
			edges = edges.filter(
				(edge) => edge.from !== option.item || edge.to !== junction.item
			)
			edges.push({
				from: id(option.item),
				to: junction.item,
				qty: 0,
				note: 'or',
			})
		}
	}
	const graph = {
		nodes: nodes.filter(
			(node) => !node.spare || edges.some((edge) => edge.from === node.item)
		),
		edges,
	}
	alternativeGraphs.set(selected, graph)
	return graph
}

/**
 * The graph to show. Finished items are left out unless they are asked for;
 * collapsed branches are then hidden from what remains.
 */
function graphFor(
	game: GameData,
	saved: SavedPlan,
	showFinished: boolean,
	collapsed: ReadonlyArray<string> = [],
	inProgress?: Readonly<Record<string, number>>
) {
	const { plan: full, finished } = fullGraphFor(game, saved, inProgress)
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
	game: AsyncResult.AsyncResult<GameData, unknown>,
	saved: SavedPlan,
	showFinished: boolean,
	dragged: typeof DraggedNode.Type | null = null,
	routed: typeof RoutedGraph.Type | null = null,
	collapsed: ReadonlyArray<string> = [],
	inProgress?: Readonly<Record<string, number>>
) {
	if (!AsyncResult.isSuccess(game)) return undefined
	// Finishing items lays the smaller graph out again; collapsing a branch
	// hides it without moving the cards the user is looking at.
	let laid = layoutPlan(
		graphFor(game.value, saved, showFinished, [], inProgress)
	)
	if (collapsed.length > 0) {
		const visible = new Set(
			graphFor(
				game.value,
				saved,
				showFinished,
				collapsed,
				inProgress
			).nodes.map((node) => node.item)
		)
		const folded = new Set(collapsed)
		laid = {
			nodes: laid.nodes.filter(({ node }) => visible.has(node.item)),
			edges: laid.edges.filter(
				(edge) =>
					visible.has(edge.from) && visible.has(edge.to) && !folded.has(edge.to)
			),
		}
	}
	laid = positionLayout(laid, saved.nodePositions ?? {})
	if (routed?.routes && routed.key === JSON.stringify(routingInput(laid))) {
		const routes = routed.routes
		laid = {
			...laid,
			edges: laid.edges.map((edge, i) => ({ ...edge, points: routes[i]! })),
		}
	}
	// Draft moves get immediate connections; obstacle routing runs after saving.
	return dragged
		? positionLayout(laid, { [dragged.item]: dragged.position })
		: laid
}

/**
 * The crafting tree, ingredients on the left flowing into what they make.
 * Drag nodes to arrange them, empty space to pan, and scroll or pinch to zoom.
 * Hover a node to trace its supply chain, and click one to edit it.
 */
export const PlanGraph = Html.component({
	name: 'PlanGraph',
	props: Schema.Struct({
		gameId: Schema.String,
		targets: Schema.Array(Schema.String),
		/** Restores the previous graph instance's presentation after a tab switch. */
		initialCollapsed: Schema.optionalKey(Schema.Array(Schema.String)),
		inventoryReadOnly: Schema.optionalKey(Schema.Boolean),
		inProgress: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number)),
		activities: Schema.optionalKey(
			Schema.Record(Schema.String, CraftingActivity)
		),
		collections: Schema.optionalKey(
			Schema.Record(Schema.String, CollectionNotice)
		),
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
		pointers: Schema.Record(Schema.String, NodePosition),
		/** How far the pointers moved since the press, in pixels. */
		moved: Schema.Number,
		/** The node a press started on, opened if the press was a click. */
		pressedNode: Schema.NullOr(Schema.String),
		draggedNode: Schema.NullOr(DraggedNode),
		hovered: Schema.NullOr(Schema.String),
		selected: Schema.NullOr(Schema.String),
		/** Presentation only; the crafting plan and its totals stay unchanged. */
		collapsed: Schema.Array(Schema.String),
		/** Preserve the camera for this layout's manual collapse, not later plan edits. */
		collapsedLayout: Schema.NullOr(Schema.String),
		routed: Schema.NullOr(RoutedGraph),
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
	},
}).make({
	init: ($) => ({
		camera: { x: 0, y: 0, scale: 1 },
		fitted: true,
		box: null,
		pointers: {},
		moved: 0,
		pressedNode: null,
		draggedNode: null,
		hovered: null,
		routed: null,
		collapsed: $.props.initialCollapsed ?? [],
		collapsedLayout: null,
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
		// Leave room for manually hidden branches to expand without moving the
		// camera. Finished branches are already absent from this layout.
		const expandedLayout = (routed: typeof RoutedGraph.Type | null = null) =>
			layoutOf(
				$.queries.game,
				$.reads.saved,
				showFinished,
				null,
				routed,
				[],
				$.props.inProgress
			)
		const layoutKey = () => {
			const current = expandedLayout()
			return current ? JSON.stringify(routingInput(current)) : null
		}
		const refit = () =>
			$.model.fitted &&
			($.model.collapsedLayout === null ||
				$.model.collapsedLayout !== layoutKey())
		const laid = () =>
			layoutOf(
				$.queries.game,
				$.reads.saved,
				showFinished,
				$.model.draggedNode,
				$.model.routed,
				$.model.collapsed,
				$.props.inProgress
			)
		const setCollapsed = (collapsed: ReadonlyArray<string>) => {
			const current = layoutOf(
				$.queries.game,
				$.reads.saved,
				showFinished,
				null,
				null,
				collapsed,
				$.props.inProgress
			)
			return $.evolve({
				collapsed,
				collapsedLayout: layoutKey(),
				hovered: null,
				routed: null,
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
						fitted: false,
					})
				: $.model
		return PlanGraphMessage.match(message, {
			ClickedToggleIngredients: ({ item }) =>
				setCollapsed(
					$.model.collapsed.includes(item)
						? $.model.collapsed.filter((entry) => entry !== item)
						: [...$.model.collapsed, item]
				),
			ClickedExpandAll: () => setCollapsed([]),
			Routed: ({ result }) => {
				const current = layoutOf(
					$.queries.game,
					$.reads.saved,
					showFinished,
					null,
					null,
					$.model.collapsed,
					$.props.inProgress
				)
				if (!current || result.key !== JSON.stringify(routingInput(current)))
					return $.model
				return $.evolve({
					routed: result,
					...(box && refit() && Object.keys($.model.pointers).length === 0
						? {
								camera: fitCamera(box, expandedLayout(result)!),
								collapsedLayout: null,
							}
						: {}),
				})
			},
			Resized: ({ box }) => {
				const current = laid()
				const centred =
					$.model.pending && current
						? centreOn(box, current, $.model.pending, camera)
						: undefined
				return centred
					? $.evolve({ box, camera: centred, fitted: false, pending: null })
					: $.evolve({
							box,
							camera: (camera) =>
								refit() && current
									? fitCamera(box, expandedLayout($.model.routed)!)
									: camera,
						})
			},
			FocusedItem: ({ item: requested }) => {
				const visible = laid()
				const collapsed =
					visible && !graphItem(visible, requested) ? [] : $.model.collapsed
				const current = layoutOf(
					$.queries.game,
					$.reads.saved,
					showFinished,
					null,
					$.model.routed,
					collapsed,
					$.props.inProgress
				)
				// A group is shown as junctions; focus the first one.
				const item = current
					? (graphItem(current, requested)?.node.item ?? requested)
					: requested
				const centred =
					box && current ? centreOn(box, current, item, camera) : undefined
				const next = centred
					? $.evolve({
							collapsed,
							selected: item,
							camera: centred,
							fitted: false,
						})
					: $.evolve({ collapsed, selected: item, pending: item })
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
							fitted: false,
						})
					: $.model,
			// A mouse has one pointer, so a press drops any pointer whose release
			// was missed. Touches add up, so two fingers pinch.
			PressedGraph: ({ pointerId, x, y, touch, item }) => {
				const held = touch ? $.model.pointers : {}
				const single = Object.keys(held).length === 0
				const node =
					single && item
						? laid()?.nodes.find(({ node }) => node.item === item)
						: undefined
				return $.evolve({
					pointers: { ...held, [pointerId]: { x, y } },
					moved: single ? 0 : CLICK_SLOP,
					pressedNode: single ? item : null,
					draggedNode: node
						? { item: node.node.item, position: { x: node.x, y: node.y } }
						: null,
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
				const dragged = $.model.draggedNode
				if (dragged && !other) {
					return $.evolve({
						pointers,
						moved,
						draggedNode: {
							item: dragged.item,
							position: {
								x: dragged.position.x + (x - previous.x) / camera.scale,
								y: dragged.position.y + (y - previous.y) / camera.scale,
							},
						},
						...(moved >= CLICK_SLOP ? { fitted: false } : {}),
					})
				}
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
				const next = $.evolve({
					pointers,
					pressedNode: null,
					draggedNode: null,
					...(click ? { selected: $.model.pressedNode } : {}),
				})
				return !click && $.model.draggedNode
					? next.emit(PlanGraphEvents.RequestedMoveNode($.model.draggedNode))
					: next
			},
			CancelledPointer: ({ pointerId }) => {
				const { [pointerId]: _, ...pointers } = $.model.pointers
				return $.evolve({
					pointers,
					pressedNode: null,
					draggedNode: null,
					moved: CLICK_SLOP,
				})
			},
			HoveredNode: ({ item }) => $.evolve({ hovered: item }),
			LeftNode: ({ item }) =>
				$.model.hovered === item ? $.evolve({ hovered: null }) : $.model,
			PressedNodeKey: ({ item, key }) => {
				if (key.startsWith('Arrow')) {
					const node = laid()?.nodes.find(({ node }) => node.item === item)
					const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
					const delta = key === 'ArrowLeft' || key === 'ArrowUp' ? -16 : 16
					return node
						? $.evolve({ fitted: false }).emit(
								PlanGraphEvents.RequestedMoveNode({
									item,
									position: {
										x: node.x + (horizontal ? delta : 0),
										y: node.y + (horizontal ? 0 : delta),
									},
								})
							)
						: $.model
				}
				return key === 'Escape'
					? $.evolve({ selected: null })
					: $.evolve({ selected: item })
			},
			ClickedZoomIn: () => zoomCentre(1.25),
			ClickedZoomOut: () => zoomCentre(0.8),
			ClickedFit: () => {
				const current = laid()
				return box && current
					? $.evolve({
							camera: fitCamera(box, current),
							fitted: true,
							collapsedLayout: null,
						})
					: $.model
			},
			ClickedResetLayout: () => {
				const current = layoutOf(
					$.queries.game,
					{ ...$.reads.saved, nodePositions: {} },
					showFinished,
					null,
					null,
					$.model.collapsed,
					$.props.inProgress
				)
				return $.evolve({
					pointers: {},
					pressedNode: null,
					draggedNode: null,
					fitted: true,
					...(box && current ? { camera: fitCamera(box, current) } : {}),
				}).emit(PlanGraphEvents.RequestedResetLayout())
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
		if (!AsyncResult.isSuccess(game)) return h.div.class('flex-1')
		const nameOf = (item: string) =>
			itemName(game.value, item.split('\u0000')[0]!)
		const index = indexFor(game.value)
		const showFinished = h.props.showFinished ?? false
		const full = fullGraphFor(game.value, h.reads.saved, h.props.inProgress)
		const shown = graphFor(
			game.value,
			h.reads.saved,
			showFinished,
			[],
			h.props.inProgress
		)
		const plan = graphFor(
			game.value,
			h.reads.saved,
			showFinished,
			model.collapsed,
			h.props.inProgress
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
		const itemKind = kindsFor(
			index,
			planFor(index, h.reads.saved, h.props.inProgress),
			h.reads.saved.targets
		)
		const kindOf = (item: string) => itemKind(item.split('\u0000')[0]!)
		const laid = layoutOf(
			game,
			h.reads.saved,
			showFinished,
			model.moved >= CLICK_SLOP ? model.draggedNode : null,
			model.routed,
			model.collapsed,
			h.props.inProgress
		)!
		const graph = routingInput(
			layoutOf(
				game,
				h.reads.saved,
				showFinished,
				null,
				null,
				model.collapsed,
				h.props.inProgress
			)!
		)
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
				!h.props.targets.includes(node.item) ||
				(node.needed > 0 &&
					node.fromInventory >= node.needed &&
					!h.props.collections?.[node.item])
		)
		// Connections fade back in once the cards finish moving, whenever the
		// set of cards or connections changes.
		const shape = `${laid.nodes.map(({ node }) => node.item).join('\u0001')}\u0002${laid.edges.map((edge) => `${edge.from}\u0003${edge.to}`).join('\u0001')}`
		const routing = model.routed?.key !== JSON.stringify(graph)
		const targets = new Set(h.props.targets)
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
						'aria-label': `Crafting graph with ${laid.nodes.length} items. Drag nodes to move, empty space to pan, scroll to zoom.`,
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
								model.fitted &&
									Object.keys(model.pointers).length === 0 &&
									'graph-camera-glide'
							)
							.children(
								h.g
									.key(shape)
									.class('graph-edges')
									.children(
										laid.edges.map((edge) => {
											const mid = routeMidpoint(edge.points)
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
													node.alternative?.item ?? node.item
												] ?? 0)
										const activity = h.props.activities?.[node.item]
										const collection =
											h.props.collections?.[node.choice?.group ?? node.item]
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
																'aria-label': `${nameOf(node.item)}${node.choice ? ` for ${node.choice.consumers.map(nameOf).join(', ')}` : ''}, ${node.spare ? `${formatQty(owned)} owned` : `${formatQty(node.needed)} needed`}. ${done ? 'Done. ' : ''}${subtitle(node, index)}${activity ? `. ${activity.label}` : ''}${collection ? `. ${collection.label}` : ''}`,
																'aria-pressed': isSelected ? 'true' : 'false',
																'aria-description': `Drag or use arrow keys to move. Press Enter to edit.${activity ? ` ${activity.detail}` : ''}${collection ? ` ${collection.detail}` : ''}`,
															}
												)
												.class(
													'graph-node outline-none focus-visible:[&>rect]:stroke-foreground focus-visible:[&>rect]:stroke-2',
													folded
														? 'graph-node-folded'
														: dimmed(node.item) && 'graph-node-dimmed',
													node.item === model.draggedNode?.item &&
														'graph-node-dragged',
													dragging ? 'cursor-grabbing' : 'cursor-grab'
												)
												// A node's handler takes the press, so the graph's doesn't run:
												// this one starts the drag or click itself.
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
														key === 'Enter' ||
														key === ' ' ||
														key === 'Escape' ||
														key.startsWith('Arrow')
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
																	`${done ? 'Done · ' : ''}${subtitle(node, index)}`,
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
														: dimmed(node.item) && 'graph-node-dimmed',
													node.item === model.draggedNode?.item &&
														'graph-node-dragged'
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
						index,
						h.reads.saved,
						h.reads.settings.productionSpeed,
						game.value,
						kindOf,
						(h.props.inventoryReadOnly ?? false) ||
							h.reads.room.liveSync ||
							(h.reads.room.id !== null && h.reads.room.status !== 'connected'),
						h.props.activities?.[selected.item],
						h.props.collections?.[selected.choice?.group ?? selected.item]
					)
			)
		return h.div
			.class('flex min-h-0 flex-1 flex-col')
			.onMount(
				RouteGraph({ graph }).pipe(
					Mount.map((result) => PlanGraphMessage.Routed({ result }))
				)
			)
			.children(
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
								ZoomButton(
									h,
									Plus,
									'Zoom in',
									PlanGraphMessage.ClickedZoomIn()
								),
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
									? 'Routing connections…'
									: model.routed?.routes === null
										? 'Connection routing unavailable'
										: 'Drag nodes to arrange'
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
									.children(`Show finished (${finishedCount})`),
							h.button
								.attrs({
									type: 'button',
									title: 'Restore automatic positions for this plan',
								})
								.class(
									'min-h-11 shrink-0 cursor-pointer rounded-md px-3 text-xs text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember'
								)
								.on('click', PlanGraphMessage.ClickedResetLayout())
								.children('Reset layout')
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
	index: RecipeIndex,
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
		const name = itemName(game, alternative.item.split('\u0000')[0]!)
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
						`${formatQty(node.needed)} if selected · ${subtitle(node, index)}`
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
	const name = itemName(game, choice?.group ?? node.item)
	const owned = node.inventoryUsed
		? node.fromInventory
		: (saved.inventory[node.item] ?? 0)
	const group = choice ? undefined : game.ingredientGroups?.[node.item]
	const members = groupMembers(group)
	const duration = stepDuration(node, speed)
	const options = index.get(node.item) ?? []
	const craftable = (choice?.options ?? []).filter((option) =>
		index.has(option.item)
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
							`${formatQty(node.needed)} needed${choice ? ` for ${choice.consumers.map((item) => itemName(game, item)).join(', ')}` : ''} · ${subtitle(node, index)}`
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
						item: node.item,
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
										item,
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
										`${itemName(game, consumer.item)}: ${ingredientOptions(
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
				(!group || (saved.inventory[node.item] ?? 0) > 0) &&
				h.label
					.class(
						'flex items-center justify-between gap-2 text-xs text-muted-foreground'
					)
					.children(
						'Have',
						QtyInput(h, {
							label: `${name} owned`,
							value: saved.inventory[node.item] ?? 0,
							disabled: inventoryReadOnly,
							onInput: (value) =>
								message(
									PlanGraphMessage.UpdatedOwned({ item: node.item, value })
								),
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
									PlanGraphMessage.PickedRecipe({ item: node.item, recipeId })
								),
						})
					),
			node.recipe
				? Button(
						h,
						'Gather instead',
						message(PlanGraphMessage.ClickedGatherInstead({ item: node.item }))
					)
				: !node.spare &&
						index.has(node.item) &&
						Button(
							h,
							'Craft instead',
							message(PlanGraphMessage.ClickedCraft({ item: node.item }))
						),
			index.has(node.item) &&
				alternativeGroups.map((group) =>
					Button(
						h,
						`Use for ${itemName(game, group)}`,
						message(
							PlanGraphMessage.PickedIngredient({ group, item: node.item })
						)
					)
				),
			Button(
				h,
				'See what it makes',
				message(
					PlanGraphMessage.ClickedSeeUses({ item: choice?.group ?? node.item })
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
	const name = (item: string) => itemName(game, item)
	const used = (item: string) =>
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
