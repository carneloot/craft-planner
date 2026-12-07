import { BrowserRuntime, BrowserWorkerRunner } from '@effect/platform-browser'
import { Layer } from 'effect'
import { RpcServer } from 'effect/rpc'

import { readInventoryFile } from '../domain/inventory.ts'
import { InventoryRpc } from './inventory-rpc.ts'

RpcServer.layer(InventoryRpc).pipe(
	Layer.provide(
		InventoryRpc.toLayer({
			ReadInventory: ({ file, gameId }) => readInventoryFile(file, gameId),
		})
	),
	Layer.provide(RpcServer.layerProtocolWorkerRunner),
	Layer.provide(BrowserWorkerRunner.layer),
	Layer.launch,
	BrowserRuntime.runMain
)
