import { BrowserWorker } from '@effect/platform-browser'
import { Duration, Effect, Fiber, Layer, RcRef, Stream } from 'effect'
import { RpcClient } from 'effect/rpc'
import { Mount } from 'effect/ui'

import GraphWorker from './graphRouting.worker?worker'
import {
	GraphRoutingRpc,
	type RoutedGraph,
	RoutingInput,
} from './graphRoutingRpc.ts'

const acquireSession = Effect.gen(function* () {
	const { worker, terminate } = yield* Effect.acquireRelease(
		Effect.gen(function* () {
			const worker = yield* Effect.try({
				try: () => new GraphWorker(),
				catch: () => 'Could not start routing worker',
			})
			const terminate = yield* Effect.cached(
				Effect.sync(() => worker.terminate())
			)
			return { worker, terminate }
		}),
		// BrowserWorker closes its protocol but does not terminate dedicated workers.
		({ terminate }) => terminate
	)
	const protocol = RpcClient.layerProtocolWorker({
		size: 1,
		concurrency: 1,
	}).pipe(Layer.provide(BrowserWorker.layer(() => worker)))
	// Return the termination handle even if the worker never signals readiness.
	const client = yield* Effect.gen(function* () {
		const context = yield* Layer.build(protocol)
		return yield* RpcClient.make(GraphRoutingRpc).pipe(Effect.provide(context))
	}).pipe(Effect.forkScoped)
	return { client, terminate }
})

/** Mount args coalesce unread geometry; one RPC at a time reuses the worker. */
export const RouteGraph = Mount.makeStream(
	'RouteGraph',
	{ args: { graph: RoutingInput } },
	(_node: HTMLElement, _args, changes) =>
		Stream.unwrap(
			Effect.gen(function* () {
				const sessions = yield* RcRef.make({
					acquire: acquireSession,
					idleTimeToLive: Duration.infinity,
				})
				return changes.pipe(
					Stream.mapEffect(({ graph }) =>
						Effect.gen(function* () {
							const session = yield* RcRef.get(sessions)
							const request = yield* Effect.gen(function* () {
								const client = yield* Fiber.join(session.client)
								return yield* client.Route({ graph })
							}).pipe(Effect.forkScoped)
							return yield* Fiber.join(request).pipe(
								Effect.timeout('10 seconds'),
								// Time out the join, not the RPC: kill synchronous WASM
								// before the request scope waits for RPC cleanup.
								Effect.onError(() =>
									session.terminate.pipe(
										Effect.andThen(RcRef.invalidate(sessions))
									)
								)
							)
						}).pipe(
							// Each request releases its borrow; healthy idle workers
							// remain cached, invalidated workers are closed.
							Effect.scoped,
							Effect.match({
								onSuccess: (routes): RoutedGraph => ({
									key: JSON.stringify(graph),
									routes,
								}),
								onFailure: () => ({
									key: JSON.stringify(graph),
									routes: null,
								}),
							})
						)
					)
				)
			})
		)
)
