import { BrowserWorker } from '@effect/platform-browser'
import { Effect, Layer, Stream } from 'effect'
import { RpcClient } from 'effect/rpc'
import { Mount } from 'effect/ui'

import GraphWorker from './graphRouting.worker?worker'
import {
	GraphRoutingRpc,
	type RoutedGraph,
	RoutingInput,
} from './graphRoutingRpc.ts'

const WorkerPlatform = Layer.unwrap(
	Effect.gen(function* () {
		// BrowserWorker closes its protocol but does not terminate dedicated workers.
		const worker = yield* Effect.acquireRelease(
			Effect.try({
				try: () => new GraphWorker(),
				catch: () => 'Could not start routing worker',
			}),
			(worker) => Effect.sync(() => worker.terminate())
		)
		return BrowserWorker.layer(() => worker)
	})
)

const Protocol = RpcClient.layerProtocolWorker({
	size: 1,
	concurrency: 1,
}).pipe(Layer.provide(WorkerPlatform))

/** Mount args coalesce unread geometry; one RPC at a time reuses the worker. */
export const RouteGraph = Mount.makeStream(
	'RouteGraph',
	{ args: { graph: RoutingInput } },
	(_node: HTMLElement, _args, changes) =>
		Stream.unwrap(
			Effect.gen(function* () {
				const client = yield* RpcClient.make(GraphRoutingRpc)
				return changes.pipe(
					Stream.mapEffect(({ graph }) =>
						client.Route({ graph }).pipe(
							Effect.timeout('30 seconds'),
							Effect.match({
								onSuccess: (routes): RoutedGraph => ({
									key: JSON.stringify(graph),
									routes,
								}),
								onFailure: (): RoutedGraph => ({
									key: JSON.stringify(graph),
									routes: null,
								}),
							})
						)
					)
				)
			})
		).pipe(
			Stream.provide(Protocol),
			Stream.catch(() =>
				changes.pipe(
					Stream.map(({ graph }): RoutedGraph => ({
						key: JSON.stringify(graph),
						routes: null,
					}))
				)
			)
		)
)
