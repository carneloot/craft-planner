import { BrowserRuntime, BrowserWorkerRunner } from '@effect/platform-browser'
import { Effect, Layer } from 'effect'
import { RpcServer } from 'effect/rpc'
import { AvoidLib } from 'libavoid-js'

import { createGraphRouter } from './graphRouting.ts'
import { GraphRoutingRpc } from './graphRoutingRpc.ts'

const Handlers = GraphRoutingRpc.toLayer(
	Effect.gen(function* () {
		// Keep the LGPL library's WASM as a separately replaceable asset.
		yield* Effect.tryPromise({
			try: () =>
				AvoidLib.load(
					new URL(
						'../../node_modules/libavoid-js/dist/libavoid.wasm',
						import.meta.url
					).href
				),
			catch: () => 'Could not load connection router',
		})
		const router = yield* Effect.acquireRelease(
			Effect.sync(createGraphRouter),
			(router) => Effect.sync(() => router.destroy())
		)
		return GraphRoutingRpc.of({
			Route: ({ graph }) =>
				Effect.try({
					try: () => router.route(graph),
					catch: () => 'Could not route connections',
				}),
		})
	}).pipe(
		// Start the protocol even when WASM fails so the UI gets a failure reply.
		Effect.catch((error) =>
			Effect.succeed(GraphRoutingRpc.of({ Route: () => Effect.fail(error) }))
		)
	)
)

RpcServer.layer(GraphRoutingRpc).pipe(
	Layer.provide(Handlers),
	Layer.provide(RpcServer.layerProtocolWorkerRunner),
	Layer.provide(BrowserWorkerRunner.layer),
	Layer.launch,
	BrowserRuntime.runMain
)
