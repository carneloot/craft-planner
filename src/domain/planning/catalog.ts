import { Schema } from 'effect'

import { IngredientGroups, ItemId, Recipe } from '../Recipe.ts'

/** A game's recipes and ingredient groups, as the planner reads them. */
export const Catalog = Schema.Struct({
	/** Recipes by output item, in the order the game data lists them. */
	recipes: Schema.ReadonlyMap(ItemId, Schema.Array(Recipe)),
	groups: IngredientGroups,
})
export type Catalog = typeof Catalog.Type

export function catalogOf(
	recipes: ReadonlyArray<Recipe>,
	groups: IngredientGroups = {}
): Catalog {
	const byOutput = new Map<ItemId, Recipe[]>()
	for (const recipe of recipes) {
		const list = byOutput.get(recipe.output.item)
		if (list) list.push(recipe)
		else byOutput.set(recipe.output.item, [recipe])
	}
	return { recipes: byOutput, groups }
}
