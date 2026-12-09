import { GameId } from '#domain/Recipe'
import { BrowserWorker } from '@effect/platform-browser'
import { Effect, Layer } from 'effect'
import { RpcClient } from 'effect/rpc'

import { InventoryRpc } from './inventory-rpc.ts'
import InventoryWorker from './inventory.worker?worker'

const WorkerPlatform = Layer.unwrap(
	Effect.gen(function* () {
		// The browser adapter closes the protocol but does not terminate the worker.
		const worker = yield* Effect.acquireRelease(
			Effect.try({
				try: () => new InventoryWorker(),
				catch: () =>
					'Could not start the inventory worker. Choose the file again.',
			}),
			(worker) => Effect.sync(() => worker.terminate())
		)
		return BrowserWorker.layer(() => worker)
	})
)

const RpcProtocol = RpcClient.layerProtocolWorker({
	size: 1,
	concurrency: 1,
}).pipe(Layer.provide(WorkerPlatform))

/** A fresh scoped worker per file, released on success, failure or interruption. */
export const readInventoryInWorker = Effect.fn('Inventory.readInWorker')(
	function* (file: File, gameId: GameId) {
		const client = yield* RpcClient.make(InventoryRpc)
		return yield* client.ReadInventory({ file, gameId })
	},
	Effect.scoped,
	Effect.provide(RpcProtocol),
	Effect.timeout('30 seconds'),
	Effect.mapError((error) =>
		typeof error === 'string'
			? error
			: 'Could not load the inventory in the worker. Choose the file again.'
	)
)
