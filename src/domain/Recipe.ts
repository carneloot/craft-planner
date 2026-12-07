import { Schema } from 'effect'

/**
 * Game-agnostic recipe data. Every game ships one `GameData` file; the
 * planner and UI only depend on these Schemas.
 */

export const Stack = Schema.Struct({ item: Schema.String, qty: Schema.Number })
export type Stack = Schema.Schema.Type<typeof Stack>

export const Recipe = Schema.Struct({
	id: Schema.String,
	output: Stack,
	inputs: Schema.Array(Stack),
	/** Crafters and workshops needed, in the order the game lists them. */
	stations: Schema.Array(Schema.String),
	/** Crafting duration for one batch, encoded as an ISO 8601 duration. */
	time: Schema.optionalKey(Schema.DurationFromIsoString),
})
export type Recipe = Schema.Schema.Type<typeof Recipe>

export const GameData = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	source: Schema.Struct({
		name: Schema.String,
		url: Schema.String,
		license: Schema.String,
	}),
	importedAt: Schema.String,
	recipes: Schema.Array(Recipe),
	/** Internal game names mapped to English display names for inventory imports. */
	itemNames: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
	/** Numeric engine recipe IDs mapped to output names for live workstation status. */
	recipeOutputs: Schema.optionalKey(
		Schema.Record(Schema.String, Schema.String)
	),
})
export type GameData = Schema.Schema.Type<typeof GameData>

export class GameNotFound extends Schema.TaggedError<GameNotFound>()(
	'GameNotFound',
	{ id: Schema.String }
) {}
