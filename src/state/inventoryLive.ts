import { readInventorySnapshot } from '#domain/inventory'
import { DateTime, Effect, Predicate, Schema } from 'effect'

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
	Schema.Struct({
		kind: Schema.Literal('api'),
		port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
		token: Schema.NonEmptyString,
	}),
])

export const InventoryLiveSelection = Schema.Struct({
	source: InventorySource,
	session: Schema.String,
	selected: Schema.Array(Schema.String),
	backpacks: Schema.Array(Schema.String),
	aliases: Schema.Record(Schema.String, Schema.String),
})

export const readLiveInventory = Effect.fn('readLiveInventory')(function* (
	source: typeof InventorySource.Type,
	gameId: string
) {
	const text = yield* source.kind === 'folder'
		? Effect.tryPromise({
				try: async () => {
					const handle = await source.folder.getFileHandle(
						'inventory-live.json'
					)
					const file = await handle.getFile()
					if (file.size > 5 * 1024 * 1024)
						throw new Error('Export exceeds 5 MB')
					return file.text()
				},
				catch: () =>
					'Cannot read inventory-live.json. Enable Live inventory export with Folder mode in the mod, choose its export folder, and allow read access. Last good counts are retained.',
			})
		: Effect.gen(function* () {
				// Local-network permission and mixed-content handling belong to the browser fetch boundary.
				const options = {
					headers: { Authorization: `Bearer ${source.token}` },
					credentials: 'omit' as const,
					cache: 'no-store' as const,
					redirect: 'error' as const,
					targetAddressSpace: 'loopback' as const,
				}
				const result = yield* Effect.tryPromise({
					try: async (signal) => {
						const response = await fetch(
							`http://127.0.0.1:${source.port}/v1/inventory`,
							{
								...options,
								signal,
							}
						)
						if (!response.ok) return { status: response.status, text: '' }
						const body = await response.blob()
						if (body.size > 5 * 1024 * 1024)
							throw new Error('Export exceeds 5 MB')
						return { status: response.status, text: await body.text() }
					},
					catch: () =>
						'Cannot reach the companion. Start it on this PC, check its port, and allow local-network access in your browser. Last good counts are retained.',
				})
				if (result.status === 401)
					return yield* Effect.fail(
						'Pairing token rejected. Restarting the companion creates a new token. Disconnect and reconnect with the token shown in its window.'
					)
				if (result.status === 403)
					return yield* Effect.fail(
						'The companion does not allow this website. Use the official planner, or explicitly allow this development origin when starting the companion.'
					)
				if (result.status < 200 || result.status >= 300)
					return yield* Effect.fail(
						'The companion has no fresh API export. Enable Live inventory export and Companion API mode in the mod while hosting. Last good counts are retained.'
					)
				return result.text
			}).pipe(
				Effect.timeout('5 seconds'),
				Effect.catchTag('TimeoutError', () =>
					Effect.fail(
						'The companion did not respond within five seconds. Last good counts are retained.'
					)
				)
			)
	const snapshot = yield* readInventorySnapshot(text, gameId)
	if (!snapshot.live)
		return yield* Effect.fail(
			'This file has no live session. Install the latest inventory mod and enable Live inventory export.'
		)
	// Older folder exports have no transport marker; the companion requires API metadata.
	if ((snapshot.live.transport ?? 'folder') !== source.kind)
		return yield* Effect.fail(
			'The export uses a different connection method. Disconnect and select the method configured in the mod.'
		)
	const now = yield* DateTime.now
	const age =
		DateTime.toEpochMillis(now) -
		DateTime.toEpochMillis(DateTime.makeUnsafe(snapshot.exportedAt))
	if (
		age > Math.max(10, (snapshot.live.intervalSeconds ?? 2) * 3) * 1_000 ||
		age < -5_000
	)
		return yield* Effect.fail(
			'No fresh game update. Keep your hosted world running with Live inventory export enabled. Last good counts are retained.'
		)
	return snapshot
})
