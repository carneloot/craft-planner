import { expect, it } from '@effect/vitest'
import { Deferred, Effect, Schema } from 'effect'
import { TestClock } from 'effect/testing'
import { Mount } from 'effect/ui'
import { BrowserHost, Html } from 'effect/ui/html'
import { TestHost } from 'effect/ui/testing'
import { vi } from 'vitest'

import { RoutingInput } from '../../src/components/graphRoutingRpc.ts'
import { RouteGraph } from '../../src/components/RouteGraph.ts'

const workerState = vi.hoisted(() => ({
	mode: 'route' as 'startup' | 'route' | 'rpc' | 'crash' | 'success',
	alive: 0,
	events: [] as string[],
	onWaiting: () => {},
}))

vi.mock('../../src/components/graphRouting.worker?worker', () => ({
	default: class extends EventTarget {
		constructor() {
			super()
			workerState.alive++
			workerState.events.push('spawn')
		}
		addEventListener(
			type: string,
			callback: EventListenerOrEventListenerObject | null,
			options?: boolean | AddEventListenerOptions
		) {
			super.addEventListener(type, callback, options)
			if (type !== 'message') return
			queueMicrotask(() => {
				if (workerState.mode === 'startup') workerState.onWaiting()
				else this.dispatchEvent(new MessageEvent('message', { data: [0] }))
			})
		}
		postMessage(message: [number, { _tag: string; id: number }]) {
			if (message[0] === 1) workerState.events.push('close')
			if (message[1]?._tag === 'Interrupt') workerState.events.push('interrupt')
			if (message[1]?._tag === 'Request') workerState.onWaiting()
			if (message[1]?._tag === 'Request' && workerState.mode === 'crash')
				queueMicrotask(() =>
					this.dispatchEvent(
						new ErrorEvent('error', { message: 'Worker crashed' })
					)
				)
			if (
				message[1]?._tag === 'Request' &&
				(workerState.mode === 'success' || workerState.mode === 'rpc')
			)
				queueMicrotask(() =>
					this.dispatchEvent(
						new MessageEvent('message', {
							data: [
								1,
								{
									_tag: 'Exit',
									requestId: message[1].id,
									exit:
										workerState.mode === 'rpc'
											? {
													_tag: 'Failure',
													cause: [{ _tag: 'Fail', error: 'Routing failed' }],
												}
											: {
													_tag: 'Success',
													value: [
														[
															{ x: 220, y: 32 },
															{ x: 600, y: 32 },
														],
													],
												},
								},
							],
						})
					)
				)
		}
		terminate() {
			workerState.alive--
			workerState.events.push('terminate')
		}
	},
}))

const RoutingView = Html.component({
	name: 'RoutingTest',
	props: Schema.Struct({ graph: RoutingInput }),
	model: Schema.String,
	message: Schema.String,
}).make({
	init: () => 'pending',
	update: ($, value) => $.set(value),
	view: (h, result) =>
		h.div
			.onMount(
				RouteGraph({ graph: h.props.graph }).pipe(Mount.map(JSON.stringify))
			)
			.children(result),
})

const graph = {
	nodes: [
		{ item: 'a', x: 0, y: 0 },
		{ item: 'b', x: 600, y: 0 },
	],
	edges: [{ from: 'a', to: 'b' }],
}

for (const mode of ['startup', 'route', 'rpc', 'crash'] as const)
	it.effect(
		`discards the worker after ${mode} failure and routes the next geometry`,
		() =>
			Effect.gen(function* () {
				workerState.mode = mode
				workerState.alive = 0
				workerState.events = []
				const waiting = yield* Deferred.make<void>()
				workerState.onWaiting = () => {
					Deferred.doneUnsafe(waiting, Effect.void)
				}
				const container = document.createElement('div')
				yield* Effect.scoped(
					Effect.gen(function* () {
						const root = yield* BrowserHost.mountEffect(
							RoutingView,
							{ graph },
							container
						)
						yield* TestHost.settle
						yield* Deferred.await(waiting)
						if (mode === 'startup' || mode === 'route') {
							yield* TestClock.adjust('9 seconds')
							expect(container.textContent).toBe('pending')
							expect(workerState.alive).toBe(1)
							yield* TestClock.adjust('1 second')
						}
						yield* TestHost.settle
						// A native crash starts transport cleanup before reporting
						// failure. Otherwise hard-stop before cooperative cleanup.
						if (mode !== 'crash')
							expect(workerState.events.slice(0, 2)).toEqual([
								'spawn',
								'terminate',
							])
						expect(JSON.parse(container.textContent!)).toEqual({
							key: JSON.stringify(graph),
							routes: null,
						})
						expect(workerState.alive).toBe(0)
						workerState.mode = 'success'
						const next = {
							...graph,
							nodes: graph.nodes.map((n) => ({ ...n, y: 100 })),
						}
						root.setProps({ graph: next })
						yield* TestHost.settle
						expect(JSON.parse(container.textContent!)).toEqual({
							key: JSON.stringify(next),
							routes: [
								[
									{ x: 220, y: 32 },
									{ x: 600, y: 32 },
								],
							],
						})
						expect(workerState.alive).toBe(1)
						root.setProps({ graph })
						yield* TestHost.settle
						expect(JSON.parse(container.textContent!).key).toBe(
							JSON.stringify(graph)
						)
						expect(workerState.alive).toBe(1)
						expect(
							workerState.events.filter((event) => event === 'spawn')
						).toHaveLength(2)
					})
				)
				expect(workerState.alive).toBe(0)
			}).pipe(Effect.provide(TestHost.layer()))
	)

for (const mode of ['startup', 'route'] as const)
	it.effect(
		`hard-stops on unmount during ${mode} without waiting for timeout`,
		() =>
			Effect.gen(function* () {
				workerState.mode = mode
				workerState.alive = 0
				workerState.events = []
				const waiting = yield* Deferred.make<void>()
				workerState.onWaiting = () => {
					Deferred.doneUnsafe(waiting, Effect.void)
				}
				yield* Effect.scoped(
					Effect.gen(function* () {
						yield* BrowserHost.mountEffect(
							RoutingView,
							{ graph },
							document.createElement('div')
						)
						yield* TestHost.settle
						yield* Deferred.await(waiting)
						expect(workerState.alive).toBe(1)
					})
				)
				expect(workerState.alive).toBe(0)
				expect(workerState.events.slice(0, 2)).toEqual(['spawn', 'terminate'])
			}).pipe(Effect.provide(TestHost.layer()))
	)
