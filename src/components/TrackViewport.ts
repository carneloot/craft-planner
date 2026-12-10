import { Effect, Queue, Stream } from 'effect'
import { Mount } from 'effect/ui'

export type ViewportReport =
	| {
			readonly _tag: 'Resized'
			readonly left: number
			readonly top: number
			readonly width: number
			readonly height: number
	  }
	| {
			readonly _tag: 'Wheeled'
			readonly x: number
			readonly y: number
			readonly deltaY: number
			/** True for a trackpad pinch, which browsers send as ctrl+wheel. */
			readonly pinch: boolean
	  }

/**
 * Reports the element's box whenever it moves or resizes, and wheel turns
 * over it. The wheel's default scroll is cancelled, so the page stays put
 * while the graph zooms.
 */
export const TrackViewport = Mount.makeStream(
	'TrackViewport',
	{},
	(node: Element) =>
		Stream.callback<ViewportReport>(
			Effect.fnUntraced(function* (queue) {
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						const report = () => {
							const box = node.getBoundingClientRect()
							Queue.offerUnsafe(queue, {
								_tag: 'Resized',
								left: box.left,
								top: box.top,
								width: box.width,
								height: box.height,
							})
						}
						const wheel = (event: Event) => {
							if (!(event instanceof WheelEvent)) return
							event.preventDefault()
							const unit =
								event.deltaMode === 1
									? 16
									: event.deltaMode === 2
										? node.clientHeight
										: 1
							Queue.offerUnsafe(queue, {
								_tag: 'Wheeled',
								x: event.clientX,
								y: event.clientY,
								deltaY: event.deltaY * unit,
								pinch: event.ctrlKey,
							})
						}
						const observer = new ResizeObserver(report)
						observer.observe(node)
						window.addEventListener('resize', report)
						window.addEventListener('scroll', report, true)
						node.addEventListener('wheel', wheel, { passive: false })
						report()
						return () => {
							observer.disconnect()
							window.removeEventListener('resize', report)
							window.removeEventListener('scroll', report, true)
							node.removeEventListener('wheel', wheel)
						}
					}),
					(cleanup) => Effect.sync(cleanup)
				)
			})
		)
)
