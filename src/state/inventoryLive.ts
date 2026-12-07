import {
	InventoryBase,
	InventorySnapshot,
	readInventorySnapshot,
} from '#domain/inventory'
import { DateTime, Effect, Predicate, Schema } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http'
import {
	HttpApi,
	HttpApiClient,
	HttpApiEndpoint,
	HttpApiError,
	HttpApiGroup,
} from 'effect/http-api'

const InventoryApi = HttpApi.make('inventory-companion').add(
	HttpApiGroup.make('inventory').add(
		HttpApiEndpoint.get('read', '/v1/inventory', {
			success: InventorySnapshot,
			error: [
				HttpApiError.UnauthorizedNoContent,
				HttpApiError.ForbiddenNoContent,
				HttpApiError.ServiceUnavailableNoContent,
			],
		})
	)
)

const companionFetchOptions = {
	credentials: 'omit',
	cache: 'no-store',
	redirect: 'error',
	targetAddressSpace: 'loopback',
} satisfies RequestInit & { targetAddressSpace: 'loopback' }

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
	base: Schema.optionalKey(InventoryBase),
	selected: Schema.Array(Schema.String),
	backpacks: Schema.Array(Schema.String),
	aliases: Schema.Record(Schema.String, Schema.String),
})

export const readLiveInventory = Effect.fn('readLiveInventory')(function* (
	source: typeof InventorySource.Type,
	gameId: string
) {
	const snapshot = yield* source.kind === 'folder'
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
			}).pipe(Effect.flatMap((text) => readInventorySnapshot(text, gameId)))
		: Effect.gen(function* () {
				const unavailable =
					'The companion has no fresh API export. Enable Live inventory export and Companion API mode in the mod while hosting. Last good counts are retained.'
				const cannotReach =
					'Cannot reach the companion. Start it on this PC, check its port, and allow local-network access in your browser. Last good counts are retained.'
				const httpClient = (yield* HttpClient.HttpClient).pipe(
					HttpClient.mapRequest(HttpClientRequest.bearerToken(source.token)),
					HttpClient.transformResponse(
						Effect.tap((response) =>
							Effect.gen(function* () {
								if (response.status !== 200) return
								const body = yield* response.arrayBuffer
								if (body.byteLength > 5 * 1024 * 1024)
									return yield* Effect.fail(cannotReach)
							})
						)
					),
					HttpClient.withScope
				)
				const client = yield* HttpApiClient.makeWith(InventoryApi, {
					httpClient,
					baseUrl: `http://127.0.0.1:${source.port}`,
				})
				return yield* client.inventory.read().pipe(
					Effect.mapError((error) => {
						if (typeof error === 'string') return error
						switch (error._tag) {
							case 'Unauthorized':
								return 'Pairing token rejected. Restarting the companion creates a new token. Disconnect and reconnect with the token shown in its window.'
							case 'Forbidden':
								return 'The companion does not allow this website. Use the official planner, or explicitly allow this development origin when starting the companion.'
							case 'ServiceUnavailable':
								return unavailable
							case 'SchemaError':
								return 'Not a valid version 1 inventory export. Export again with the Craft Planner mod.'
							case 'HttpClientError':
								return error.response && error.response.status !== 200
									? unavailable
									: cannotReach
						}
					})
				)
			}).pipe(
				Effect.provide(FetchHttpClient.layer),
				// The companion only permits Authorization in its CORS preflight.
				Effect.provideService(HttpClient.TracerPropagationEnabled, false),
				// Fetch remains the browser transport, with its local-network permission handling.
				Effect.provideService(
					FetchHttpClient.RequestInit,
					companionFetchOptions
				),
				Effect.scoped,
				Effect.timeout('5 seconds'),
				Effect.catchTag('TimeoutError', () =>
					Effect.fail(
						'The companion did not respond within five seconds. Last good counts are retained.'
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
