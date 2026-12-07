import { RoomPatch, type RoomSnapshot } from '#domain/room'
import {
	roomConnection,
	roomState,
	roomWriter,
	type RoomState,
} from '#state/Rooms'
import { localPlans, SavedPlans } from '#state/SavedPlans'
import { expect, it } from '@effect/vitest'
import { Effect, Queue, Schema, Stream } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import type { RpcMessage } from 'effect/rpc'
import { TestClock } from 'effect/testing'
import { afterEach, vi } from 'vitest'

import { emptyPlan } from '../fixtures.ts'

afterEach(() => vi.unstubAllGlobals())

/** Control delivery order at the WebSocket boundary, using the real RPC client. */
const connectRoom = Effect.gen(function* () {
	const registry = yield* AtomRegistry.AtomRegistry
	const requests = yield* Queue.unbounded<RpcMessage.RequestEncoded>()
	const states = yield* Queue.unbounded<RoomState>()
	const sockets: TestSocket[] = []
	class TestSocket extends EventTarget {
		readyState = 1
		constructor(_url: string) {
			super()
			sockets.push(this)
		}
		send(data: string | Uint8Array) {
			const text =
				typeof data === 'string' ? data : new TextDecoder().decode(data)
			for (const line of text.trim().split('\n')) {
				const message: RpcMessage.FromClientEncoded = JSON.parse(line)
				if (message._tag === 'Request') Queue.offerUnsafe(requests, message)
				if (message._tag === 'Ping') this.receive({ _tag: 'Pong' })
			}
		}
		receive(message: RpcMessage.FromServerEncoded) {
			this.dispatchEvent(
				new MessageEvent('message', { data: JSON.stringify(message) + '\n' })
			)
		}
		close() {
			this.readyState = 3
			this.dispatchEvent(new CloseEvent('close', { code: 1006 }))
		}
	}
	vi.stubGlobal('WebSocket', TestSocket)
	const gameId = 'queue-test'
	const snapshot: RoomSnapshot = {
		id: 'a'.repeat(32),
		gameId,
		inventory: { Wood: 10 },
		revision: 0,
	}
	const unsubscribe = registry.subscribe(roomState(gameId), (state) =>
		Queue.offerUnsafe(states, state)
	)
	yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))
	yield* roomConnection(gameId, snapshot.id).pipe(
		Stream.runDrain,
		Effect.forkScoped
	)
	const watch = yield* Queue.take(requests)
	const socket = sockets[0]
	if (!socket) throw new Error('No WebSocket opened')
	const until = (predicate: (state: RoomState) => boolean) =>
		Effect.suspend(() =>
			predicate(registry.get(roomState(gameId)))
				? Effect.void
				: Stream.fromQueue(states).pipe(
						Stream.filter(() => predicate(registry.get(roomState(gameId)))),
						Stream.take(1),
						Stream.runDrain
					)
		)
	const publish = (value: RoomSnapshot) =>
		socket.receive({ _tag: 'Chunk', requestId: watch.id, values: [value] })
	publish(snapshot)
	yield* until((state) => state.status === 'connected')
	return {
		snapshot,
		socket,
		sockets,
		requests,
		publish,
		until,
		write: (Wood: number) => registry.get(roomWriter(gameId))?.({ Wood }),
		state: () => registry.get(roomState(gameId)),
		respond: (request: RpcMessage.RequestEncoded, current: RoomSnapshot) => {
			const patch = Schema.decodeUnknownSync(RoomPatch)(request.payload)
			const accepted = patch.revision === current.revision
			const next = accepted
				? {
						...current,
						revision: current.revision + 1,
						inventory: { ...current.inventory, ...patch.changes },
					}
				: current
			socket.receive({
				_tag: 'Exit',
				requestId: request.id,
				exit: {
					_tag: 'Success',
					value: {
						type: accepted ? 'state' : 'conflict',
						...next,
						requestId: patch.requestId,
					},
				},
			})
			return next
		},
	}
})

it.effect(
	'queues local edits without rebasing old counts over a newer remote edit',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			room.write(9)
			const first = yield* Queue.take(room.requests)
			room.write(8)
			const revision1 = room.respond(first, room.snapshot)
			const second = yield* Queue.take(room.requests)
			const revision2 = room.respond(second, revision1)
			yield* room.until((state) => !state.pending)
			expect(room.state().inventory.Wood).toBe(8)

			room.write(7)
			const third = yield* Queue.take(room.requests)
			room.write(6)
			const revision3 = { ...revision2, revision: 3, inventory: { Wood: 7 } }
			const remote = { ...revision3, revision: 4, inventory: { Wood: 20 } }
			room.publish(revision3)
			room.publish(remote)
			yield* room.until((state) => state.revision === 4)
			room.respond(third, revision2)
			const queued = yield* Queue.take(room.requests)
			const final = room.respond(queued, remote)
			yield* room.until((state) => !state.pending)
			expect(final.inventory.Wood).toBe(20)
			expect(room.state().inventory.Wood).toBe(20)
			expect(room.state().error).toContain('Someone changed')
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'closes the transport after a patch timeout while retaining last known stock',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			room.write(9)
			yield* Queue.take(room.requests)
			yield* TestClock.adjust('10 seconds')
			yield* room.until((state) => state.status === 'disconnected')
			expect(room.state().inventory).toEqual({ Wood: 10 })
			expect(room.state().pending).toBe(false)
			expect(room.socket.readyState).toBe(3)
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'does not reopen an unsubscribed socket after a dropped connection',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			room.socket.close()
			yield* room.until((state) => state.status === 'disconnected')
			yield* TestClock.adjust('1 minute')
			expect(
				room.sockets.filter((socket) => socket.readyState === 1)
			).toHaveLength(0)
			room.write(99)
			expect(room.state().inventory).toEqual({ Wood: 10 })
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'room inventory replaces only stock, and leaving restores solo stock for each game',
	() =>
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const solo = {
				...emptyPlan,
				targets: [{ item: 'Helmet', qty: 3 }],
				inventory: { Ore: 17, Coal: 4 },
			}
			const gameId = 'future-game'
			registry.set(localPlans(gameId), solo)
			registry.set(localPlans('other-game'), {
				...emptyPlan,
				inventory: { Ore: 99 },
			})
			const idle = registry.get(roomState(gameId))
			registry.set(roomState(gameId), {
				...idle,
				id: 'a'.repeat(32),
				status: 'connected',
				inventory: { Ore: 6, Wood: 21 },
			})
			expect(registry.get(SavedPlans.family(gameId))).toEqual({
				...solo,
				inventory: { Ore: 6, Wood: 21 },
			})
			registry.set(roomWriter(gameId), (changes) => {
				const room = registry.get(roomState(gameId))
				registry.set(roomState(gameId), {
					...room,
					inventory: { ...room.inventory, ...changes },
				})
			})
			registry.set(SavedPlans.family(gameId), {
				...registry.get(SavedPlans.family(gameId)),
				targets: [{ item: 'Helmet', qty: 8 }],
				inventory: { Ore: 2, Wood: 21 },
			})
			expect(registry.get(SavedPlans.family(gameId)).inventory).toEqual({
				Ore: 2,
				Wood: 21,
			})
			expect(registry.get(localPlans(gameId))).toEqual({
				...solo,
				targets: [{ item: 'Helmet', qty: 8 }],
			})
			registry.set(SavedPlans.family(gameId), {
				...registry.get(SavedPlans.family(gameId)),
				inventory: { Ore: 2, Wood: 21, Ash: 0 },
			})
			expect(registry.get(SavedPlans.family(gameId)).inventory).toEqual({
				Ore: 2,
				Wood: 21,
				Ash: 0,
			})
			expect(registry.get(SavedPlans.family('other-game')).inventory).toEqual({
				Ore: 99,
			})
			registry.set(roomState(gameId), {
				...registry.get(roomState(gameId)),
				status: 'disconnected',
			})
			registry.set(SavedPlans.family(gameId), {
				...registry.get(SavedPlans.family(gameId)),
				inventory: { Ore: 100 },
			})
			expect(registry.get(SavedPlans.family(gameId)).inventory).toEqual({
				Ore: 2,
				Wood: 21,
				Ash: 0,
			})
			registry.set(roomState(gameId), idle)
			expect(registry.get(SavedPlans.family(gameId))).toEqual({
				...solo,
				targets: [{ item: 'Helmet', qty: 8 }],
			})
		}).pipe(Effect.provide(AtomRegistry.layer))
)
