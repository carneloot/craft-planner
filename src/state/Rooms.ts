import { InventorySync } from '#domain/inventory'
import { GameId, ItemId } from '#domain/Recipe'
import {
	RoomId,
	RoomRpcs,
	RoomsApi,
	type RoomPatch,
	type RoomSnapshot,
} from '#domain/room'
import {
	Deferred,
	Effect,
	Layer,
	Queue,
	Record as Rec,
	Schedule,
	Schema,
	Semaphore,
	Stream,
} from 'effect'
import { FetchHttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { RpcClient, RpcSerialization } from 'effect/rpc'
import { Socket } from 'effect/socket'
import { Command, UiAtom } from 'effect/ui'

export const RoomState = Schema.Struct({
	id: Schema.NullOr(RoomId),
	status: Schema.Literals(['idle', 'connecting', 'connected', 'disconnected']),
	inventory: Schema.Record(ItemId, Schema.Number),
	revision: Schema.Number,
	pending: Schema.Boolean,
	liveSync: Schema.Boolean,
	hosting: Schema.Boolean,
	inventorySync: Schema.NullOr(InventorySync),
	error: Schema.NullOr(Schema.String),
})
export type RoomState = typeof RoomState.Type

export const emptyRoom: RoomState = {
	id: null,
	status: 'idle',
	inventory: {},
	revision: 0,
	pending: false,
	liveSync: false,
	hosting: false,
	inventorySync: null,
	error: null,
}

export const roomState = Atom.family((_gameId: GameId) =>
	Atom.make<RoomState>(emptyRoom).pipe(Atom.keepAlive)
)
export const Rooms = UiAtom.family(roomState, {
	name: 'Rooms',
	schema: RoomState,
})

/** A scoped connection consumes these writes in order through its RPC client. */
export const roomWriter = Atom.family((_gameId: GameId) =>
	Atom.make<
		| ((
				changes: Readonly<Record<ItemId, number>>,
				source?: 'live',
				inventorySync?: InventorySync
		  ) => void)
		| null
	>(null).pipe(Atom.keepAlive)
)

/** Raising a game's count reconnects its disconnected room in place. */
export const roomAttempts = Atom.family((_gameId: GameId) =>
	Atom.make(0).pipe(Atom.keepAlive)
)
export const RoomAttempts = UiAtom.family(roomAttempts, {
	name: 'RoomAttempts',
	schema: Schema.Number,
})

export const roomLiveSync = Atom.family((_gameId: GameId) =>
	Atom.make<((active: boolean) => Effect.Effect<string | null>) | null>(
		null
	).pipe(Atom.keepAlive)
)

export class SetRoomLiveSync extends Command.Service<SetRoomLiveSync>()(
	'SetRoomLiveSync',
	{
		args: {
			gameId: GameId,
			id: Schema.NullOr(RoomId),
			active: Schema.Boolean,
		},
		success: Schema.NullOr(Schema.String),
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			let release = Effect.void
			yield* Effect.addFinalizer(() => Effect.suspend(() => release))
			return ({ gameId, id, active }) =>
				Effect.suspend(() => {
					const room = registry.get(roomState(gameId))
					if (room.id !== id)
						return Effect.succeed('The room changed. Set up live sync again.')
					if (id === null) return Effect.succeed(null)
					const control = registry.get(roomLiveSync(gameId))
					if (room.status !== 'connected' || control === null)
						return Effect.succeed(
							'Reconnect to the room before starting live sync.'
						)
					return Effect.uninterruptibleMask((restore) =>
						restore(control(active)).pipe(
							Effect.tap((error) =>
								Effect.sync(() => {
									if (error === null)
										release = active
											? control(false).pipe(Effect.asVoid)
											: Effect.void
								})
							)
						)
					)
				})
		})
	)
}

export const inventoryChanges = (
	current: Readonly<Record<ItemId, number>>,
	next: Readonly<Record<ItemId, number>>
) =>
	Rec.fromEntries(
		[...new Set([...Rec.keys(current), ...Rec.keys(next)])]
			.filter(
				(item) =>
					(current[item] ?? 0) !== (next[item] ?? 0) ||
					(!Object.hasOwn(current, item) && Object.hasOwn(next, item))
			)
			.map((item) => [item, next[item] ?? 0])
	)

export const CreateRoom = Command.make(
	'CreateRoom',
	{
		args: {
			gameId: GameId,
			inventory: Schema.Record(ItemId, Schema.Number),
		},
	},
	(args) =>
		Effect.gen(function* () {
			const client = yield* HttpApiClient.make(RoomsApi, {
				baseUrl: location.origin,
			})
			const snapshot = yield* client.rooms.create({ payload: args })
			return { id: snapshot.id, error: null }
		}).pipe(
			Effect.timeout('10 seconds'),
			Effect.orElseSucceed(() => ({
				id: null,
				error: 'Could not create a room. Check your connection and try again.',
			})),
			Effect.provide(FetchHttpClient.layer)
		)
)

/** Disconnects discard unsent edits. Rejoining always loads server inventory. */
export const roomConnection = (gameId: GameId, id: RoomId) =>
	Stream.fromEffect(
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const state = roomState(gameId)
			const writer = roomWriter(gameId)
			const control = roomLiveSync(gameId)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					registry.set(writer, null)
					registry.set(control, null)
					registry.set(state, emptyRoom)
				})
			)
			// After a drop, retry soon, then less often while the room stays down.
			const reconnecting = Effect.gen(function* () {
				let delay = minRetry
				while (true) {
					if (yield* attempt(gameId, id)) delay = minRetry
					yield* Effect.sleep(delay)
					delay = Math.min(delay * 2, maxRetry)
				}
			})
			// Reconnecting keeps the room's id, so a live sync host can resume.
			// A manual reconnect skips the wait.
			yield* Atom.toStream(roomAttempts(gameId)).pipe(
				Stream.switchMap(() => Stream.fromEffect(reconnecting)),
				Stream.runDrain
			)
			return yield* Effect.never
		})
	).pipe(Stream.scoped)

const minRetry = 1_000
const maxRetry = 30_000

/** One WebSocket session. It returns once the room disconnects, with whether it ever connected. */
const attempt = (gameId: GameId, id: RoomId) => {
	const url = new URL(`/api/rooms/${id}`, location.origin)
	url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
	url.searchParams.set('gameId', gameId)
	const protocol = RpcClient.layerProtocolSocket({
		retryTransientErrors: false,
		retryPolicy: Schedule.recurs(0),
	}).pipe(
		Layer.provide(RpcSerialization.layerNdjson),
		Layer.provide(
			Socket.layerWebSocket(url.href).pipe(
				Layer.provide(Socket.layerWebSocketConstructorGlobal)
			)
		)
	)
	return Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry
		const state = roomState(gameId)
		const writer = roomWriter(gameId)
		const control = roomLiveSync(gameId)
		const previous = registry.get(state)
		let connected = true
		let opened = false
		let base = previous.id === id ? previous.inventory : {}
		let queued: RoomPatch | null = null
		let inFlight: RoomPatch | null = null
		const writes = yield* Queue.unbounded<void>()
		const rpcMutex = yield* Semaphore.make(1)
		const disconnected = yield* Deferred.make<void>()
		const publish = () =>
			registry.set(state, {
				...registry.get(state),
				inventory: { ...base, ...inFlight?.changes, ...queued?.changes },
				pending: inFlight !== null || queued !== null,
			})
		const accept = (snapshot: RoomSnapshot) => {
			if (
				!connected ||
				registry.get(state).id !== id ||
				snapshot.id !== id ||
				snapshot.gameId !== gameId
			)
				return
			if (snapshot.revision < registry.get(state).revision) return
			opened = true
			base = snapshot.inventory
			const liveSync = snapshot.liveSync ?? false
			// A lock transition invalidates old optimistic edits permanently,
			// even if its RPC reply arrives after the room unlocks again.
			if (liveSync !== (queued?.source === 'live')) queued = null
			if (liveSync !== (inFlight?.source === 'live')) inFlight = null
			registry.set(state, {
				...registry.get(state),
				revision: snapshot.revision,
				status: 'connected',
				liveSync,
				hosting: registry.get(state).hosting && liveSync,
				inventorySync: liveSync ? (snapshot.inventorySync ?? null) : null,
			})
			publish()
		}
		registry.set(state, {
			...(previous.id === id ? previous : emptyRoom),
			id,
			status: 'connecting',
			// The server's next snapshot replaces whatever an earlier session saw.
			revision: 0,
			pending: false,
			hosting: false,
			error: null,
		})
		yield* Effect.gen(function* () {
			const client = yield* RpcClient.make(RoomRpcs)
			registry.set(control, (active) =>
				Effect.gen(function* () {
					if (!connected || registry.get(state).status !== 'connected')
						return 'Room disconnected. Set up live sync after reconnecting.'
					const result = yield* (
						active ? client.claimLiveSync() : client.releaseLiveSync()
					).pipe(Effect.timeout('10 seconds'))
					if (!connected)
						return 'Room disconnected. Set up live sync after reconnecting.'
					if (result.type !== 'state') {
						const error =
							result.type === 'error'
								? result.message
								: 'Room changed. Try again.'
						registry.set(state, { ...registry.get(state), error })
						return error
					}
					queued = null
					accept(result)
					registry.set(state, {
						...registry.get(state),
						hosting: active && result.liveSync === true,
						error: null,
					})
					return null
				}).pipe(
					Effect.onInterrupt(() => Deferred.succeed(disconnected, undefined)),
					rpcMutex.withPermits(1),
					Effect.catch(() =>
						Deferred.succeed(disconnected, undefined).pipe(
							Effect.as(
								'Room disconnected. Set up live sync after reconnecting.'
							)
						)
					)
				)
			)
			registry.set(writer, (changes, source, inventorySync) => {
				const room = registry.get(state)
				if (
					!connected ||
					room.status !== 'connected' ||
					(source === 'live' ? !room.hosting : room.liveSync)
				)
					return
				queued = {
					type: 'patch',
					requestId: queued?.requestId ?? crypto.randomUUID(),
					// A queued edit can follow our own pending commit, but never
					// silently adopt remote revisions received after that edit.
					revision:
						queued?.revision ??
						Math.max(
							registry.get(state).revision,
							inFlight === null ? 0 : inFlight.revision + 1
						),
					changes: { ...queued?.changes, ...changes },
					...(source === 'live' ? { source } : {}),
					...((inventorySync ?? queued?.inventorySync) !== undefined
						? {
								inventorySync: inventorySync ?? queued?.inventorySync,
							}
						: {}),
				}
				registry.set(state, { ...registry.get(state), error: null })
				publish()
				Queue.offerUnsafe(writes, undefined)
			})
			yield* Stream.fromQueue(writes).pipe(
				Stream.runForEach(() =>
					Effect.gen(function* () {
						if (queued === null) return
						inFlight = queued
						queued = null
						publish()
						const request = inFlight
						const result = yield* client
							.patch(request)
							.pipe(Effect.timeout('10 seconds'))
						// A lock transition may already have invalidated this request.
						// Its reply must not discard edits made after unlocking.
						if (inFlight !== request) return
						inFlight = null
						if (result.type === 'state') {
							accept(result)
						} else {
							queued = null
							if (result.type === 'conflict') accept(result)
							registry.set(state, {
								...registry.get(state),
								error:
									result.type === 'error'
										? result.message
										: 'Someone changed the inventory at the same time. Latest counts loaded; try your edit again.',
							})
						}
						publish()
					}).pipe(rpcMutex.withPermits(1))
				),
				Effect.catch(() => Deferred.succeed(disconnected, undefined)),
				Effect.forkScoped
			)
			yield* client.watch({ gameId }).pipe(
				Stream.runForEach((snapshot) => Effect.sync(() => accept(snapshot))),
				Effect.raceFirst(Deferred.await(disconnected))
			)
		}).pipe(
			Effect.provide(protocol),
			Effect.scoped,
			Effect.catch(() => Effect.void),
			Effect.ensuring(
				Effect.sync(() => {
					connected = false
					registry.set(writer, null)
					registry.set(control, null)
					queued = null
					inFlight = null
					registry.set(state, {
						...registry.get(state),
						inventory: base,
						status: 'disconnected',
						pending: false,
						hosting: false,
						error:
							'Room disconnected. Counts may be out of date until it reconnects.',
					})
				})
			)
		)
		return opened
	})
}
