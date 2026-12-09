import { Schema } from 'effect'
import * as HttpApi from 'effect/http-api/HttpApi'
import * as HttpApiEndpoint from 'effect/http-api/HttpApiEndpoint'
import * as HttpApiGroup from 'effect/http-api/HttpApiGroup'
import * as HttpApiSchema from 'effect/http-api/HttpApiSchema'
import * as Rpc from 'effect/rpc/Rpc'
import * as RpcGroup from 'effect/rpc/RpcGroup'

import { InventorySync } from './inventory'
import { GameId, ItemId } from './Recipe.ts'

export const ROOM_LIMITS = {
	messageBytes: 512 * 1024,
	inventoryBytes: 256 * 1024,
	entries: 2000,
	itemNameLength: 128,
	connections: 16,
	updatesPerWindow: 60,
	windowMs: 10_000,
} as const

/** A room reference. Invite URLs may carry any string, so only the brand applies. */
export const RoomId = Schema.String.pipe(Schema.brand('RoomId'))
export type RoomId = typeof RoomId.Type
/** The form of the room IDs the server issues. */
export const ValidRoomId = RoomId.check(Schema.isPattern(/^[a-f0-9]{32}$/))
export const RoomGameId = GameId.check(Schema.isBetweenLength(1, 128))
export const RoomRevision = Schema.Number.check(
	Schema.isInt(),
	Schema.isGreaterThanOrEqualTo(0)
)
export const RoomRequestId = Schema.String.check(
	Schema.isPattern(
		/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
	)
)
export const RoomQuantity = Schema.Number.check(
	Schema.isFinite(),
	Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
)

// Validate names without filtering record keys. Every own key, including
// "__proto__" and "constructor", is an ordinary item name.
export const RoomInventory = Schema.Record(ItemId, RoomQuantity).check(
	Schema.isMaxProperties(ROOM_LIMITS.entries),
	Schema.makeFilter((inventory) =>
		Object.keys(inventory).every(
			(name) => name.length > 0 && name.length <= ROOM_LIMITS.itemNameLength
		)
	),
	Schema.makeFilter(
		(inventory) =>
			new TextEncoder().encode(JSON.stringify(inventory)).byteLength <=
			ROOM_LIMITS.inventoryBytes
	)
)
export type RoomInventory = typeof RoomInventory.Type

export const CreateRoom = Schema.Struct({
	gameId: RoomGameId,
	inventory: RoomInventory,
})
export type CreateRoom = typeof CreateRoom.Type

/** Relay the same observations used locally, with a room payload bound. */
const RoomInventorySync = InventorySync.check(
	Schema.makeFilter(
		(status) =>
			new TextEncoder().encode(JSON.stringify(status)).byteLength <=
			ROOM_LIMITS.inventoryBytes
	)
)

export const RoomSnapshot = Schema.Struct({
	id: ValidRoomId,
	gameId: RoomGameId,
	inventory: RoomInventory,
	revision: RoomRevision,
	liveSync: Schema.optionalKey(Schema.Boolean),
	inventorySync: Schema.optionalKey(Schema.NullOr(RoomInventorySync)),
})
export type RoomSnapshot = typeof RoomSnapshot.Type

export const RoomPatch = Schema.Struct({
	type: Schema.Literal('patch'),
	requestId: RoomRequestId,
	revision: RoomRevision,
	changes: RoomInventory,
	source: Schema.optionalKey(Schema.Literal('live')),
	inventorySync: Schema.optionalKey(RoomInventorySync),
})
export type RoomPatch = typeof RoomPatch.Type

export const RoomServerMessage = Schema.Union([
	Schema.Struct({
		type: Schema.Literal('state'),
		...RoomSnapshot.fields,
		requestId: Schema.optionalKey(RoomRequestId),
	}),
	Schema.Struct({
		type: Schema.Literal('conflict'),
		...RoomSnapshot.fields,
		requestId: RoomRequestId,
	}),
	Schema.Struct({ type: Schema.Literal('error'), message: Schema.String }),
])
export type RoomServerMessage = typeof RoomServerMessage.Type

export const RoomsApi = HttpApi.make('RoomsApi').add(
	HttpApiGroup.make('rooms').add(
		HttpApiEndpoint.post('create', '/api/rooms', {
			payload: CreateRoom,
			success: RoomSnapshot.pipe(HttpApiSchema.status(201)),
		})
	)
)

export const RoomRpcs = RpcGroup.make(
	Rpc.make('watch', {
		payload: { gameId: RoomGameId },
		success: RoomSnapshot,
		stream: true,
	}),
	Rpc.make('patch', { payload: RoomPatch, success: RoomServerMessage }),
	Rpc.make('claimLiveSync', { success: RoomServerMessage }),
	Rpc.make('releaseLiveSync', { success: RoomServerMessage })
)
