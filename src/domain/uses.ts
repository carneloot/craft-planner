import { ingredientOptions } from './ingredients.ts'
import type { IngredientGroups, ItemId, Recipe } from './Recipe.ts'

export type UsesIndex = Map<ItemId, ReadonlyArray<Recipe>>

/** Recipes by each ingredient they take. */
export function indexUses(
	recipes: ReadonlyArray<Recipe>,
	groups: IngredientGroups = {}
): UsesIndex {
	const index: UsesIndex = new Map()
	for (const recipe of recipes)
		for (const input of new Set(
			recipe.inputs.flatMap((stack) => [
				stack.item,
				...ingredientOptions(stack, groups).map((option) => option.item),
			])
		))
			index.set(input, [...(index.get(input) ?? []), recipe])
	return index
}

export interface Uses {
	/** Recipes that take the item as an ingredient. */
	readonly direct: ReadonlyArray<Recipe>
	/**
	 * Items made from the item through other crafts, by the fewest crafts
	 * between them: `further[0]` takes two crafts, `further[1]` three, and so
	 * on. Items the direct recipes make are left out, as is the item itself.
	 */
	readonly further: ReadonlyArray<ReadonlyArray<ItemId>>
}

/** Everything that can be made from `item`, directly or further on. */
export function usesOf(index: UsesIndex, item: ItemId): Uses {
	const direct = index.get(item) ?? []
	const seen = new Set([item])
	let frontier = [...new Set(direct.map((recipe) => recipe.output.item))]
	for (const made of frontier) seen.add(made)
	const further: ItemId[][] = []
	while (frontier.length > 0) {
		const next: ItemId[] = []
		for (const from of frontier)
			for (const recipe of index.get(from) ?? []) {
				const made = recipe.output.item
				if (seen.has(made)) continue
				seen.add(made)
				next.push(made)
			}
		if (next.length > 0) further.push(next.sort())
		frontier = next
	}
	return { direct, further }
}
