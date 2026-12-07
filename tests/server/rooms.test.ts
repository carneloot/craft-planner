import { ROOM_LIMITS, RoomRpcs, RoomsApi, RoomSnapshot } from '#domain/room'
import { Effect, Layer, Queue, Stream } from 'effect'
import * as HttpApiClient from 'effect/http-api/HttpApiClient'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as RpcClient from 'effect/rpc/RpcClient'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as Socket from 'effect/socket/Socket'
import type { Miniflare } from 'miniflare'
// @vitest-environment node
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createRoomRuntime } from '../../src/server/local'

let runtime: Miniflare
let persist: string

beforeAll(async () => {
	await mkdir('.amp/in/orb-backup', { recursive: true })
	persist = await mkdtemp(resolve('.amp/in/orb-backup/room-tests-'))
	runtime = await createRoomRuntime(persist)
}, 30_000)

afterAll(async () => {
	await runtime?.dispose()
	if (persist) await rm(persist, { recursive: true, force: true })
})

const create = (inventory: Record<string, number> = { Wood: 10 }) =>
	Effect.gen(function* () {
		const baseUrl = String(yield* Effect.promise(() => runtime.ready))
		const client = yield* HttpApiClient.make(RoomsApi, { baseUrl })
		return yield* client.rooms.create({
			payload: { gameId: 'test-game', inventory },
		})
	}).pipe(Effect.provide(FetchHttpClient.layer))

const connect = (id: string) =>
	Effect.gen(function* () {
		const base = yield* Effect.promise(() => runtime.ready)
		const url = new URL(`/api/rooms/${id}?gameId=test-game`, base)
		url.protocol = 'ws:'
		const protocol = RpcClient.layerProtocolSocket().pipe(
			Layer.provide(Socket.layerWebSocket(String(url))),
			Layer.provide(Socket.layerWebSocketConstructorGlobal),
			Layer.provide(RpcSerialization.layerNdjson)
		)
		const context = yield* Layer.build(protocol)
		const rpc = yield* RpcClient.make(RoomRpcs).pipe(Effect.provide(context))
		const snapshots = yield* Queue.make<RoomSnapshot>()
		yield* Stream.runForEach(rpc.watch({ gameId: 'test-game' }), (snapshot) =>
			Queue.offer(snapshots, snapshot)
		).pipe(Effect.forkScoped)
		return {
			rpc,
			next: Queue.take(snapshots),
			patch: (
				revision: number,
				changes: Record<string, number>,
				requestId = crypto.randomUUID()
			) => rpc.patch({ type: 'patch', requestId, revision, changes }),
		}
	})

describe('Effect HttpApi and RPC with real SQLite Durable Objects', () => {
	it('creates rooms through HttpApi and synchronizes two typed WebSocket clients', () =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const room = yield* create()
					expect(room.id).toMatch(/^[a-f0-9]{32}$/)
					expect(room.revision).toBe(0)
					const a = yield* connect(room.id)
					const b = yield* connect(room.id)
					expect(yield* a.next).toEqual(room)
					expect(yield* b.next).toEqual(room)
					const accepted = yield* a.patch(0, { Wood: 2, Stone: 5 })
					expect(accepted).toMatchObject({
						type: 'state',
						revision: 1,
						inventory: { Wood: 2, Stone: 5 },
					})
					const expected = {
						...room,
						revision: 1,
						inventory: { Wood: 2, Stone: 5 },
					}
					expect(yield* a.next).toEqual(expected)
					expect(yield* b.next).toEqual(expected)
					const staleId = crypto.randomUUID()
					expect(yield* b.patch(0, { Wood: 99 }, staleId)).toEqual({
						type: 'conflict',
						...expected,
						requestId: staleId,
					})
					yield* a.patch(1, { Stone: 0 })
					expect(yield* a.next).toEqual({
						...expected,
						revision: 2,
						inventory: { Wood: 2, Stone: 0 },
					})
					expect(yield* b.next).toEqual({
						...expected,
						revision: 2,
						inventory: { Wood: 2, Stone: 0 },
					})
				})
			)
		))

	it('atomically compares simultaneous patches against the same revision', () =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const room = yield* create()
					const a = yield* connect(room.id)
					const b = yield* connect(room.id)
					yield* a.next
					yield* b.next
					const results = yield* Effect.all(
						[a.patch(0, { Wood: 1 }), b.patch(0, { Wood: 2 })],
						{ concurrency: 'unbounded' }
					)
					expect(results.map((result) => result.type).sort()).toEqual([
						'conflict',
						'state',
					])
					expect(
						results.map((result) =>
							result.type === 'error' ? -1 : result.revision
						)
					).toEqual([1, 1])
					expect(yield* a.next).toEqual(yield* b.next)
				})
			)
		))

	it('persists the latest snapshot across a full workerd restart', async () => {
		const room = await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const room = yield* create()
					const a = yield* connect(room.id)
					yield* a.next
					yield* a.patch(0, { Wood: 7 })
					yield* a.next
					return room
				})
			)
		)
		await runtime.dispose()
		runtime = await createRoomRuntime(persist)
		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const b = yield* connect(room.id)
					expect(yield* b.next).toEqual({
						...room,
						inventory: { Wood: 7 },
						revision: 1,
					})
				})
			)
		)
	})

	it('rejects wrong games, nonexistent rooms, cross-origin writes and upgrades', async () => {
		const room = await Effect.runPromise(create())
		const origin = 'https://planner.test'
		for (const path of [
			`/api/rooms/${room.id}?gameId=wrong`,
			`/api/rooms/${'0'.repeat(32)}?gameId=test-game`,
			'/api/rooms',
			'/api/unknown',
		]) {
			const response = await runtime.dispatchFetch(origin + path, {
				headers: { Upgrade: 'websocket', Origin: origin },
			})
			expect(response.status).toBe(404)
		}
		for (const badOrigin of ['https://evil.test', 'null']) {
			const write = await runtime.dispatchFetch(`${origin}/api/rooms`, {
				method: 'POST',
				headers: { Origin: badOrigin, 'Content-Type': 'application/json' },
				body: JSON.stringify({ gameId: 'test-game', inventory: {} }),
			})
			expect(write.status).toBe(403)
			const upgrade = await runtime.dispatchFetch(
				`${origin}/api/rooms/${room.id}?gameId=test-game`,
				{ headers: { Upgrade: 'websocket', Origin: badOrigin } }
			)
			expect(upgrade.status).toBe(403)
			expect(upgrade.headers.has('Access-Control-Allow-Origin')).toBe(false)
		}
	})

	it('rejects invalid creation payloads and bounds request bodies', async () => {
		for (const payload of [
			null,
			{},
			{ gameId: '', inventory: {} },
			{ gameId: 'x', inventory: { Wood: -1 } },
			{ gameId: 'x', inventory: { Wood: Number.MAX_SAFE_INTEGER + 1 } },
			{ gameId: 'x', inventory: { ['x'.repeat(129)]: 1 } },
			{
				gameId: 'x',
				inventory: Object.fromEntries(
					Array.from({ length: 2001 }, (_, i) => [`item-${i}`, 1])
				),
			},
		]) {
			const response = await runtime.dispatchFetch(
				'https://planner.test/api/rooms',
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(payload),
				}
			)
			expect(response.status).toBeGreaterThanOrEqual(400)
			expect(response.status).toBeLessThan(500)
		}
		const oversized = await runtime.dispatchFetch(
			'https://planner.test/api/rooms',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: ' '.repeat(ROOM_LIMITS.messageBytes + 1),
			}
		)
		expect(oversized.status).toBe(413)
	})

	it('preserves prototype-like item names and bounds accumulated inventory', () =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const room = yield* create(
						JSON.parse('{"__proto__":3,"constructor":4,"Wood":1}')
					)
					expect(Object.hasOwn(room.inventory, '__proto__')).toBe(true)
					const a = yield* connect(room.id)
					yield* a.next
					yield* a.patch(0, JSON.parse('{"__proto__":8,"constructor":9}'))
					expect((yield* a.next).inventory).toEqual(
						JSON.parse('{"__proto__":8,"constructor":9,"Wood":1}')
					)
					const full = yield* create(
						Object.fromEntries(
							Array.from({ length: ROOM_LIMITS.entries }, (_, i) => [
								`item-${i}`,
								1,
							])
						)
					)
					const b = yield* connect(full.id)
					yield* b.next
					expect(yield* b.patch(0, { extra: 1 })).toMatchObject({
						type: 'error',
					})
				})
			)
		))

	it('limits room-wide patch rate and simultaneous connections', () =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const room = yield* create()
					const clients = yield* Effect.all(
						Array.from({ length: ROOM_LIMITS.connections }, () =>
							connect(room.id)
						),
						{ concurrency: 'unbounded' }
					)
					yield* Effect.all(clients.map((client) => client.next))
					const excess = yield* Effect.promise(() =>
						runtime.dispatchFetch(
							`https://planner.test/api/rooms/${room.id}?gameId=test-game`,
							{ headers: { Upgrade: 'websocket' } }
						)
					)
					expect(excess.status).toBe(429)
					const client = clients[0]
					if (!client) throw new Error('Missing client')
					for (let i = 0; i < ROOM_LIMITS.updatesPerWindow; i++) {
						yield* client.patch(0, {})
					}
					expect(yield* client.patch(0, { Wood: 99 })).toEqual({
						type: 'error',
						message: 'Room update limit reached; try again shortly',
					})
				})
			)
		))

	it('rejects malformed RPC payloads without mutating room state and closes oversized frames', async () => {
		const room = await Effect.runPromise(create())
		const result = await runtime.dispatchFetch(
			`https://planner.test/api/rooms/${room.id}?gameId=test-game`,
			{ headers: { Upgrade: 'websocket' } }
		)
		expect(result.status).toBe(101)
		const socket = result.webSocket
		if (!socket) throw new Error('Missing WebSocket')
		socket.accept()
		const patch = {
			type: 'patch',
			requestId: crypto.randomUUID(),
			revision: 0,
			changes: { Wood: 1 },
		}
		for (const payload of [
			{ ...patch, changes: { Wood: -1 } },
			{ ...patch, requestId: 'invalid' },
			{ ...patch, revision: -1 },
			{ ...patch, changes: { ['x'.repeat(129)]: 1 } },
		]) {
			const reply = new Promise<string>((resolve) =>
				socket.addEventListener(
					'message',
					(event) => resolve(String(event.data)),
					{ once: true }
				)
			)
			socket.send(
				JSON.stringify({
					_tag: 'Request',
					id: '1',
					tag: 'patch',
					payload,
					headers: [],
				}) + '\n'
			)
			expect(await reply).toContain('Failure')
		}
		const closed = new Promise<number>((resolve) =>
			socket.addEventListener('close', (event) => resolve(event.code), {
				once: true,
			})
		)
		socket.send(' '.repeat(ROOM_LIMITS.messageBytes + 1))
		expect(await closed).toBe(1009)
		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const client = yield* connect(room.id)
					expect(yield* client.next).toEqual(room)
				})
			)
		)
	})
})
