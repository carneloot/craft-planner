import { planCrafting, type Plan } from '#domain/plan'
import { type Catalog, gameCatalog } from '#domain/planning/catalog'
import { planOptions } from '#domain/planning/request'
import type { GameData, GameId, ItemId } from '#domain/Recipe'
import { indexUses, type UsesIndex } from '#domain/uses'
import type { SavedPlan } from '#state/SavedPlans'
import { Result } from 'effect'

import type { ItemKind } from './ui.ts'

/** The game's recipes and groups for the planner, built once per game. */
export const catalogFor = gameCatalog

const plans = new WeakMap<Catalog, WeakMap<SavedPlan, Map<string, Plan>>>()

/** The saved plan's plan, cached per catalog, saved plan, and active batches. */
export function planFor(
	catalog: Catalog,
	saved: SavedPlan,
	inProgress?: Readonly<Record<ItemId, number>>
) {
	let byPlan = plans.get(catalog)
	if (!byPlan) {
		byPlan = new WeakMap()
		plans.set(catalog, byPlan)
	}
	let byProgress = byPlan.get(saved)
	if (!byProgress) {
		byProgress = new Map()
		byPlan.set(saved, byProgress)
	}
	const key = JSON.stringify(inProgress ?? {})
	let plan = byProgress.get(key)
	if (!plan) {
		plan = Result.getOrThrow(
			planCrafting(catalog, saved.targets, planOptions(saved, inProgress))
		)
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
			...(saved.ingredientChoice
				? { ingredientChoice: saved.ingredientChoice }
				: {}),
			gather: saved.gather,
			inventory: saved.inventory,
		},
		...(inProgress ? { inProgress } : {}),
	}
}
