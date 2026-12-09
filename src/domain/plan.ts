import type { Catalog } from './planning/catalog.ts'
import { expandPlan } from './planning/expand.ts'
import { hasCraftableShortfall, reservationsOf } from './planning/groups.ts'
import type { PlanChoices } from './planning/policy.ts'
import type { Recipe, Stack } from './Recipe.ts'

export interface PlanOptions extends PlanChoices {
	/** Items already owned, used before crafting or gathering more. */
	readonly inventory: { readonly [item: string]: number }
	/** Active batch output whose ingredients have already been consumed. Not owned. */
	readonly inProgress?: Readonly<Record<string, number>>
}

interface Supply {
	readonly item: string
	/** Total amount every consumer and target asks for. */
	readonly needed: number
	/** Owned stock used; for a group, requirement units its reserved stock covers. */
	readonly fromInventory: number
	/** Demand covered by active batches, kept separate from owned stock. */
	readonly fromInProgress?: number
}

/** An item the plan crafts with a recipe. Its crafts may be 0 when stock covers it. */
export interface CraftNode extends Supply {
	readonly kind: 'craft'
	readonly recipe: Recipe
	readonly crafts: number
	/** Crafted beyond what is needed, because recipes make fixed batches. */
	readonly surplus: number
	/** Native group members reserved for this recipe's batches. */
	readonly groupInventory: ReadonlyArray<Stack>
}

/** An item the plan gathers: a base resource, an override, or a cycle. */
export interface GatherNode extends Supply {
	readonly kind: 'gather'
	/** Amount still to go and gather. */
	readonly gather: number
}

/** An ingredient group, paid with native member stock or planned crafts. */
export interface GroupNode extends Supply {
	readonly kind: 'group'
	/** Requirement units still to gather in any member. */
	readonly gather: number
	/** Requirement units supplied by planned native-item crafts. */
	readonly fromCrafting: number
	/** Actual stock reserved for the group, in the order it was reserved. */
	readonly inventoryUsed: ReadonlyArray<Stack>
	/** The group's requirement split by the recipe that asks for it. */
	readonly uses: ReadonlyArray<GroupUse>
}

/** One recipe's share of a group requirement; consumer '' is a group target. */
export interface GroupUse {
	readonly consumer: string
	/** Requirement units the consumer asks for. */
	readonly needed: number
	/** Owned native stock reserved for it. */
	readonly stock: ReadonlyArray<Stack>
	/** Native options crafted for its shortfall. */
	readonly crafted: ReadonlyArray<Stack>
	/** Requirement units the stock covers, not the native item count. */
	readonly fromInventory: number
	/** Requirement units the crafted options supply. */
	readonly fromCrafting: number
	/** Requirement units still to gather in any member. */
	readonly gather: number
}

export type PlanNode = CraftNode | GatherNode | GroupNode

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
	readonly nodes: ReadonlyArray<PlanNode>
	readonly edges: ReadonlyArray<PlanEdge>
	/** Gathered items with the amount still to collect, largest first. */
	readonly raw: ReadonlyArray<Stack>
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
	const stockRound = expandPlan(catalog, targets, options)
	return hasCraftableShortfall(stockRound, catalog, options)
		? expandPlan(catalog, targets, options, reservationsOf(stockRound))
		: stockRound
}
