import { Effect, Schema, SchemaIssue, SchemaTransformation } from 'effect'
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'

import { SavedPlan } from './SavedPlans.ts'

/** Bumped when the encoded shape changes, so old links can still be read. */
const VERSION = '1'

/** A string behind the version prefix: decoding fails for any other version. */
const Versioned = Schema.String.pipe(
	Schema.decodeTo(
		Schema.String,
		SchemaTransformation.transformEffect({
			decode: (code, options) =>
				code.startsWith(VERSION)
					? Effect.succeed(code.slice(VERSION.length))
					: Effect.fail(
							new SchemaIssue.InvalidValue(
								{ message: `Expected a version ${VERSION} plan link` },
								code,
								options
							)
						),
			encode: (payload) => Effect.succeed(VERSION + payload),
		})
	)
)

/** Raw-deflated bytes and the UTF-8 text they hold. */
const DeflatedText = Schema.Uint8Array.pipe(
	Schema.decodeTo(
		Schema.String,
		SchemaTransformation.transformEffect({
			decode: (bytes, options) =>
				Effect.try({
					try: () => strFromU8(inflateSync(bytes)),
					catch: () =>
						new SchemaIssue.InvalidValue(
							{ message: 'Expected deflated data' },
							bytes,
							options
						),
				}),
			encode: (text) => Effect.succeed(deflateSync(strToU8(text))),
		})
	)
)

/** A plan as stored in a link: owned counts of 0 mean the same as none. */
const CompactPlan = SavedPlan.pipe(
	Schema.decodeTo(
		SavedPlan,
		SchemaTransformation.transform({
			decode: (plan) => plan,
			encode: (plan) => ({
				...plan,
				inventory: Object.fromEntries(
					Object.entries(plan.inventory).filter(([, qty]) => qty > 0)
				),
			}),
		})
	)
)

/**
 * A plan as a short URL-safe string: JSON, raw-deflated, in base64url,
 * behind a version. Decoding fails for anything else.
 */
export const PlanCode = Versioned.pipe(
	Schema.decodeTo(Schema.Uint8ArrayFromBase64Url),
	Schema.decodeTo(DeflatedText),
	Schema.decodeTo(Schema.fromJsonString(CompactPlan))
)

/** Whether a plan has anything worth putting in a link. */
export const isEmptyPlan = (plan: SavedPlan) =>
	plan.targets.length === 0 &&
	plan.gather.length === 0 &&
	Object.keys(plan.recipeChoice).length === 0 &&
	Object.values(plan.inventory).every((qty) => qty === 0)
