import type { Plan } from '#domain/plan'
import { type Catalog, gameCatalog } from '#domain/planning/catalog'
import type { GameData, GameId, ItemId } from '#domain/Recipe'
import { indexUses, type UsesIndex } from '#domain/uses'
import type { SavedPlan } from '#state/SavedPlans'

import type { ItemKind } from './ui.ts'

/** The game's recipes and groups for the planner, built once per game. */
export const catalogFor = gameCatalog

/**
 * Each item's kind: the plan's targets, the items it crafts, and the items it
 * gathers. Items outside the plan count as intermediates when they have a
 * recipe.
 */
export function kindsFor(
	catalog: Catalog,
	plan?: Plan,
	targets: ReadonlyArray<{ readonly item: ItemId }> = []
): (item: ItemId) => ItemKind {
	const targetItems = new Set(targets.map((target) => target.item))
	const crafted = new Map(
		plan?.nodes.map((node) => [node.item, node.kind === 'craft'])
	)
	return (item) =>
		targetItems.has(item)
			? 'target'
			: (crafted.get(item) ?? catalog.recipes.has(item))
				? 'intermediate'
				: 'base'
}

const usesIndexes = new WeakMap<GameData, UsesIndex>()

/** The game's recipes by ingredient, built once per game. */
export function usesIndexFor(game: GameData) {
	let index = usesIndexes.get(game)
	if (!index) {
		index = indexUses(game.recipes, game.ingredientGroups)
		usesIndexes.set(game, index)
	}
	return index
}

/** GetPlan arguments for a saved plan: only what the planner reads, so moving graph nodes never re-plans. */
export function planArgs(
	gameId: GameId,
	saved: SavedPlan,
	inProgress?: Readonly<Record<ItemId, number>>
) {
	return {
		gameId,
		request: {
			targets: saved.targets,
			recipeChoice: saved.recipeChoice,
			...(saved.recipeSplit ? { recipeSplit: saved.recipeSplit } : {}),
			...(saved.ingredientChoice
				? { ingredientChoice: saved.ingredientChoice }
				: {}),
			...(saved.ingredientSplit
				? { ingredientSplit: saved.ingredientSplit }
				: {}),
			gather: saved.gather,
			inventory: saved.inventory,
		},
		...(inProgress ? { inProgress } : {}),
	}
}
