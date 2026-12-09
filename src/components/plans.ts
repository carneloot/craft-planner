import {
	indexRecipes,
	planCrafting,
	type Plan,
	type RecipeIndex,
} from '#domain/plan'
import type { GameData } from '#domain/Recipe'
import { indexUses, type UsesIndex } from '#domain/uses'
import type { SavedPlan } from '#state/SavedPlans'

import type { ItemKind } from './ui.ts'

const indexes = new WeakMap<GameData, RecipeIndex>()

/** The game's recipes by output item, built once per game. */
export function indexFor(game: GameData) {
	let index = indexes.get(game)
	if (!index) {
		index = indexRecipes(game.recipes, game.ingredientGroups)
		indexes.set(game, index)
	}
	return index
}

const plans = new WeakMap<RecipeIndex, WeakMap<SavedPlan, Map<string, Plan>>>()

/** Active batches affect planning, but never enter a saved plan's owned inventory. */
export function planFor(
	index: RecipeIndex,
	saved: SavedPlan,
	inProgress?: Readonly<Record<string, number>>
) {
	let byPlan = plans.get(index)
	if (!byPlan) {
		byPlan = new WeakMap()
		plans.set(index, byPlan)
	}
	let byProgress = byPlan.get(saved)
	if (!byProgress) {
		byProgress = new Map()
		byPlan.set(saved, byProgress)
	}
	const key = JSON.stringify(inProgress ?? {})
	let plan = byProgress.get(key)
	if (!plan) {
		const targets = new Set(saved.targets.map((target) => target.item))
		const completedFlames = Object.keys(saved.inventory).filter(
			(item) =>
				/^progress:flame:\d+$/.test(item) &&
				saved.inventory[item]! >= 1 &&
				!targets.has(item)
		)
		plan = planCrafting(index, saved.targets, {
			...saved,
			inProgress,
			gather: [...saved.gather, ...completedFlames],
		})
		byProgress.set(key, plan)
	}
	return plan
}

/**
 * Each item's kind: the plan's targets, the items it crafts, and the items it
 * gathers. Items outside the plan count as intermediates when they have a
 * recipe.
 */
export function kindsFor(
	index: RecipeIndex,
	plan?: Plan,
	targets: ReadonlyArray<{ readonly item: string }> = []
): (item: string) => ItemKind {
	const targetItems = new Set(targets.map((target) => target.item))
	const crafted = new Map(
		plan?.nodes.map((node) => [node.item, node.recipe !== undefined])
	)
	return (item) =>
		targetItems.has(item)
			? 'target'
			: (crafted.get(item) ?? index.has(item))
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
