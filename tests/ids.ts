import { BaseId, ContainerId, ExportItemId } from '#domain/inventory'
import { EngineRecipeId, GameId, ItemId, RecipeId } from '#domain/Recipe'
import { RoomId } from '#domain/room'
import { PlanTabId } from '#state/SavedPlans'

/** Branded IDs for test data; the values stay plain strings at runtime. */
export const itemId = (id: string) => ItemId.make(id)
export const recipeId = (id: string) => RecipeId.make(id)
export const asGameId = (id: string) => GameId.make(id)
export const engineRecipeId = (id: string) => EngineRecipeId.make(id)
export const containerId = (id: string) => ContainerId.make(id)
export const baseId = (id: string) => BaseId.make(id)
export const exportItemId = (id: string) => ExportItemId.make(id)
export const planTabId = (id: string) => PlanTabId.make(id)
export const asRoomId = (id: string) => RoomId.make(id)
