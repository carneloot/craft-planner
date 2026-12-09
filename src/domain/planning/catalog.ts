import type { IngredientGroups, Recipe } from '../Recipe.ts'

/** A game's recipes and ingredient groups, as the planner reads them. */
export interface Catalog {
	/** Recipes by output item, in the order the game data lists them. */
	readonly recipes: ReadonlyMap<string, ReadonlyArray<Recipe>>
	readonly groups: IngredientGroups
}

export function catalogOf(
	recipes: ReadonlyArray<Recipe>,
	groups: IngredientGroups = {}
): Catalog {
	const byOutput = new Map<string, Recipe[]>()
	for (const recipe of recipes) {
		const list = byOutput.get(recipe.output.item)
		if (list) list.push(recipe)
		else byOutput.set(recipe.output.item, [recipe])
	}
	return { recipes: byOutput, groups }
}
