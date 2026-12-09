import { groupMembers } from './ingredients.ts'
import type { Catalog } from './planning/catalog.ts'
import { expandPlan } from './planning/expand.ts'
import type { PlanChoices } from './planning/policy.ts'
import type { Recipe, Stack } from './Recipe.ts'

export interface PlanOptions extends PlanChoices {
	/** Items already owned, used before crafting or gathering more. */
	readonly inventory: { readonly [item: string]: number }
	/** Active batch output whose ingredients have already been consumed. Not owned. */
	readonly inProgress?: Readonly<Record<string, number>>
}

export interface PlanNode {
	item: string
	/** Total amount every consumer and target asks for. */
	needed: number
	fromInventory: number
	/** Demand covered by active batches, kept separate from owned stock. */
	fromInProgress?: number
	/** Group requirement units supplied by planned native-item crafts. */
	fromCrafting?: number
	/** Actual stock reserved for a group, rather than a duplicate group total. */
	inventoryUsed?: ReadonlyArray<Stack>
	/** Native group members reserved for this recipe's batches. */
	groupInventory?: ReadonlyArray<Stack>
	/** A group's reserved native stock, split by the recipe it was reserved for. */
	inventoryByConsumer?: { readonly [consumer: string]: ReadonlyArray<Stack> }
	/** Set when the plan crafts this item; absent for gathered items. */
	recipe?: Recipe
	crafts: number
	/** Crafted beyond what is needed, because recipes make fixed batches. */
	surplus: number
	/** Amount to go and gather; 0 for crafted items. */
	gather: number
}

export interface PlanEdge {
	/** The ingredient. */
	from: string
	/** The item it is crafted into. */
	to: string
	qty: number
	/** For a crafted group option, the recipe whose requirement it supplies. */
	consumer?: string
}

export interface Plan {
	/** Consumers before their ingredients: targets first, raw items last. */
	nodes: PlanNode[]
	edges: PlanEdge[]
	/** Gathered items with the amount still to collect, largest first. */
	raw: Stack[]
}

/**
 * Expands targets into a crafting plan. Demand for an item is summed over
 * every consumer before its batches are rounded up, so two recipes that both
 * need Copper Bars share one smelting run instead of rounding up twice.
 */
export function planCrafting(
	catalog: Catalog,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions
): Plan {
	const stockPlan = expandPlan(catalog, targets, options)
	return stockPlan.nodes.some(
		(node) =>
			node.gather > 0 &&
			!options.gather.includes(node.item) &&
			groupMembers(catalog.groups[node.item]).some((item) =>
				catalog.recipes.has(item)
			)
	)
		? expandPlan(catalog, targets, options, stockPlan)
		: stockPlan
}
