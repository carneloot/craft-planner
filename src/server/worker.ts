import { DurableObject } from '@alchemy.run/cloudflare/Workers/DurableObject'
import { DurableObjectState } from '@alchemy.run/cloudflare/Workers/DurableObjectState'
import { Worker } from '@alchemy.run/cloudflare/Workers/Worker'
import type * as CF from '@cloudflare/workers-types'
import * as Http from 'alchemy/Http'
import type { RuntimeContext } from 'alchemy/RuntimeContext'
import {
	ByteSize,
	Clock,
	Effect,
	Layer,
	PubSub,
	Schema,
	Semaphore,
	Stream,
} from 'effect'
import { SecureRandom } from 'effect/crypto/SecureRandom'
import * as HttpApiBuilder from 'effect/http-api/HttpApiBuilder'
import * as HttpBody from 'effect/http/HttpBody'
import * as HttpIncomingMessage from 'effect/http/HttpIncomingMessage'
import * as HttpRouter from 'effect/http/HttpRouter'
import * as HttpServerRequest from 'effect/http/HttpServerRequest'
import * as HttpServerResponse from 'effect/http/HttpServerResponse'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as RpcServer from 'effect/rpc/RpcServer'
import * as Socket from 'effect/socket/Socket'

import {
	CreateRoom,
	ROOM_LIMITS,
	RoomId,
	RoomInventory,
	RoomRpcs,
	RoomsApi,
	RoomSnapshot,
	type RoomPatch,
	type RoomServerMessage,
} from '../domain/room'

declare const Response: typeof CF.Response
declare const WebSocketPair: typeof CF.WebSocketPair

const response = (message: string, status: number) =>
	HttpServerResponse.jsonUnsafe(
		{ message },
		{ status, headers: { 'cache-control': 'no-store' } }
	)

const sameOrigin = (request: HttpServerRequest.HttpServerRequest) => {
	const origin = request.headers.origin
	return (
		(origin === undefined || origin === new URL(request.originalUrl).origin) &&
		request.headers['sec-fetch-site'] !== 'cross-site'
	)
}

const roomImplementation = Effect.gen(function* () {
	const state = yield* DurableObjectState
	return Effect.gen(function* () {
		const mutex = yield* Semaphore.make(1)
		const updates = yield* PubSub.sliding<RoomSnapshot>(16)
		let connections = 0
		let liveOwner: symbol | undefined
		// A persisted flag describes the last broadcast, not surviving ownership.
		// Invalidate edits queued before a restart just as on a normal release.
		const stored = yield* state.storage.get('snapshot')
		if (stored !== undefined) {
			const snapshot = yield* Schema.decodeUnknownEffect(RoomSnapshot)(
				stored
			).pipe(Effect.orDie)
			if (snapshot.liveSync) {
				yield* state.storage.put('snapshot', {
					...snapshot,
					liveSync: false,
					inventorySync: null,
					revision: snapshot.revision + 1,
				})
			}
		}
		const load = Effect.fn('InventoryRoom.load')(function* () {
			const snapshot = yield* Schema.decodeUnknownEffect(RoomSnapshot)(
				yield* state.storage.get('snapshot')
			).pipe(Effect.orDie)
			return { ...snapshot, liveSync: liveOwner !== undefined }
		})
		const patch = Effect.fn('InventoryRoom.patch')(function* (
			input: RoomPatch,
			connection: symbol
		): Effect.fn.Return<RoomServerMessage, never, RuntimeContext> {
			const snapshot = yield* load()
			if (
				input.source === 'live'
					? liveOwner !== connection
					: snapshot.liveSync || input.inventorySync !== undefined
			)
				return {
					type: 'error',
					message:
						input.source === 'live' || input.inventorySync !== undefined
							? 'Only the live-sync host can send live updates'
							: 'Manual inventory updates are disabled during live sync',
				}
			const now = yield* Clock.currentTimeMillis
			const previous = yield* state.storage.get<{
				start: number
				count: number
			}>('rate')
			const rate =
				previous && now - previous.start < ROOM_LIMITS.windowMs
					? previous
					: { start: now, count: 0 }
			if (rate.count >= ROOM_LIMITS.updatesPerWindow)
				return {
					type: 'error',
					message: 'Room update limit reached; try again shortly',
				}
			yield* state.storage.put('rate', { ...rate, count: rate.count + 1 })
			if (input.revision !== snapshot.revision)
				return { type: 'conflict', ...snapshot, requestId: input.requestId }
			const inventory = yield* Schema.decodeUnknownEffect(RoomInventory)({
				...snapshot.inventory,
				...input.changes,
			}).pipe(Effect.option)
			if (
				inventory._tag === 'None' ||
				// Reserve a revision for releasing ownership, including on restart.
				snapshot.revision >=
					Number.MAX_SAFE_INTEGER - (snapshot.liveSync ? 1 : 0)
			)
				return {
					type: 'error',
					message: 'Room inventory or revision limit reached',
				}
			const next = {
				...snapshot,
				inventory: inventory.value,
				...(input.inventorySync !== undefined
					? { inventorySync: input.inventorySync }
					: {}),
				revision: snapshot.revision + 1,
			}
			yield* state.storage.put('snapshot', next)
			yield* PubSub.publish(updates, next)
			return { type: 'state', ...next, requestId: input.requestId }
		})
		const setLiveSync = Effect.fn('InventoryRoom.setLiveSync')(function* (
			connection: symbol,
			active: boolean
		): Effect.fn.Return<RoomServerMessage, never, RuntimeContext> {
			const snapshot = yield* load()
			if (liveOwner !== undefined && liveOwner !== connection)
				return { type: 'error', message: 'Another connection hosts live sync' }
			if (snapshot.liveSync === active) return { type: 'state', ...snapshot }
			if (active && snapshot.revision >= Number.MAX_SAFE_INTEGER - 1)
				return { type: 'error', message: 'Room revision limit reached' }
			const next = {
				...snapshot,
				liveSync: active,
				inventorySync: null,
				revision: snapshot.revision + 1,
			}
			yield* state.storage.put('snapshot', next)
			liveOwner = active ? connection : undefined
			yield* PubSub.publish(updates, next)
			return { type: 'state', ...next }
		})
		const handlers = (connection: symbol) =>
			RoomRpcs.toLayer({
				// Cancellation may stop waiting for the lock, but cannot leave a
				// persisted revision unpublished after the lock has been acquired.
				patch: (input) =>
					patch(input, connection).pipe(
						Effect.uninterruptible,
						mutex.withPermits(1)
					),
				claimLiveSync: () =>
					setLiveSync(connection, true).pipe(
						Effect.uninterruptible,
						mutex.withPermits(1)
					),
				releaseLiveSync: () =>
					setLiveSync(connection, false).pipe(
						Effect.uninterruptible,
						mutex.withPermits(1)
					),
				watch: ({ gameId }) =>
					Stream.unwrap(
						Effect.gen(function* () {
							const subscription = yield* PubSub.subscribe(updates)
							const snapshot = yield* load()
							if (snapshot.gameId !== gameId) return Stream.empty
							return Stream.make(snapshot).pipe(
								Stream.concat(Stream.fromSubscription(subscription)),
								Stream.changesWith((a, b) => a.revision === b.revision)
							)
						}).pipe(mutex.withPermits(1))
					),
			})
		return {
			create: Effect.fn('InventoryRoom.create')(function* (
				input: RoomSnapshot
			) {
				return yield* Effect.gen(function* () {
					if ((yield* state.storage.get('snapshot')) !== undefined)
						return yield* Effect.die('Room already exists')
					const snapshot = yield* Schema.decodeUnknownEffect(RoomSnapshot)({
						...input,
						liveSync: false,
						inventorySync: null,
					}).pipe(Effect.orDie)
					yield* state.storage.put('snapshot', snapshot)
					return snapshot
				}).pipe(mutex.withPermits(1))
			}),
			fetch: Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				if (!sameOrigin(request))
					return response('Cross-origin request denied', 403)
				const stored = yield* state.storage.get<RoomSnapshot>('snapshot')
				if (
					!stored ||
					new URL(request.originalUrl).searchParams.get('gameId') !==
						stored.gameId
				)
					return response('Room not found', 404)
				if (connections >= ROOM_LIMITS.connections)
					return response('Room connection limit reached', 429)
				if (request.headers.upgrade?.toLowerCase() !== 'websocket')
					return response('WebSocket upgrade required', 426)
				const pair = new WebSocketPair()
				const connection = Symbol('room connection')
				pair[1].accept()
				connections++
				const rawSocket = yield* Socket.fromWebSocket(Effect.succeed(pair[1]), {
					highWaterMark: ROOM_LIMITS.messageBytes,
					disableReconnects: true,
				})
				// Bound complete frames too: NDJSON's buffer limit alone only
				// bounds incomplete messages, and counts text as UTF-16 units.
				const socket: Socket.Socket = {
					...rawSocket,
					reader: rawSocket.reader.pipe(
						Effect.map((reader) => ({
							...reader,
							pull: reader.pull.pipe(
								Effect.flatMap((frames) => {
									if (
										frames.every(
											(frame) =>
												(typeof frame === 'string'
													? new TextEncoder().encode(frame).byteLength
													: frame.byteLength) <= ROOM_LIMITS.messageBytes
										)
									)
										return Effect.succeed(frames)
									pair[1].close(1009, 'Message too large')
									return Effect.fail(
										new Socket.SocketError({
											reason: new Socket.SocketCloseError({
												code: 1009,
												closeReason: 'Message too large',
											}),
										})
									)
								})
							),
						}))
					),
				}
				// Alchemy's request adapter has no standard WebSocket upgrade.
				// Supply the Effect Socket to RPC; Alchemy owns the background
				// scope until RPC exits, then releases its streams and connection.
				const upgraded = new Proxy(request, {
					get: (target, key, receiver) =>
						key === 'upgrade'
							? Effect.succeed(socket)
							: Reflect.get(target, key, receiver),
				})
				const serve = Effect.gen(function* () {
					const rpc = yield* RpcServer.toHttpEffectWebsocket(RoomRpcs)
					yield* rpc.pipe(
						Effect.provideService(HttpServerRequest.HttpServerRequest, upgraded)
					)
				}).pipe(
					Effect.provide(handlers(connection)),
					Effect.provide(
						RpcSerialization.layerNdjsonWith({
							maxBufferSize: ROOM_LIMITS.messageBytes,
						})
					),
					Effect.ensuring(
						Effect.gen(function* () {
							if (liveOwner === connection)
								yield* setLiveSync(connection, false)
						}).pipe(
							mutex.withPermits(1),
							Effect.ensuring(
								Effect.sync(() => {
									connections--
									pair[1].close(1000, 'Connection closed')
								})
							)
						)
					)
				)
				yield* state.waitUntil(serve)
				return HttpServerResponse.setBody(
					HttpServerResponse.empty({ status: 101 }),
					HttpBody.raw(new Response(null, { status: 101, webSocket: pair[0] }))
				)
			}),
		}
	})
})

export class InventoryRoom extends DurableObject<InventoryRoom>()(
	'InventoryRoom',
	roomImplementation
) {}

export const RoomsWorker = Worker(
	'RoomsApi',
	{
		name: 'craft-planner-api',
		main: import.meta.filename,
		workersDev: false,
		routes: [
			{ pattern: 'craft.carneloot.com/api/*', zoneName: 'carneloot.com' },
		],
		compatibility: { date: '2026-07-30', flags: ['nodejs_compat'] },
	},
	Effect.gen(function* () {
		const rooms = yield* InventoryRoom
		const random = yield* SecureRandom
		const handlers = HttpApiBuilder.group(RoomsApi, 'rooms', (handlers) =>
			handlers.handle('create', ({ payload }) =>
				Effect.gen(function* () {
					const id = RoomId.make((yield* random.uuidV4()).replaceAll('-', ''))
					const input = yield* Schema.decodeUnknownEffect(CreateRoom)(
						payload
					).pipe(Effect.orDie)
					return yield* rooms
						.getByName(id)
						.create({ id, ...input, revision: 0 })
				})
			)
		)
		const api = yield* HttpApiBuilder.layer(RoomsApi).pipe(
			Layer.provide(handlers),
			Layer.provide(Http.Platform),
			HttpRouter.toHttpEffect
		)
		return {
			fetch: Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				if (!sameOrigin(request))
					return response('Cross-origin request denied', 403)
				const url = new URL(request.originalUrl)
				const match = /^\/api\/rooms\/([a-f0-9]{32})$/.exec(url.pathname)
				if (match?.[1] && request.method === 'GET')
					return yield* rooms.getByName(match[1]).fetch(request)
				return yield* api
			}).pipe(
				Effect.provideService(
					HttpIncomingMessage.MaxBodySize,
					ByteSize.bytes(ROOM_LIMITS.messageBytes)
				),
				Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
			),
		}
	})
)

export default RoomsWorker
