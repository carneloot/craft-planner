import { MissingGroupCost } from '#domain/ingredients'
import type { Plan, PlanNode } from '#domain/plan'
import { gameCatalog } from '#domain/planning/catalog'
import { recipePolicy } from '#domain/planning/policy'
import { PlanRequest } from '#domain/planning/request'
import {
	GroupJunction,
	groupJunction,
	recipeShares,
} from '#domain/planning/views'
import {
	GameData,
	GameNotFound,
	type IngredientGroups,
	ItemId,
	Recipe,
	RecipeId,
	Stack,
} from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Effect, Schema } from 'effect'
import { Query } from 'effect/ui'

import { LayoutInput } from './LayoutGraph.ts'
import { formatQty } from './ui.ts'

/** One recipe's group requirement and its ingredient substitution rule. */
export const Choice = Schema.Struct({
	group: ItemId,
	consumers: Schema.Array(ItemId),
	mode: GroupJunction.fields.mode,
	/** Recipe batches, and the group amount each one needs. */
	batches: Schema.Number,
	perBatch: Schema.Number,
	/** Native costs per batch. */
	options: Schema.Array(Stack),
	coveredBatches: Schema.Number,
	/** The gather by chosen member; the group's own ID gathers any kind. */
	gatherAs: GroupJunction.fields.gatherAs,
})
export type Choice = typeof Choice.Type

const UpgradeStep = Schema.Struct({
	item: Schema.String,
	recipe: Recipe,
	needed: Schema.Number,
	fromInventory: Schema.Number,
	fromInProgress: Schema.optionalKey(Schema.Number),
	crafts: Schema.Number,
})

export const UpgradeChain = Schema.Struct({
	base: ItemId,
	path: Schema.String,
	steps: Schema.Array(UpgradeStep),
})
export type UpgradeChain = typeof UpgradeChain.Type

/** The input level, or the highest level fully supplied by owned equipment. */
export const upgradeStart = (chain: UpgradeChain) =>
	Math.max(
		chain.steps[0]!.recipe.upgrade!.level - 1,
		...chain.steps
			.filter((step) => step.needed > 0 && step.fromInventory >= step.needed)
			.map((step) => step.recipe.upgrade!.level)
	)

/**
 * A box in the graph: a plan node, a group's per-recipe junction, or an
 * option the plan does not use. Every box has every count; kinds without one
 * read 0. `item` is the box's graph key: an item ID, or a synthetic key for a
 * junction or an alternative preview.
 */
export const GraphNode = Schema.Struct({
	item: Schema.String,
	needed: Schema.Number,
	fromInventory: Schema.Number,
	fromInProgress: Schema.optionalKey(Schema.Number),
	fromCrafting: Schema.optionalKey(Schema.Number),
	/** Set only for groups and junctions: the native stock reserved. */
	inventoryUsed: Schema.optionalKey(Schema.Array(Stack)),
	recipe: Schema.optionalKey(Recipe),
	upgrade: Schema.optionalKey(UpgradeChain),
	crafts: Schema.Number,
	surplus: Schema.Number,
	gather: Schema.Number,
	choice: Schema.optionalKey(Choice),
	/** A separate recipe preview, excluded from the selected plan's totals. */
	alternative: Schema.optionalKey(
		Schema.Struct({
			group: ItemId,
			option: ItemId,
			/** The previewed box's graph key in the switched plan. */
			item: Schema.String,
		})
	),
	/** A group option this plan does not use, owned or still to gather. */
	spare: Schema.optionalKey(Schema.Literals(['owned', 'missing'])),
	/** Extra recipes that make part of the item; `recipe` and `crafts` make the rest. */
	shares: Schema.optionalKey(
		Schema.Array(Schema.Struct({ recipe: Recipe, crafts: Schema.Number }))
	),
	/** Set on a split item's per-recipe node: the item it makes. */
	recipeOf: Schema.optionalKey(ItemId),
})
export type GraphNode = typeof GraphNode.Type

export const GraphEdge = Schema.Struct({
	from: Schema.String,
	to: Schema.String,
	qty: Schema.Number,
	/** Shown instead of a quantity on an unused alternative. */
	note: Schema.optionalKey(Schema.String),
	/** Set when an extra recipe, not the item's main one, uses the ingredient. */
	recipe: Schema.optionalKey(RecipeId),
})
export type GraphEdge = typeof GraphEdge.Type

export const GraphPlan = Schema.Struct({
	nodes: Schema.Array(GraphNode),
	edges: Schema.Array(GraphEdge),
})
export type GraphPlan = typeof GraphPlan.Type

/**
 * A graph key as an item ID, for item lookups and plan edits. Plan and option
 * boxes are keyed by their item ID; a junction's or alternative's synthetic
 * key matches no item.
 */
export const keyItem = (key: string) => ItemId.make(key)

/** The item a graph key starts with: the box's own item, or a junction's group. */
export const rootItem = (key: string) => ItemId.make(key.split('\u0000')[0]!)

export const choiceId = (group: string, consumer: string) =>
	`${group}\u0000${consumer}`

/** The graph key of one recipe's share of a split item. */
export const recipeNodeId = (item: string, recipe: string) =>
	`${item}\u0000recipe\u0000${recipe}`

/**
 * Gives each recipe of a split item its own node between its ingredients and
 * the item, so the item's card keeps the total and consumers keep one edge.
 */
function splitRecipes(graph: GraphPlan): GraphPlan {
	const split = graph.nodes.filter((node) => node.shares?.length)
	if (split.length === 0) return graph
	const nodes = [...graph.nodes]
	const edges = graph.edges.filter(
		(edge) => !split.some((node) => node.item === edge.to)
	)
	for (const node of split) {
		const parts = recipeShares({ ...node, recipe: node.recipe! })
		for (const part of parts) {
			const id = recipeNodeId(node.item, part.recipe.id)
			const made = part.crafts * part.recipe.output.qty
			nodes.push({
				item: id,
				recipeOf: ItemId.make(node.item),
				needed: made,
				fromInventory: 0,
				recipe: part.recipe,
				crafts: part.crafts,
				surplus: 0,
				gather: 0,
			})
			for (const edge of graph.edges)
				if (
					edge.to === node.item &&
					(edge.recipe ?? node.recipe!.id) === part.recipe.id
				) {
					const { recipe: _, ...rest } = edge
					edges.push({ ...rest, to: id })
				}
			edges.push({ from: id, to: node.item, qty: made })
		}
	}
	// An unused main recipe's ingredients need nothing and now feed nothing.
	const linked = new Set(edges.flatMap((edge) => [edge.from, edge.to]))
	return {
		nodes: nodes.filter(
			(node) =>
				linked.has(node.item) ||
				node.needed > 0 ||
				!graph.edges.some((edge) => edge.from === node.item)
		),
		edges,
	}
}

const graphs = new WeakMap<Plan, GraphPlan>()

function graphNode(node: PlanNode): GraphNode {
	switch (node.kind) {
		case 'craft': {
			const { kind: _, groupInventory: __, ...craft } = node
			return { ...craft, gather: 0 }
		}
		case 'gather': {
			const { kind: _, ...gather } = node
			return { ...gather, crafts: 0, surplus: 0 }
		}
		case 'group': {
			const { kind: _, uses: __, ...group } = node
			return { ...group, crafts: 0, surplus: 0 }
		}
	}
}

/**
 * Shows each recipe's group requirement as its own junction, fed by allocated
 * native stock, so per-craft costs and mixing rules stay visible.
 * A junction with unmet demand and no allocation shows every native option.
 * Groups that are targets keep their node.
 */
export function choiceGraph(
	plan: Plan,
	groups: IngredientGroups,
	inventory: Readonly<Record<ItemId, number>>,
	targets: ReadonlySet<string>
): GraphPlan {
	const cached = graphs.get(plan)
	if (cached) return cached
	const planNodes = plan.nodes.map(graphNode)
	const byItem = new Map<string, GraphNode>(
		planNodes.map((node) => [node.item, node])
	)
	const extra = new Map<string, GraphNode>()
	const edges: GraphEdge[] = []
	const replaced = new Set<string>()
	for (const edge of plan.edges) {
		// Native craft inputs are connected to the consumer-specific junction below.
		if (groups[edge.to] && !targets.has(edge.to)) continue
		const junction = targets.has(edge.from)
			? undefined
			: groupJunction(plan, groups, edge.from, edge.to)
		if (!junction) {
			edges.push(edge)
			continue
		}
		replaced.add(edge.from)
		const id = choiceId(edge.from, edge.to)
		const qtyOf = (stacks: ReadonlyArray<Stack>, item: string) =>
			stacks.find((stack) => stack.item === item)?.qty ?? 0
		// Chosen members are gathered; the other options show only while any kind will do.
		const gathered = (junction.gatherAs ?? []).filter(
			(stack) => stack.item !== edge.from
		)
		const showOptions =
			junction.fromInventory === 0 &&
			junction.needed > 0 &&
			gathered.length === 0
		for (const item of [
			edge.from,
			...junction.options.map((option) => option.item),
		]) {
			const used = qtyOf(junction.stock, item)
			const share = gathered.find((share) => share.item === item)
			const planned = qtyOf(junction.crafted, item) + (share?.qty ?? 0)
			// Free stock of a chosen member pays first; the rest is gathered.
			const ownedShare = share?.owned ?? 0
			const gather = (share?.qty ?? 0) - ownedShare
			const owned = (inventory[item] ?? 0) > 0
			if (used + planned === 0 && (!showOptions || item === edge.from)) continue
			const option = junction.options.find((option) => option.item === item)
			const connection = edges.findIndex(
				(edge) => edge.from === item && edge.to === id
			)
			if (connection >= 0)
				edges[connection] = {
					...edges[connection]!,
					qty: edges[connection]!.qty + used + planned,
				}
			else
				edges.push({
					from: item,
					to: id,
					qty: used + planned,
					...(used + planned === 0 && option && junction.mode !== 'units'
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
							needed: known.needed + used + gather + ownedShare,
							fromInventory: known.fromInventory + used + ownedShare,
							gather: known.gather + gather,
							...(used + planned > 0 ? { spare: undefined } : {}),
						}
					: {
							item,
							needed: used + gather + ownedShare,
							fromInventory: used + ownedShare,
							crafts: 0,
							surplus: 0,
							gather,
							...(used + gather + ownedShare === 0
								? { spare: owned ? 'owned' : 'missing' }
								: {}),
						}
			)
		}
		extra.set(id, {
			item: id,
			needed: junction.needed,
			fromInventory: junction.fromInventory,
			fromCrafting: junction.fromCrafting,
			inventoryUsed: junction.stock,
			crafts: 0,
			surplus: 0,
			gather: junction.gather,
			choice: {
				group: edge.from,
				consumers: [edge.to],
				mode: junction.mode,
				batches: junction.batches,
				perBatch: junction.perBatch,
				options: junction.options,
				coveredBatches: junction.coveredBatches,
				...(junction.gatherAs ? { gatherAs: junction.gatherAs } : {}),
			},
		})
		edges.push({ from: id, to: edge.to, qty: edge.qty })
	}
	const nodes = [
		...planNodes
			.filter((node) => !replaced.has(node.item))
			.map((node) => extra.get(node.item) ?? node),
		...[...extra.values()].filter(
			(node) => !byItem.has(node.item) || replaced.has(node.item)
		),
	]
	const graph = splitRecipes({ nodes, edges })
	graphs.set(plan, graph)
	return graph
}

/** Walk from targets, stopping at collapsed nodes without hiding shared inputs. */
export function ingredientNodes(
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

/** Fold only linear upgrade runs; targets and shared intermediates stay separate. */
function upgradeGraph(
	plan: GraphPlan,
	targets: ReadonlySet<string>
): GraphPlan {
	if (!plan.nodes.some((node) => node.recipe?.upgrade && !node.alternative))
		return plan
	const byItem = new Map(plan.nodes.map((node) => [node.item, node]))
	const consumers = new Map<string, Set<string>>()
	for (const edge of plan.edges) {
		const items = consumers.get(edge.from) ?? new Set<string>()
		items.add(edge.to)
		consumers.set(edge.from, items)
	}
	const previousOf = (node: GraphNode) => {
		const upgrade = node.recipe?.upgrade
		if (!upgrade || node.alternative) return undefined
		const previous = byItem.get(upgrade.previous)
		const before = previous?.recipe?.upgrade
		return previous &&
			before &&
			before.base === upgrade.base &&
			before.level === upgrade.level - 1 &&
			(before.path === '' || before.path === upgrade.path) &&
			!targets.has(previous.item) &&
			consumers.get(previous.item)?.size === 1
			? previous
			: undefined
	}
	const hidden = new Set(
		plan.nodes.flatMap((node) => {
			const previous = previousOf(node)
			return previous ? [previous.item] : []
		})
	)
	const representative = new Map<string, string>()
	const nodes = plan.nodes
		.filter((node) => !hidden.has(node.item))
		.map((node) => {
			const upgrade = node.recipe?.upgrade
			if (!upgrade || node.alternative) return node
			const steps: Array<typeof UpgradeStep.Type> = []
			for (
				let step: GraphNode | undefined = node;
				step?.recipe;
				step = previousOf(step)
			) {
				steps.unshift({ ...step, recipe: step.recipe })
				representative.set(step.item, node.item)
			}
			return {
				...node,
				upgrade: { base: upgrade.base, path: upgrade.path, steps },
			}
		})
	const edges = new Map<string, GraphEdge>()
	for (const edge of plan.edges) {
		const from = representative.get(edge.from) ?? edge.from
		const to = representative.get(edge.to) ?? edge.to
		if (from === to) continue
		const key = JSON.stringify([from, to, edge.note])
		const known = edges.get(key)
		edges.set(key, { ...edge, from, to, qty: edge.qty + (known?.qty ?? 0) })
	}
	return { nodes, edges: [...edges.values()] }
}

/**
 * A saved plan's crafting graph: the selected plan with a junction per group
 * requirement, plus each unselected recipe as a separate branch, never as
 * required demand. Alternatives that cannot be planned are left out.
 */
export class GetPlanGraph extends Query.Service<GetPlanGraph>()(
	'plans/GetPlanGraph',
	{
		args: {
			gameId: GameData.fields.id,
			request: PlanRequest,
			inProgress: Schema.optionalKey(Schema.Record(ItemId, Schema.Number)),
		},
		success: GraphPlan,
		error: Schema.Union([GameNotFound, MissingGroupCost]),
		staleTime: 'Infinity',
	}
) {
	static readonly layer = this.toLayer((args) =>
		Effect.gen(function* () {
			const { request } = args
			const game = yield* GetGame.get({ id: args.gameId })
			const groups = game.ingredientGroups ?? {}
			const targets = new Set(request.targets.map((target) => target.item))
			const selected = choiceGraph(
				yield* GetPlan.get(args),
				groups,
				request.inventory,
				targets
			)
			const policy = recipePolicy(gameCatalog(game), request)
			const nodes = [...selected.nodes]
			let edges = [...selected.edges]
			for (const junction of selected.nodes) {
				const choice = junction.choice
				if (!choice || junction.needed <= junction.fromInventory) continue
				const craftable = policy.craftOptions({
					item: choice.group,
					qty: choice.perBatch,
				})
				// A member chosen to gather leaves every craftable option to preview.
				const picked = request.ingredientChoice?.[choice.group]
				const chosen =
					picked && !gameCatalog(game).recipes.has(picked)
						? undefined
						: (craftable.find((option) => option.item === picked) ??
							craftable[0])
				for (const option of craftable) {
					if (option === chosen) continue
					const plan = yield* GetPlan.get({
						...args,
						request: {
							...request,
							ingredientChoice: {
								...request.ingredientChoice,
								[choice.group]: option.item,
							},
						},
					}).pipe(
						Effect.catchTag('MissingGroupCost', () => Effect.succeed(undefined))
					)
					if (!plan) continue
					const switched = choiceGraph(plan, groups, request.inventory, targets)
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
			return upgradeGraph(
				{
					nodes: nodes.filter(
						(node) =>
							!node.spare || edges.some((edge) => edge.from === node.item)
					),
					edges,
				},
				targets
			)
		})
	)
}

export const VisibleGraph = Schema.Struct({
	/** The whole graph. */
	full: GraphPlan,
	/** Items with nothing more needed that are not targets, with the unused options they feed. */
	finished: Schema.ReadonlySet(Schema.String),
	/** The graph without finished items, unless they are asked for. */
	shown: GraphPlan,
	/** What is drawn: the shown graph without collapsed branches. */
	graph: GraphPlan,
	/** The drawn graph's topology and labels, for layout. */
	layout: LayoutInput,
})
export type VisibleGraph = typeof VisibleGraph.Type

/** The items left when `collapsed` items hide their ingredients. */
export function visibleItems(
	shown: GraphPlan,
	targets: ReadonlyArray<string>,
	collapsed: ReadonlyArray<string>
): ReadonlySet<string> {
	return collapsed.length === 0
		? new Set(shown.nodes.map((node) => node.item))
		: ingredientNodes(shown, targets, new Set(collapsed))
}

/**
 * The part of a plan's graph that is drawn. Finished items are left out
 * unless they are asked for; collapsed branches are then hidden from what
 * remains. Collapsing is presentation only; the plan stays unchanged.
 */
export class GetVisibleGraph extends Query.Service<GetVisibleGraph>()(
	'plans/GetVisibleGraph',
	{
		args: {
			...GetPlanGraph.args.fields,
			showFinished: Schema.Boolean,
			collapsed: Schema.Array(Schema.String),
		},
		success: VisibleGraph,
		error: Schema.Union([GameNotFound, MissingGroupCost]),
		staleTime: 'Infinity',
	}
) {
	static readonly layer = this.toLayer(({ showFinished, collapsed, ...args }) =>
		Effect.map(GetPlanGraph.get(args), (full) => {
			const targets = args.request.targets.map((target) => target.item)
			const finished = finishedItems(full, new Set(targets))
			const shown = showFinished
				? full
				: {
						nodes: full.nodes.filter((node) => !finished.has(node.item)),
						edges: full.edges.filter(
							(edge) => !finished.has(edge.from) && !finished.has(edge.to)
						),
					}
			const visible = visibleItems(shown, targets, collapsed)
			const folded = new Set(collapsed)
			const graph =
				collapsed.length === 0
					? shown
					: {
							nodes: shown.nodes.filter((node) => visible.has(node.item)),
							edges: shown.edges.filter(
								(edge) =>
									visible.has(edge.from) &&
									visible.has(edge.to) &&
									!folded.has(edge.to)
							),
						}
			return { full, finished, shown, graph, layout: layoutInput(graph, full) }
		})
	)
}

/**
 * Items with nothing more needed that are not targets. An unused group
 * option is finished with the junctions it feeds, so it folds away with them.
 */
function finishedItems(
	plan: GraphPlan,
	targets: ReadonlySet<string>
): ReadonlySet<string> {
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
	return items
}

/** Visible topology and labels, with longest target distances from the full plan. */
function layoutInput(plan: GraphPlan, full: GraphPlan): LayoutInput {
	const consumers = new Map<string, string[]>()
	for (const edge of full.edges) {
		const items = consumers.get(edge.from) ?? []
		items.push(edge.to)
		consumers.set(edge.from, items)
	}
	const depths = new Map<string, number>()
	const depthOf = (item: string): number => {
		const known = depths.get(item)
		if (known !== undefined) return known
		const depth = Math.max(
			0,
			...(consumers.get(item) ?? []).map((consumer) => depthOf(consumer) + 1)
		)
		depths.set(item, depth)
		return depth
	}
	return {
		nodes: plan.nodes
			.map((node) => node.item)
			.sort((a, b) => a.localeCompare(b)),
		depths: Object.fromEntries(
			plan.nodes.map((node) => [node.item, depthOf(node.item)])
		),
		edges: [...plan.edges]
			.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
			.map(({ from, to, qty, note }) => ({
				from,
				to,
				label: note ?? (qty > 0 ? formatQty(qty) : ''),
			})),
	}
}
