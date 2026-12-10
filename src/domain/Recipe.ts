import { Schema } from 'effect'

/**
 * Game-agnostic recipe data. Every game ships one `GameData` file; the
 * planner and UI only depend on these Schemas.
 */

/** A stable item ID. Ingredient groups are items too, so a group ID is one. */
export const ItemId = Schema.String.pipe(Schema.brand('ItemId'))
export type ItemId = typeof ItemId.Type

export const RecipeId = Schema.String.pipe(Schema.brand('RecipeId'))
export type RecipeId = typeof RecipeId.Type

/** A game's stable ID, which also names its recipe file. */
export const GameId = Schema.String.pipe(Schema.brand('GameId'))
export type GameId = typeof GameId.Type

/** A numeric engine recipe ID, as live workstation exports report it. */
export const EngineRecipeId = Schema.String.pipe(Schema.brand('EngineRecipeId'))
export type EngineRecipeId = typeof EngineRecipeId.Type

export const Stack = Schema.Struct({ item: ItemId, qty: Schema.Number })
export type Stack = Schema.Schema.Type<typeof Stack>

export const IngredientGroup = Schema.Union([
	/** Members can mix freely, one item per required group unit. */
	Schema.Struct({
		mode: Schema.Literal('units'),
		members: Schema.Array(ItemId),
	}),
	/** Each batch pays the full amount with a single member, never a mix. */
	Schema.Struct({
		mode: Schema.Literal('oneKind'),
		members: Schema.Array(ItemId),
	}),
	/** Exact native costs keyed by the required group amount for one batch. */
	Schema.Struct({
		mode: Schema.Literal('batches'),
		costs: Schema.Record(Schema.String, Schema.Array(Stack)),
	}),
])
export type IngredientGroup = typeof IngredientGroup.Type

/** Group definitions own both membership and consumption costs. */
export const IngredientGroups = Schema.Record(ItemId, IngredientGroup)
export type IngredientGroups = typeof IngredientGroups.Type

export const Recipe = Schema.Struct({
	id: RecipeId,
	output: Stack,
	inputs: Schema.Array(Stack),
	/** Crafters and workshops needed, in the order the game lists them. */
	stations: Schema.Array(Schema.String),
	/** Trades and conversions used only when the user selects this recipe. */
	explicitOnly: Schema.optionalKey(Schema.Boolean),
	/** Crafting duration for one batch, encoded as an ISO 8601 duration. */
	time: Schema.optionalKey(Schema.DurationFromIsoString),
	/** Sequential equipment upgrades can share one graph card. */
	upgrade: Schema.optionalKey(
		Schema.Struct({
			base: ItemId,
			previous: ItemId,
			level: Schema.Number,
			path: Schema.String,
		})
	),
})
export type Recipe = Schema.Schema.Type<typeof Recipe>

export const GameData = Schema.Struct({
	id: GameId,
	name: Schema.String,
	source: Schema.Struct({
		name: Schema.String,
		url: Schema.String,
		license: Schema.String,
		/** Other sources the importer combined, each at the version it read. */
		inputs: Schema.optionalKey(
			Schema.Array(Schema.Struct({ name: Schema.String, url: Schema.String }))
		),
	}),
	importedAt: Schema.String,
	/** Stable item IDs mapped to display labels, independent of recipe references. */
	items: Schema.Record(ItemId, Schema.Struct({ name: Schema.String })),
	recipes: Schema.Array(Recipe),
	ingredientGroups: Schema.optionalKey(IngredientGroups),
	/** Numeric engine recipe IDs mapped to output item IDs for live workstation status. */
	recipeOutputs: Schema.optionalKey(Schema.Record(EngineRecipeId, ItemId)),
})
export type GameData = Schema.Schema.Type<typeof GameData>

/** Labels are presentation only; recipes and saved plans keep the item ID. */
export const itemName = (game: GameData | undefined, item: ItemId) =>
	game?.items[item]?.name ?? item

export class GameNotFound extends Schema.TaggedError<GameNotFound>()(
	'GameNotFound',
	{ id: GameId }
) {}
