import {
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
	Schedule,
	Schema,
	Stream,
} from 'effect'
import { FetchHttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { Atom, AtomRegistry } from 'effect/reactivity'
import { RpcClient, RpcSerialization } from 'effect/rpc'
import { Socket } from 'effect/socket'
import { Command, UiAtom } from 'effect/ui'

export const RoomState = Schema.Struct({
	id: Schema.NullOr(Schema.String),
	status: Schema.Literals(['idle', 'connecting', 'connected', 'disconnected']),
	inventory: Schema.Record(Schema.String, Schema.Number),
	revision: Schema.Number,
	pending: Schema.Boolean,
	error: Schema.NullOr(Schema.String),
})
export type RoomState = typeof RoomState.Type

export const emptyRoom: RoomState = {
	id: null,
	status: 'idle',
	inventory: {},
	revision: 0,
	pending: false,
	error: null,
}

export const roomState = Atom.family((_gameId: string) =>
	Atom.make<RoomState>(emptyRoom).pipe(Atom.keepAlive)
)
export const Rooms = UiAtom.family(roomState, {
	name: 'Rooms',
	schema: RoomState,
})

/** A scoped connection consumes these writes in order through its RPC client. */
export const roomWriter = Atom.family((_gameId: string) =>
	Atom.make<((changes: Readonly<Record<string, number>>) => void) | null>(
		null
	).pipe(Atom.keepAlive)
)

export const CreateRoom = Command.make(
	'CreateRoom',
	{
		args: {
			gameId: Schema.String,
			inventory: Schema.Record(Schema.String, Schema.Number),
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
export const roomConnection = (gameId: string, id: string) => {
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
	return Stream.fromEffect(
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const state = roomState(gameId)
			const writer = roomWriter(gameId)
			const previous = registry.get(state)
			let base = previous.id === id ? previous.inventory : {}
			let queued: RoomPatch | null = null
			let inFlight: RoomPatch | null = null
			const writes = yield* Queue.unbounded<void>()
			const disconnected = yield* Deferred.make<void>()
			const publish = () =>
				registry.set(state, {
					...registry.get(state),
					inventory: { ...base, ...inFlight?.changes, ...queued?.changes },
					pending: inFlight !== null || queued !== null,
				})
			const accept = (snapshot: RoomSnapshot) => {
				if (snapshot.id !== id || snapshot.gameId !== gameId) return
				if (snapshot.revision < registry.get(state).revision) return
				base = snapshot.inventory
				registry.set(state, {
					...registry.get(state),
					revision: snapshot.revision,
					status: 'connected',
				})
				publish()
			}
			registry.set(state, {
				...(previous.id === id ? previous : emptyRoom),
				id,
				status: 'connecting',
				pending: false,
				error: null,
			})
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					registry.set(writer, null)
					registry.set(state, emptyRoom)
				})
			)
			yield* Effect.gen(function* () {
				const client = yield* RpcClient.make(RoomRpcs)
				registry.set(writer, (changes) => {
					if (registry.get(state).status !== 'connected') return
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
							const result = yield* client
								.patch(inFlight)
								.pipe(Effect.timeout('10 seconds'))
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
						})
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
						registry.set(writer, null)
						queued = null
						inFlight = null
						registry.set(state, {
							...registry.get(state),
							inventory: base,
							status: 'disconnected',
							pending: false,
							error:
								'Room disconnected. Counts may be out of date. Reconnect to continue editing.',
						})
					})
				)
			)
			return yield* Effect.never
		})
	).pipe(Stream.scoped)
}
