import { Schema } from 'effect'

import { ingredientOptions } from '../ingredients.ts'
import { ItemId, type Recipe, RecipeId, type Stack } from '../Recipe.ts'
import type { Catalog } from './catalog.ts'

/** The group option chosen for a shortfall; '' picks automatically. */
export const IngredientChoice = Schema.Union([ItemId, Schema.Literal('')])
export type IngredientChoice = typeof IngredientChoice.Type

/** Crafts of one extra recipe for an item; its main recipe crafts the rest. */
export const RecipeShare = Schema.Struct({
	recipe: RecipeId,
	crafts: Schema.Number,
})
export type RecipeShare = typeof RecipeShare.Type

/** Group units of a shortfall gathered as one member instead of any kind. */
export const IngredientShare = Schema.Struct({
	item: ItemId,
	qty: Schema.Number,
})
export type IngredientShare = typeof IngredientShare.Type

export const PlanChoices = Schema.Struct({
	/** Recipe ID to use per item; the first non-explicit recipe otherwise. */
	recipeChoice: Schema.Record(ItemId, RecipeId),
	/** Extra recipes per item, used in order before the main recipe; absent in older plans. */
	recipeSplit: Schema.optionalKey(
		Schema.Record(ItemId, Schema.Array(RecipeShare))
	),
	/** Native item to craft for a group shortfall, opting into its recipe if needed. */
	ingredientChoice: Schema.optionalKey(Schema.Record(ItemId, IngredientChoice)),
	/**
	 * Members that gather part of a group's shortfall, used in order; the
	 * chosen member, or any kind, gathers the rest. Absent in older plans.
	 */
	ingredientSplit: Schema.optionalKey(
		Schema.Record(ItemId, Schema.Array(IngredientShare))
	),
	/** Items to gather even though they have a recipe. */
	gather: Schema.Array(ItemId),
})
export type PlanChoices = typeof PlanChoices.Type

export interface RecipePolicy {
	/** The recipe the plan crafts the item with, or undefined to gather it. */
	readonly recipeFor: (item: ItemId) => Recipe | undefined
	/**
	 * Extra recipes that make part of an item, with their crafts. Recipes with
	 * group ingredients stay out, because group stock is planned per item.
	 */
	readonly sharesFor: (
		item: ItemId
	) => ReadonlyArray<{ readonly recipe: Recipe; readonly crafts: number }>
	/** A group requirement's native options that have a usable recipe, in group order. */
	readonly craftOptions: (input: Stack) => ReadonlyArray<Stack>
	/**
	 * The option to craft for a group shortfall: the chosen one, or the first.
	 * None when the chosen member is one to gather.
	 */
	readonly craftOption: (input: Stack) => Stack | undefined
	/**
	 * How a group's shortfall is gathered: members in `shares` take their
	 * units first, and `rest` gathers what is left; `rest` is the group
	 * itself when any kind will do.
	 */
	readonly gatherAs: (group: ItemId) => {
		readonly shares: ReadonlyArray<IngredientShare>
		readonly rest: ItemId
	}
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
	const recipeFor = (item: ItemId) => {
		if (Object.hasOwn(groups, item)) return undefined
		if (gather.has(item)) return undefined
		const options = recipes.get(item)
		const chosen = choices.recipeChoice[item]
		return (
			options?.find((recipe) => recipe.id === chosen) ??
			options?.find((recipe) => !recipe.explicitOnly) ??
			(selectedIngredients.has(item) ? options?.[0] : undefined)
		)
	}
	return {
		recipeFor,
		sharesFor: (item) => {
			const main = recipeFor(item)
			if (!main) return []
			return (choices.recipeSplit?.[item] ?? []).flatMap((share) => {
				const recipe = recipes
					.get(item)
					?.find((recipe) => recipe.id === share.recipe)
				return recipe &&
					recipe !== main &&
					share.crafts > 0 &&
					!recipe.inputs.some((input) => Object.hasOwn(groups, input.item))
					? [{ recipe, crafts: share.crafts }]
					: []
			})
		},
		craftOptions,
		craftOption: (input) => {
			if (gather.has(input.item)) return undefined
			const craftable = craftOptions(input)
			const chosen = choices.ingredientChoice?.[input.item]
			// A chosen member without a recipe is gathered, never swapped for a craft.
			if (chosen && !recipes.has(chosen)) return undefined
			return craftable.find((option) => option.item === chosen) ?? craftable[0]
		},
		gatherAs: (group) => {
			const chosen = choices.ingredientChoice?.[group]
			return {
				shares: (choices.ingredientSplit?.[group] ?? []).filter(
					(share) => share.item !== chosen && share.qty > 0
				),
				rest: chosen || group,
			}
		},
	}
}
