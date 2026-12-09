import { Effect, Schema, SchemaIssue, SchemaTransformation } from 'effect'
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'

import { SavedPlan } from './SavedPlans.ts'
import { GameSettings } from './Settings.ts'

/** Version 2 uses stable item IDs; name-based version 1 links are not supported. */
const VERSION = '2'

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

/** Share world settings without changing the game's separate storage keys. */
const LinkedPlan = Schema.Struct({
	...SavedPlan.fields,
	/** Absent in links created before world settings were included. */
	settings: Schema.optionalKey(GameSettings),
})

/** Owned counts of 0 mean the same as none. Works on the encoded plan, so IDs are plain strings. */
const CompactPlan = Schema.toEncoded(LinkedPlan).pipe(
	Schema.decodeTo(
		LinkedPlan,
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

/** Without targets, saved preferences alone do not need a share link. */
export const isEmptyPlan = (plan: SavedPlan) => plan.targets.length === 0
