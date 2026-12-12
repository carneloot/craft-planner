import { emptyInventorySync, type InventorySync } from '#domain/inventory'
import {
	RoomPatch,
	type RoomServerMessage,
	type RoomSnapshot,
} from '#domain/room'
import {
	roomAttempts,
	roomConnection,
	roomLiveSync,
	roomState,
	roomWriter,
	type RoomState,
} from '#state/Rooms'
import { localPlans, SavedPlans } from '#state/SavedPlans'
import { expect, it } from '@effect/vitest'
import { Effect, Fiber, Queue, Schema, Stream } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import type { RpcMessage } from 'effect/rpc'
import { TestClock } from 'effect/testing'
import { afterEach, vi } from 'vitest'

import { emptyPlan } from '../fixtures.ts'
import {
	asGameId,
	asRoomId,
	containerId,
	engineRecipeId,
	itemId,
} from '../ids.ts'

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
	const gameId = asGameId('queue-test')
	const snapshot: RoomSnapshot = {
		id: asRoomId('a'.repeat(32)),
		gameId,
		inventory: { [itemId('Wood')]: 10 },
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
		control: (active: boolean) => {
			const control = registry.get(roomLiveSync(gameId))
			if (control === null) throw new Error('Room controls unavailable')
			return control(active)
		},
		reply: (request: RpcMessage.RequestEncoded, value: RoomServerMessage) =>
			socket.receive({
				_tag: 'Exit',
				requestId: request.id,
				exit: { _tag: 'Success', value },
			}),
		write: (Wood: number) =>
			registry.get(roomWriter(gameId))?.({ [itemId('Wood')]: Wood }),
		writeLive: (Wood: number, status?: InventorySync) =>
			registry.get(roomWriter(gameId))?.(
				{ [itemId('Wood')]: Wood },
				'live',
				status
			),
		state: () => registry.get(roomState(gameId)),
		respond: (request: RpcMessage.RequestEncoded, current: RoomSnapshot) => {
			const patch = Schema.decodeUnknownSync(RoomPatch)(request.payload)
			const accepted = patch.revision === current.revision
			const next = accepted
				? {
						...current,
						revision: current.revision + 1,
						inventory: { ...current.inventory, ...patch.changes },
						...(patch.inventorySync !== undefined
							? { inventorySync: patch.inventorySync }
							: {}),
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
	'claims and releases hosting before allowing live writes, without allowing manual host edits',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			const claim = yield* room.control(true).pipe(Effect.forkScoped)
			const claimRequest = yield* Queue.take(room.requests)
			expect(claimRequest.tag).toBe('claimLiveSync')
			const locked = { ...room.snapshot, liveSync: true, revision: 1 }
			room.publish(locked)
			yield* room.until((state) => state.liveSync)
			expect(room.state().hosting).toBe(false)
			room.write(99)
			room.writeLive(88)
			expect(room.state().inventory[itemId('Wood')]).toBe(10)
			room.reply(claimRequest, { type: 'state', ...locked })
			expect(yield* Fiber.join(claim)).toBeNull()
			expect(room.state().hosting).toBe(true)
			room.write(99)
			expect(room.state().inventory[itemId('Wood')]).toBe(10)
			const inventorySync: InventorySync = {
				...emptyInventorySync,
				stations: [
					{
						id: containerId('station'),
						name: 'Shared station',
						state: 'running',
						recipeId: engineRecipeId('12345'),
						craftable: 35,
					},
				],
				paused: false,
			}
			room.writeLive(12, inventorySync)
			const write = yield* Queue.take(room.requests)
			expect(Schema.decodeUnknownSync(RoomPatch)(write.payload).source).toBe(
				'live'
			)
			const updated = room.respond(write, locked)
			yield* room.until((state) => !state.pending)
			expect(room.state().inventory[itemId('Wood')]).toBe(12)
			expect(room.state().inventorySync).toEqual(inventorySync)
			const release = yield* room.control(false).pipe(Effect.forkScoped)
			const releaseRequest = yield* Queue.take(room.requests)
			expect(releaseRequest.tag).toBe('releaseLiveSync')
			const unlocked = { ...updated, liveSync: false, revision: 3 }
			room.reply(releaseRequest, { type: 'state', ...unlocked })
			expect(yield* Fiber.join(release)).toBeNull()
			expect(room.state().hosting).toBe(false)
			expect(room.state().inventorySync).toBeNull()
			room.writeLive(80)
			expect(room.state().inventory[itemId('Wood')]).toBe(12)
			room.write(7)
			room.respond(yield* Queue.take(room.requests), unlocked)
			yield* room.until((state) => !state.pending)
			expect(room.state().inventory[itemId('Wood')]).toBe(7)
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'drops queued manual edits when a host locks the room and preserves the authoritative counts',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			room.write(9)
			const pending = yield* Queue.take(room.requests)
			room.write(8)
			room.publish({
				...room.snapshot,
				liveSync: true,
				revision: 1,
				inventory: { [itemId('Wood')]: 30 },
			})
			yield* room.until((state) => state.liveSync)
			expect(room.state().inventory[itemId('Wood')]).toBe(30)
			room.write(99)
			expect(room.state().inventory[itemId('Wood')]).toBe(30)
			room.publish({
				...room.snapshot,
				revision: 2,
				liveSync: false,
				inventory: { [itemId('Wood')]: 30 },
			})
			yield* room.until((state) => !state.liveSync)
			const afterUnlock = room.state().inventory[itemId('Wood')]
			room.write(6)
			room.reply(pending, { type: 'error', message: 'Manual edits locked' })
			yield* TestClock.adjust('0 seconds')
			expect(yield* Queue.size(room.requests)).toBe(1)
			const fresh = yield* Queue.take(room.requests)
			expect(Schema.decodeUnknownSync(RoomPatch)(fresh.payload).revision).toBe(
				2
			)
			room.respond(fresh, {
				...room.snapshot,
				revision: 2,
				liveSync: false,
				inventory: { [itemId('Wood')]: 30 },
			})
			yield* room.until((state) => !state.pending)
			expect(afterUnlock).toBe(30)
			expect(room.state().inventory[itemId('Wood')]).toBe(6)
			expect(yield* Queue.size(room.requests)).toBe(0)
			const claim = yield* room.control(true).pipe(Effect.forkScoped)
			room.reply(yield* Queue.take(room.requests), {
				type: 'error',
				message: 'Another connection hosts live sync',
			})
			expect(yield* Fiber.join(claim)).toContain('Another connection')
			expect(room.state().hosting).toBe(false)
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'closes the socket after an uncertain host claim instead of keeping an orphaned lock',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			const claim = yield* room.control(true).pipe(Effect.forkScoped)
			yield* Queue.take(room.requests)
			yield* TestClock.adjust('10 seconds')
			expect(yield* Fiber.join(claim)).toContain('disconnected')
			yield* room.until((state) => state.status === 'disconnected')
			expect(room.socket.readyState).toBe(3)
			expect(room.state().hosting).toBe(false)
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'closes the socket when an in-progress host claim is interrupted',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			const claim = yield* room.control(true).pipe(Effect.forkScoped)
			yield* Queue.take(room.requests)
			yield* Fiber.interrupt(claim)
			yield* TestClock.adjust('0 seconds')
			expect(room.socket.readyState).toBe(3)
			expect(room.state().hosting).toBe(false)
		}).pipe(Effect.provide(AtomRegistry.layer))
)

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
			expect(room.state().inventory[itemId('Wood')]).toBe(8)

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
			expect(final.inventory[itemId('Wood')]).toBe(20)
			expect(room.state().inventory[itemId('Wood')]).toBe(20)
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
	'reconnects by itself after a dropped connection, backing off while the room stays down',
	() =>
		Effect.gen(function* () {
			const room = yield* connectRoom
			room.socket.close()
			yield* room.until((state) => state.status === 'disconnected')
			room.write(99)
			expect(room.state().inventory).toEqual({ Wood: 10 })
			yield* TestClock.adjust('999 millis')
			expect(room.sockets).toHaveLength(1)
			yield* TestClock.adjust('1 millis')
			yield* Queue.take(room.requests)
			expect(room.sockets).toHaveLength(2)
			room.sockets[1]?.close()
			yield* room.until((state) => state.status === 'disconnected')
			yield* TestClock.adjust('1 second')
			expect(room.sockets).toHaveLength(2)
			yield* TestClock.adjust('1 second')
			const watch = yield* Queue.take(room.requests)
			room.sockets[2]?.receive({
				_tag: 'Chunk',
				requestId: watch.id,
				values: [room.snapshot],
			})
			yield* room.until((state) => state.status === 'connected')
			expect(room.state().error).toBeNull()
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect('reconnects in place, keeping the room for its live sync host', () =>
	Effect.gen(function* () {
		const registry = yield* AtomRegistry.AtomRegistry
		const room = yield* connectRoom
		const gameId = room.snapshot.gameId
		room.socket.close()
		yield* room.until((state) => state.status === 'disconnected')
		const ids: Array<string | null> = []
		const unsubscribe = registry.subscribe(roomState(gameId), (state) =>
			ids.push(state.id)
		)
		yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))
		registry.set(roomAttempts(gameId), registry.get(roomAttempts(gameId)) + 1)
		const watch = yield* Queue.take(room.requests)
		expect(watch.tag).toBe('watch')
		const socket = room.sockets[1]
		if (!socket) throw new Error('No WebSocket reopened')
		socket.receive({
			_tag: 'Chunk',
			requestId: watch.id,
			values: [{ ...room.snapshot, inventory: { [itemId('Wood')]: 12 } }],
		})
		yield* room.until((state) => state.status === 'connected')
		expect(room.state().inventory).toEqual({ Wood: 12 })
		expect(ids.length).toBeGreaterThan(0)
		expect(ids.every((id) => id === room.snapshot.id)).toBe(true)
	}).pipe(Effect.provide(AtomRegistry.layer))
)

it.effect(
	'room inventory replaces only stock, and leaving restores solo stock for each game',
	() =>
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const solo = {
				...emptyPlan,
				targets: [{ item: itemId('Helmet'), qty: 3 }],
				inventory: { Ore: 17, Coal: 4 },
			}
			const gameId = asGameId('future-game')
			registry.set(SavedPlans.family(gameId), solo)
			registry.set(localPlans(asGameId('other-game')), {
				recipeChoice: {},
				gather: [],
				inventory: { Ore: 99 },
			})
			const idle = registry.get(roomState(gameId))
			registry.set(roomState(gameId), {
				...idle,
				id: asRoomId('a'.repeat(32)),
				status: 'connected',
				inventory: { [itemId('Ore')]: 6, [itemId('Wood')]: 21 },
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
				targets: [{ item: itemId('Helmet'), qty: 8 }],
				inventory: { [itemId('Ore')]: 2, Wood: 21 },
			})
			expect(registry.get(SavedPlans.family(gameId)).inventory).toEqual({
				Ore: 2,
				Wood: 21,
			})
			expect(registry.get(localPlans(gameId))).toEqual({
				recipeChoice: {},
				gather: [],
				inventory: solo.inventory,
			})
			expect(registry.get(SavedPlans.family(gameId)).targets).toEqual([
				{ item: 'Helmet', qty: 8 },
			])
			registry.set(SavedPlans.family(gameId), {
				...registry.get(SavedPlans.family(gameId)),
				inventory: { Ore: 2, Wood: 21, Ash: 0 },
			})
			expect(registry.get(SavedPlans.family(gameId)).inventory).toEqual({
				Ore: 2,
				Wood: 21,
				Ash: 0,
			})
			expect(
				registry.get(SavedPlans.family(asGameId('other-game'))).inventory
			).toEqual({
				Ore: 99,
			})
			registry.set(roomState(gameId), {
				...registry.get(roomState(gameId)),
				liveSync: true,
				hosting: true,
			})
			registry.set(SavedPlans.family(gameId), {
				...registry.get(SavedPlans.family(gameId)),
				targets: [{ item: itemId('Helmet'), qty: 11 }],
				inventory: { [itemId('Ore')]: 100 },
			})
			expect(registry.get(SavedPlans.family(gameId)).inventory).toEqual({
				Ore: 2,
				Wood: 21,
				Ash: 0,
			})
			expect(registry.get(SavedPlans.family(gameId)).targets).toEqual([
				{ item: 'Helmet', qty: 11 },
			])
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
				targets: [{ item: 'Helmet', qty: 11 }],
			})
		}).pipe(Effect.provide(AtomRegistry.layer))
)
