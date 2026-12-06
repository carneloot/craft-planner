import {
	indexRecipes,
	planCrafting,
	type Plan,
	type RecipeIndex,
} from '#domain/plan'
import type { GameData } from '#domain/Recipe'
import { indexUses, type UsesIndex } from '#domain/uses'
import type { SavedPlan } from '#state/SavedPlans'

const indexes = new WeakMap<GameData, RecipeIndex>()

/** The game's recipes by output item, built once per game. */
export function indexFor(game: GameData) {
	let index = indexes.get(game)
	if (!index) {
		index = indexRecipes(game.recipes)
		indexes.set(game, index)
	}
	return index
}

const plans = new WeakMap<RecipeIndex, WeakMap<SavedPlan, Plan>>()

/** The plan for a saved plan, computed once per saved value. */
export function planFor(index: RecipeIndex, saved: SavedPlan) {
	let byPlan = plans.get(index)
	if (!byPlan) {
		byPlan = new WeakMap()
		plans.set(index, byPlan)
	}
	let plan = byPlan.get(saved)
	if (!plan) {
		plan = planCrafting(index, saved.targets, saved)
		byPlan.set(saved, plan)
	}
	return plan
}

const usesIndexes = new WeakMap<GameData, UsesIndex>()

/** The game's recipes by ingredient, built once per game. */
export function usesIndexFor(game: GameData) {
	let index = usesIndexes.get(game)
	if (!index) {
		index = indexUses(game.recipes)
		usesIndexes.set(game, index)
	}
	return index
}
