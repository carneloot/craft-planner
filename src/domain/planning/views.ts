import { Schema } from 'effect'

import {
	Consumer,
	type IngredientNeed,
	ingredientOptions,
	recipeIngredients,
} from '../ingredients.ts'
import {
	type CraftNode,
	GatherShare,
	type Plan,
	type PlanNode,
} from '../plan.ts'
import { type IngredientGroups, ItemId, type Recipe, Stack } from '../Recipe.ts'

/** The plan's crafting steps, each ingredient's step after its consumers. */
export const craftSteps = (plan: Plan): ReadonlyArray<CraftNode> =>
	plan.nodes.filter((node) => node.kind === 'craft')

/**
 * Items to gather, largest first, then gathered plan items with nothing left
 * to collect. Groups that planned crafts fully cover are left out.
 */
export function materials(plan: Plan): ReadonlyArray<Stack> {
	const raw = new Set(plan.raw.map((stack) => stack.item))
	return [
		...plan.raw,
		...plan.nodes
			.filter(
				(node) =>
					node.kind !== 'craft' &&
					!(node.kind === 'group' && (node.fromCrafting || node.gather > 0)) &&
					!raw.has(node.item)
			)
			.map((node) => ({ item: node.item, qty: 0 })),
	]
}

/**
 * What the plan asks of an item to gather, and how much owned stock covers:
 * its own node, plus any group gathering it as a chosen member, counting the
 * member stock the group reserved.
 */
export function gatherDemand(
	plan: Plan,
	item: ItemId
): { readonly needed: number; readonly fromInventory: number } {
	let needed = 0
	let fromInventory = 0
	for (const node of plan.nodes) {
		if (node.item === item) {
			needed += node.needed
			fromInventory += node.fromInventory
		}
		// A group's own "any kind" remainder is already in its needed.
		if (node.kind !== 'group' || node.item === item) continue
		const shares = node.uses.flatMap(
			(use) => use.gatherAs?.filter((share) => share.item === item) ?? []
		)
		if (shares.length === 0) continue
		const reserved = node.inventoryUsed
			.filter((stack) => stack.item === item)
			.reduce((sum, stack) => sum + stack.qty, 0)
		for (const share of shares) {
			needed += share.qty
			fromInventory += share.owned
		}
		needed += reserved
		fromInventory += reserved
	}
	return { needed, fromInventory }
}

/** Every recipe a craft node uses, the main one first, with its crafts. */
export const recipeShares = (node: {
	readonly recipe: Recipe
	readonly crafts: number
	readonly shares?: ReadonlyArray<{
		readonly recipe: Recipe
		readonly crafts: number
	}>
}) => [
	...(node.crafts > 0 || !node.shares?.length
		? [{ recipe: node.recipe, crafts: node.crafts }]
		: []),
	...(node.shares ?? []),
]

/** What a node still has to be paid with: its crafts' ingredients, its consumers' group needs, or itself. */
export function ingredientNeeds(
	plan: Plan,
	node: PlanNode
): ReadonlyArray<IngredientNeed> {
	if (node.kind === 'craft' && recipeShares(node).some((s) => s.crafts > 0))
		return recipeShares(node).flatMap((share) =>
			recipeIngredients(share.recipe, share.crafts)
		)
	if (node.kind === 'group')
		return plan.nodes.flatMap((consumer) =>
			consumer.kind === 'craft'
				? recipeIngredients(consumer.recipe, consumer.crafts).filter(
						(input) => input.item === node.item
					)
				: []
		)
	return [{ item: node.item, qty: node.needed }]
}

/** The items whose crafts consume a node's needs. */
export function needConsumers(plan: Plan, node: PlanNode): ReadonlySet<ItemId> {
	return new Set(
		node.kind === 'craft' && recipeShares(node).some((s) => s.crafts > 0)
			? [node.item]
			: plan.edges
					.filter((edge) => edge.from === node.item)
					.map((edge) => edge.to)
	)
}

/**
 * Stock free for crafting `node` now: what the rest of the plan reserved is
 * taken out, except exact demand the craft's own `inputs` account for. A
 * shared group can have different costs in each consuming recipe.
 */
export function stockForCraft(
	plan: Plan,
	node: CraftNode,
	inputs: ReadonlyArray<Stack>,
	inventory: Readonly<Record<ItemId, number>>
): Record<ItemId, number> {
	const available = { ...inventory }
	for (const other of plan.nodes) {
		if (other.kind !== 'group') {
			const ownDemand = inputs
				.filter((input) => input.item === other.item)
				.reduce((sum, input) => sum + input.qty, 0)
			available[other.item] = Math.max(
				0,
				(available[other.item] ?? 0) -
					Math.max(0, other.fromInventory - ownDemand)
			)
		}
		if (other.kind === 'craft' && other.item !== node.item)
			for (const stock of other.groupInventory)
				available[stock.item] = Math.max(
					0,
					(available[stock.item] ?? 0) - stock.qty
				)
	}
	return available
}

/** One recipe's requirement for a group, where its stock and crafts meet. */
export const GroupJunction = Schema.Struct({
	group: ItemId,
	consumer: Consumer,
	mode: Schema.Literals(['units', 'oneKind', 'batches']),
	/** Recipe batches, and the group amount each one needs. */
	batches: Schema.Number,
	perBatch: Schema.Number,
	/** Native costs per batch. */
	options: Schema.Array(Stack),
	/** Requirement units: asked for, covered by stock, crafted, still to gather. */
	needed: Schema.Number,
	fromInventory: Schema.Number,
	fromCrafting: Schema.Number,
	gather: Schema.Number,
	coveredBatches: Schema.Number,
	/** Reserved stock and planned crafts, one stack per native item. */
	stock: Schema.Array(Stack),
	crafted: Schema.Array(Stack),
	/** The gather by chosen member; absent when any kind will do. */
	gatherAs: Schema.optionalKey(Schema.Array(GatherShare)),
})
export type GroupJunction = typeof GroupJunction.Type

const byItem = (stacks: ReadonlyArray<Stack>): ReadonlyArray<Stack> => {
	const totals = new Map<ItemId, number>()
	for (const stack of stacks)
		totals.set(stack.item, (totals.get(stack.item) ?? 0) + stack.qty)
	return [...totals].map(([item, qty]) => ({ item, qty }))
}

/**
 * The junction between a group and a recipe that crafts with it, or
 * undefined when the item is not a group or the consumer not a craft.
 */
export function groupJunction(
	plan: Plan,
	groups: IngredientGroups,
	group: ItemId,
	consumer: Consumer
): GroupJunction | undefined {
	const definition = groups[group]
	const node = plan.nodes.find((node) => node.item === group)
	const recipeNode = plan.nodes.find((node) => node.item === consumer)
	if (!definition || node?.kind !== 'group' || recipeNode?.kind !== 'craft')
		return undefined
	const input = recipeNode.recipe.inputs.find((input) => input.item === group)
	if (!input) return undefined
	const use = node.uses.find((use) => use.consumer === consumer)
	const fromInventory = use?.fromInventory ?? 0
	return {
		group,
		consumer,
		mode: definition.mode,
		batches: recipeNode.crafts,
		perBatch: input.qty,
		options: ingredientOptions(input, groups),
		needed: use?.needed ?? 0,
		fromInventory,
		fromCrafting: use?.fromCrafting ?? 0,
		gather: use?.gather ?? 0,
		coveredBatches: fromInventory / input.qty,
		stock: byItem(use?.stock ?? []),
		crafted: byItem(use?.crafted ?? []),
		...(use?.gatherAs ? { gatherAs: use.gatherAs } : {}),
	}
}
