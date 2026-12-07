import {
	ROOM_LIMITS,
	RoomInventory,
	RoomPatch,
	RoomQuantity,
	RoomServerMessage,
	RoomSnapshot,
} from '#domain/room'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const snapshot = {
	id: 'a'.repeat(32),
	gameId: 'any-game',
	inventory: { Wood: 1 },
	revision: 0,
}
const requestId = '018f6b3d-8613-7c72-a551-1db1d210aa95'

describe('shared room schemas', () => {
	it('decodes snapshots and every server message variant', () => {
		expect(Schema.decodeUnknownSync(RoomSnapshot)(snapshot)).toEqual(snapshot)
		const messages = [
			{ type: 'state', ...snapshot },
			{ type: 'state', ...snapshot, requestId },
			{ type: 'conflict', ...snapshot, requestId },
			{ type: 'error', message: 'Invalid patch' },
		]
		for (const message of messages) {
			expect(Schema.decodeUnknownSync(RoomServerMessage)(message)).toEqual(
				message
			)
		}
	})

	it('requires bounded UUID request IDs on patches and conflicts', () => {
		const patch = { type: 'patch', requestId, revision: 0, changes: {} }
		expect(Schema.decodeUnknownSync(RoomPatch)(patch)).toEqual(patch)
		for (const invalid of [undefined, '', 'x'.repeat(1000), 'not-a-uuid']) {
			expect(() =>
				Schema.decodeUnknownSync(RoomPatch)({ ...patch, requestId: invalid })
			).toThrow()
			expect(() =>
				Schema.decodeUnknownSync(RoomServerMessage)({
					type: 'conflict',
					...snapshot,
					requestId: invalid,
				})
			).toThrow()
		}
	})

	it('accepts finite nonnegative quantities up to the safe number limit', () => {
		for (const value of [0, 0.5, 1, Number.MAX_SAFE_INTEGER]) {
			expect(Schema.decodeUnknownSync(RoomQuantity)(value)).toBe(value)
		}
		for (const value of [
			-1,
			NaN,
			Infinity,
			-Infinity,
			Number.MAX_SAFE_INTEGER + 1,
			'1',
			null,
		]) {
			expect(() => Schema.decodeUnknownSync(RoomQuantity)(value)).toThrow()
		}
	})

	it('requires safe integer revisions and capability-shaped room IDs', () => {
		for (const revision of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
			expect(() =>
				Schema.decodeUnknownSync(RoomSnapshot)({ ...snapshot, revision })
			).toThrow()
		}
		for (const id of [
			'',
			'A'.repeat(32),
			'a'.repeat(31),
			'a'.repeat(33),
			'../rooms',
		]) {
			expect(() =>
				Schema.decodeUnknownSync(RoomSnapshot)({ ...snapshot, id })
			).toThrow()
		}
	})

	it('bounds names, entries and UTF-8 serialized inventory size', () => {
		const decode = Schema.decodeUnknownSync(RoomInventory)
		expect(
			decode({ ['x'.repeat(ROOM_LIMITS.itemNameLength)]: 0 })
		).toBeDefined()
		for (const invalid of [
			{ '': 1 },
			{ ['x'.repeat(ROOM_LIMITS.itemNameLength + 1)]: 1 },
			Object.fromEntries(
				Array.from({ length: ROOM_LIMITS.entries + 1 }, (_, i) => [
					`item-${i}`,
					1,
				])
			),
			Object.fromEntries(
				Array.from({ length: 1000 }, (_, i) => [`${i}${'界'.repeat(120)}`, 1])
			),
		]) {
			expect(() => decode(invalid)).toThrow()
		}
	})

	it('retains prototype-looking item keys as own data properties', () => {
		const inventory = JSON.parse(
			'{"__proto__":1,"constructor":2,"prototype":3,"toString":4}'
		)
		const decoded = Schema.decodeUnknownSync(RoomInventory)(inventory)
		expect(JSON.stringify(decoded)).toBe(JSON.stringify(inventory))
		expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype)
		expect(Object.hasOwn(decoded, '__proto__')).toBe(true)
	})
})
