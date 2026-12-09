import { Schema } from 'effect'

import { ingredientOptions } from '../ingredients.ts'
import { ItemId, type Recipe, RecipeId, type Stack } from '../Recipe.ts'
import type { Catalog } from './catalog.ts'

/** The group option chosen for a shortfall; '' picks automatically. */
export const IngredientChoice = Schema.Union([ItemId, Schema.Literal('')])
export type IngredientChoice = typeof IngredientChoice.Type

export const PlanChoices = Schema.Struct({
	/** Recipe ID to use per item; the first non-explicit recipe otherwise. */
	recipeChoice: Schema.Record(ItemId, RecipeId),
	/** Native item to craft for a group shortfall, opting into its recipe if needed. */
	ingredientChoice: Schema.optionalKey(Schema.Record(ItemId, IngredientChoice)),
	/** Items to gather even though they have a recipe. */
	gather: Schema.Array(ItemId),
})
export type PlanChoices = typeof PlanChoices.Type

export interface RecipePolicy {
	/** The recipe the plan crafts the item with, or undefined to gather it. */
	readonly recipeFor: (item: ItemId) => Recipe | undefined
	/** A group requirement's native options that have a usable recipe, in group order. */
	readonly craftOptions: (input: Stack) => ReadonlyArray<Stack>
	/** The option to craft for a group shortfall: the chosen one, or the first. */
	readonly craftOption: (input: Stack) => Stack | undefined
}

/** Every rule for which recipe or group option the plan uses. */
export function recipePolicy(
	{ recipes, groups }: Catalog,
	choices: PlanChoices
): RecipePolicy {
	const gather = new Set(choices.gather)
	const selectedIngredients = new Set(
		Object.values(choices.ingredientChoice ?? {})
	)
	const craftOptions = (input: Stack) =>
		ingredientOptions(input, groups).filter((option) =>
			recipes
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
			const options = recipes.get(item)
			const chosen = choices.recipeChoice[item]
			return (
				options?.find((recipe) => recipe.id === chosen) ??
				options?.find((recipe) => !recipe.explicitOnly) ??
				(selectedIngredients.has(item) ? options?.[0] : undefined)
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
