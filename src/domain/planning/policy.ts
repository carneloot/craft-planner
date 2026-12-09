import { ingredientOptions } from '../ingredients.ts'
import type { RecipeIndex } from '../plan.ts'
import type { IngredientGroups, Recipe, Stack } from '../Recipe.ts'

export interface PlanChoices {
	/** Recipe ID to use per item; the first non-explicit recipe otherwise. */
	readonly recipeChoice: { readonly [item: string]: string }
	/** Native item to craft for a group shortfall, opting into its recipe if needed. */
	readonly ingredientChoice?: { readonly [group: string]: string }
	/** Items to gather even though they have a recipe. */
	readonly gather: ReadonlyArray<string>
}

export interface RecipePolicy {
	/** The recipe the plan crafts the item with, or undefined to gather it. */
	readonly recipeFor: (item: string) => Recipe | undefined
	/** A group requirement's native options that have a usable recipe, in group order. */
	readonly craftOptions: (input: Stack) => ReadonlyArray<Stack>
	/** The option to craft for a group shortfall: the chosen one, or the first. */
	readonly craftOption: (input: Stack) => Stack | undefined
}

/** Every rule for which recipe or group option the plan uses. */
export function recipePolicy(
	index: RecipeIndex,
	groups: IngredientGroups,
	choices: PlanChoices
): RecipePolicy {
	const gather = new Set(choices.gather)
	const selectedIngredients = new Set(
		Object.values(choices.ingredientChoice ?? {})
	)
	const craftOptions = (input: Stack) =>
		ingredientOptions(input, groups).filter((option) =>
			index
				.get(option.item)
				?.some(
					(recipe) =>
						!recipe.explicitOnly ||
						recipe.id === choices.recipeChoice[option.item] ||
						option.item === choices.ingredientChoice?.[input.item]
				)
		)
	return {
		recipeFor: (item) => {
			if (Object.hasOwn(groups, item)) return undefined
			if (gather.has(item)) return undefined
			const recipes = index.get(item)
			const chosen = choices.recipeChoice[item]
			return (
				recipes?.find((recipe) => recipe.id === chosen) ??
				recipes?.find((recipe) => !recipe.explicitOnly) ??
				(selectedIngredients.has(item) ? recipes?.[0] : undefined)
			)
		},
		craftOptions,
		craftOption: (input) => {
			if (gather.has(input.item)) return undefined
			const craftable = craftOptions(input)
			return (
				craftable.find(
					(option) => option.item === choices.ingredientChoice?.[input.item]
				) ?? craftable[0]
			)
		},
	}
}
