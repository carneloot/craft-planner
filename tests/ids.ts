import { GameId, ItemId, RecipeId } from '#domain/Recipe'

/** Branded IDs for test data; the values stay plain strings at runtime. */
export const itemId = (id: string) => ItemId.make(id)
export const recipeId = (id: string) => RecipeId.make(id)
export const asGameId = (id: string) => GameId.make(id)
