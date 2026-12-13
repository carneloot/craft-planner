import {
	ContainerId,
	ExportItemId,
	InventoryBase,
	InventorySnapshot,
} from '#domain/inventory'
import { GameId, ItemId } from '#domain/Recipe'
import { DateTime, Effect, Predicate, Schema } from 'effect'

import { readGameLink } from './gameLink.ts'

declare global {
	interface Window {
		showDirectoryPicker?: (options: {
			mode: 'read'
			id: string
		}) => Promise<InventoryFolder>
	}
}

/** Only read access is needed; handles live in memory, never localStorage. */
export interface InventoryFolder {
	readonly name: string
	readonly getFileHandle: (
		name: string
	) => Promise<Pick<FileSystemFileHandle, 'getFile'>>
}
export const InventoryFolder = Schema.declare<InventoryFolder>(
	(input): input is InventoryFolder =>
		Predicate.isObject(input) &&
		typeof input.name === 'string' &&
		typeof input.getFileHandle === 'function'
)

export const InventorySource = Schema.Union([
	Schema.Struct({ kind: Schema.Literal('folder'), folder: InventoryFolder }),
	Schema.Struct({ kind: Schema.Literal('link') }),
])

export const InventoryLiveSelection = Schema.Struct({
	source: InventorySource,
	session: Schema.String,
	base: Schema.optionalKey(InventoryBase),
	selected: Schema.Array(ContainerId),
	includeBackpack: Schema.Boolean,
	aliases: Schema.Record(ExportItemId, ItemId),
})

/** Only the exporter's known session format can establish continuity across reloads. */
export const isInventoryReload = (
	previous: string,
	current: string
): boolean => {
	const pattern =
		/^([^:\s]+):([1-9]\d*):([1-9]\d*):(folder|link):([1-9]\d*):source:(\d+)$/
	const before = previous.match(pattern)
	const after = current.match(pattern)
	return (
		!!before &&
		!!after &&
		before[1] === after[1] &&
		before[2] === after[2] &&
		before[4] === after[4] &&
		Number.isSafeInteger(Number(before[3])) &&
		Number.isSafeInteger(Number(after[3])) &&
		Number(after[3]) > Number(before[3])
	)
}

const invalidExport =
	'The live export is incomplete or invalid. If this continues, update the inventory mod.'

const folderReadError = (error: unknown) => {
	if (Predicate.hasProperty(error, 'name')) {
		if (error.name === 'NotAllowedError' || error.name === 'SecurityError')
			return 'Export folder access was denied. Disconnect and choose the folder again to allow read access.'
		if (error.name === 'NotFoundError')
			return 'inventory-live.json was not found. Enable Live inventory export with Folder mode in the mod, and check the chosen export folder.'
	}
	return 'Cannot read inventory-live.json. Check that the export folder is available and readable. Last good counts are retained.'
}

const decodeLiveExport = (value: unknown) =>
	Predicate.hasProperty(value, 'disabled') && value.disabled === true
		? Effect.fail(
				'Live inventory export is disabled or restarting. Check the mod’s live export and connection method settings.'
			)
		: Schema.decodeUnknownEffect(InventorySnapshot)(value).pipe(
				Effect.mapError(() => invalidExport)
			)

export const readLiveInventory = Effect.fn('readLiveInventory')(function* (
	source: typeof InventorySource.Type,
	gameId: GameId
) {
	const snapshot = yield* source.kind === 'link'
		? readGameLink.pipe(Effect.flatMap(decodeLiveExport))
		: Effect.gen(function* () {
				const file = yield* Effect.tryPromise({
					try: async () => {
						const handle = await source.folder.getFileHandle(
							'inventory-live.json'
						)
						return handle.getFile()
					},
					catch: folderReadError,
				})
				if (file.size > 5 * 1024 * 1024)
					return yield* Effect.fail(
						'The live export exceeds 5 MB. Reduce the export radius or selected storage in the mod.'
					)
				const text = yield* Effect.tryPromise({
					try: () => file.text(),
					catch: folderReadError,
				})
				const value = yield* Schema.decodeUnknownEffect(
					Schema.fromJsonString(Schema.Unknown)
				)(text).pipe(Effect.mapError(() => invalidExport))
				return yield* decodeLiveExport(value)
			}).pipe(
				Effect.timeout('5 seconds'),
				Effect.catchTag('TimeoutError', () =>
					Effect.fail(
						'Reading the export folder timed out after five seconds. Check that the folder is available. Last good counts are retained.'
					)
				)
			)
	if (snapshot.game !== gameId)
		return yield* Effect.fail(
			`This export is for ${snapshot.game}, not ${gameId}.`
		)
	if (!snapshot.live)
		return yield* Effect.fail(
			'This file has no live session. Install the latest inventory mod and enable Live inventory export.'
		)
	// Older folder exports have no transport marker.
	if ((snapshot.live.transport ?? 'folder') !== source.kind)
		return yield* Effect.fail(
			'The export uses a different connection method. Disconnect and select the method configured in the mod.'
		)
	const now = yield* DateTime.now
	const age =
		DateTime.toEpochMillis(now) -
		DateTime.toEpochMillis(DateTime.makeUnsafe(snapshot.exportedAt))
	if (age < -5_000)
		return yield* Effect.fail(
			'The export timestamp is ahead of this PC’s clock. Check the clocks on the game PC and browser PC.'
		)
	if (age > Math.max(10, (snapshot.live.intervalSeconds ?? 2) * 3) * 1_000)
		return yield* Effect.fail(
			'No fresh game update. Keep your hosted world running with Live inventory export enabled. Check lua.status in the game console if the mod has stopped. Last good counts are retained.'
		)
	return snapshot
})
