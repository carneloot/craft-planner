import { type IngredientNeed, recipeIngredients } from '../ingredients.ts'
import type { CraftNode, Plan, PlanNode } from '../plan.ts'
import type { Stack } from '../Recipe.ts'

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
					!(node.kind === 'group' && node.fromCrafting) &&
					!raw.has(node.item)
			)
			.map((node) => ({ item: node.item, qty: 0 })),
	]
}

/** What a node still has to be paid with: its crafts' ingredients, its consumers' group needs, or itself. */
export function ingredientNeeds(
	plan: Plan,
	node: PlanNode
): ReadonlyArray<IngredientNeed> {
	if (node.kind === 'craft' && node.crafts > 0)
		return recipeIngredients(node.recipe, node.crafts)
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
export function needConsumers(plan: Plan, node: PlanNode): ReadonlySet<string> {
	return new Set(
		node.kind === 'craft' && node.crafts > 0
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
	inventory: Readonly<Record<string, number>>
): Record<string, number> {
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
