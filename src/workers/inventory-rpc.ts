import { GameId } from '#domain/Recipe'
import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'

import { InventorySnapshot } from '../domain/inventory.ts'

export const InventoryRpc = RpcGroup.make(
	Rpc.make('ReadInventory', {
		payload: {
			// Worker RPC uses structured clone. Do not read/base64-encode the file here.
			file: Schema.instanceOf(File, { toCodecJson: () => undefined }),
			gameId: GameId,
		},
		success: InventorySnapshot,
		error: Schema.String,
	})
)
