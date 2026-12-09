import { Record as Rec } from 'effect'

import { allocateIngredients, recipeIngredients } from './ingredients.ts'
import type { IngredientGroups, ItemId, Recipe } from './Recipe.ts'

export type Inventory = { readonly [item: ItemId]: number }

/** How much a recorded craft changes each item: positive adds, negative uses. */
export type InventoryChange = { readonly [item: ItemId]: number }

/**
 * The change from crafting `qty` of a recipe's output. Ingredients count whole
 * crafts, so 7 bars from a recipe that makes 5 uses two crafts' worth. Each
 * ingredient stops at what is owned, so counts never go below 0, and the
 * change records only what was really taken.
 */
export function craftChange(
	recipe: Recipe,
	qty: number,
	inventory: Inventory,
	groups: IngredientGroups = {}
): InventoryChange {
	const crafts = Math.ceil(qty / recipe.output.qty)
	const change: Record<ItemId, number> = {}
	const allocated = allocateIngredients(
		recipeIngredients(recipe, crafts),
		inventory,
		groups
	)
	for (const { stocks } of allocated.values())
		for (const stock of stocks)
			change[stock.item] = (change[stock.item] ?? 0) - stock.qty
	change[recipe.output.item] = (change[recipe.output.item] ?? 0) + qty
	return change
}

/** Applies a change, or reverses it with `sign` -1, keeping counts at 0 or more. */
export function applyChange(
	inventory: Inventory,
	change: InventoryChange,
	sign: 1 | -1 = 1
): Inventory {
	const next = { ...inventory }
	for (const [item, qty] of Rec.toEntries(change))
		next[item] = Math.max(0, (next[item] ?? 0) + sign * qty)
	return next
}
