import { Result, Schema } from 'effect'

import { Consumer, MissingGroupCost } from './ingredients.ts'
import type { Catalog } from './planning/catalog.ts'
import { expandPlan } from './planning/expand.ts'
import { hasCraftableShortfall, reservationsOf } from './planning/groups.ts'
import { PlanChoices } from './planning/policy.ts'
import { ItemId, Recipe, RecipeId, Stack } from './Recipe.ts'

export const PlanOptions = Schema.Struct({
	...PlanChoices.fields,
	/** Items already owned, used before crafting or gathering more. */
	inventory: Schema.Record(ItemId, Schema.Number),
	/** Active batch output whose ingredients have already been consumed. Not owned. */
	inProgress: Schema.optionalKey(Schema.Record(ItemId, Schema.Number)),
})
export type PlanOptions = typeof PlanOptions.Type

const Supply = Schema.Struct({
	item: ItemId,
	/** Total amount every consumer and target asks for. */
	needed: Schema.Number,
	/** Owned stock used; for a group, requirement units its reserved stock covers. */
	fromInventory: Schema.Number,
	/** Demand covered by active batches, kept separate from owned stock. */
	fromInProgress: Schema.optionalKey(Schema.Number),
})

/** An item the plan crafts with a recipe. Its crafts may be 0 when stock covers it. */
export const CraftNode = Schema.Struct({
	kind: Schema.Literal('craft'),
	...Supply.fields,
	recipe: Recipe,
	crafts: Schema.Number,
	/** Crafted beyond what is needed, because recipes make fixed batches. */
	surplus: Schema.Number,
	/** Native group members reserved for this recipe's batches. */
	groupInventory: Schema.Array(Stack),
	/** Extra recipes that make part of the item; `recipe` and `crafts` make the rest. */
	shares: Schema.optionalKey(
		Schema.Array(Schema.Struct({ recipe: Recipe, crafts: Schema.Number }))
	),
})
export type CraftNode = typeof CraftNode.Type

/** An item the plan gathers: a base resource, an override, or a cycle. */
export const GatherNode = Schema.Struct({
	kind: Schema.Literal('gather'),
	...Supply.fields,
	/** Amount still to go and gather. */
	gather: Schema.Number,
})
export type GatherNode = typeof GatherNode.Type

/** One recipe's share of a group requirement; consumer '' is a group target. */
/**
 * Requirement units one member supplies for a group's gather. `owned` of
 * them come from stock the group could not reserve, such as a partial batch.
 */
export const GatherShare = Schema.Struct({
	item: ItemId,
	qty: Schema.Number,
	owned: Schema.Number,
})
export type GatherShare = typeof GatherShare.Type

export const GroupUse = Schema.Struct({
	consumer: Consumer,
	/** Requirement units the consumer asks for. */
	needed: Schema.Number,
	/** Owned native stock reserved for it. */
	stock: Schema.Array(Stack),
	/** Native options crafted for its shortfall. */
	crafted: Schema.Array(Stack),
	/** Requirement units the stock covers, not the native item count. */
	fromInventory: Schema.Number,
	/** Requirement units the crafted options supply. */
	fromCrafting: Schema.Number,
	/** Requirement units still to gather in any member. */
	gather: Schema.Number,
	/**
	 * The gather by member chosen for it; the group's own ID gathers any kind.
	 * Absent when it all gathers as any kind.
	 */
	gatherAs: Schema.optionalKey(Schema.Array(GatherShare)),
})
export type GroupUse = typeof GroupUse.Type

/** An ingredient group, paid with native member stock or planned crafts. */
export const GroupNode = Schema.Struct({
	kind: Schema.Literal('group'),
	...Supply.fields,
	/** Requirement units still to gather in any member. */
	gather: Schema.Number,
	/** Requirement units supplied by planned native-item crafts. */
	fromCrafting: Schema.Number,
	/** Actual stock reserved for the group, in the order it was reserved. */
	inventoryUsed: Schema.Array(Stack),
	/** The group's requirement split by the recipe that asks for it. */
	uses: Schema.Array(GroupUse),
})
export type GroupNode = typeof GroupNode.Type

export const PlanNode = Schema.Union([CraftNode, GatherNode, GroupNode])
export type PlanNode = typeof PlanNode.Type

export const PlanEdge = Schema.Struct({
	/** The ingredient. */
	from: ItemId,
	/** The item it is crafted into. */
	to: ItemId,
	qty: Schema.Number,
	/** For a crafted group option, the recipe whose requirement it supplies. */
	consumer: Schema.optionalKey(ItemId),
	/** Set when an extra recipe, not the item's main one, uses the ingredient. */
	recipe: Schema.optionalKey(RecipeId),
})
export type PlanEdge = typeof PlanEdge.Type

export const Plan = Schema.Struct({
	/** Consumers before their ingredients: targets first, raw items last. */
	nodes: Schema.Array(PlanNode),
	edges: Schema.Array(PlanEdge),
	/** Gathered items with the amount still to collect, largest first. */
	raw: Schema.Array(Stack),
})
export type Plan = typeof Plan.Type

/**
 * Expands targets into a crafting plan. Demand for an item is summed over
 * every consumer before its batches are rounded up, so two recipes that both
 * need Copper Bars share one smelting run instead of rounding up twice.
 */
export function planCrafting(
	catalog: Catalog,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions
): Result.Result<Plan, MissingGroupCost> {
	try {
		const stockRound = expandPlan(catalog, targets, options)
		return Result.succeed(
			hasCraftableShortfall(stockRound, catalog, options)
				? expandPlan(catalog, targets, options, reservationsOf(stockRound))
				: stockRound
		)
	} catch (error) {
		if (error instanceof MissingGroupCost) return Result.fail(error)
		throw error
	}
}
