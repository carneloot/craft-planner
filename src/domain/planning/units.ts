import { ingredientOptions } from '../ingredients.ts'
import type { IngredientGroups, ItemId, Stack } from '../Recipe.ts'

/**
 * Group requirement units that native stacks pay, for a recipe that needs
 * `perBatch` of the group per craft. Stock of the group item itself counts
 * one for one; a weighted option pays `perBatch` units per its native cost.
 */
export function groupUnits(
	group: ItemId,
	perBatch: number,
	stocks: ReadonlyArray<Stack>,
	groups: IngredientGroups
): number {
	const costs = ingredientOptions({ item: group, qty: perBatch }, groups)
	return stocks.reduce(
		(sum, stock) =>
			sum +
			stock.qty *
				(stock.item === group
					? 1
					: perBatch / costs.find((cost) => cost.item === stock.item)!.qty),
		0
	)
}
