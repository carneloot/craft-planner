import { ThemeChoice } from '#state/Settings'
import { afterEach, expect, layer, vi } from '@effect/vitest'
import { Effect, Schema } from 'effect'
import { Mount } from 'effect/ui'
import { BrowserHost, Html } from 'effect/ui/html'
import { TestHost } from 'effect/ui/testing'

import { ApplyTheme } from '../../src/components/ApplyTheme.ts'
import { TrackViewport } from '../../src/components/TrackViewport.ts'

afterEach(() => vi.restoreAllMocks())

const ThemeView = Html.component({
	name: 'ThemeTest',
	props: Schema.Struct({ theme: ThemeChoice }),
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => h.div.onMount(ApplyTheme({ theme: h.props.theme })),
})

const ViewportView = Html.component({
	name: 'ViewportTest',
	model: Schema.String,
	message: Schema.String,
}).make({
	init: () => '',
	update: ($, report) => $.set(report),
	view: (h, report) =>
		h.div
			.attr('data-testid', 'viewport')
			.onMount(
				TrackViewport().pipe(Mount.map((value) => JSON.stringify(value)))
			)
			.children(h.p.children(report)),
})

layer(TestHost.layer(), { buildPerTest: true })('DOM mounts', (it) => {
	it.effect(
		'ApplyTheme switches classes when its args change and removes explicit theme for system',
		() =>
			Effect.gen(function* () {
				const container = document.createElement('div')
				const root = yield* BrowserHost.mountEffect(
					ThemeView,
					{ theme: 'light' },
					container
				)
				yield* TestHost.settle
				expect(document.documentElement.classList.contains('light')).toBe(true)
				expect(document.documentElement.classList.contains('dark')).toBe(false)
				root.setProps({ theme: 'dark' })
				yield* TestHost.settle
				expect(document.documentElement.classList.contains('dark')).toBe(true)
				expect(document.documentElement.classList.contains('light')).toBe(false)
				root.setProps({ theme: 'system' })
				yield* TestHost.settle
				expect(document.documentElement.classList.contains('dark')).toBe(false)
				expect(document.documentElement.classList.contains('light')).toBe(false)
			})
	)

	it.effect(
		'TrackViewport reports geometry and wheel units, and releases its listeners',
		() =>
			Effect.gen(function* () {
				const viewport = yield* Effect.scoped(
					Effect.gen(function* () {
						vi.spyOn(
							HTMLElement.prototype,
							'getBoundingClientRect'
						).mockReturnValue(new DOMRect(13, 27, 600, 320))
						const container = document.createElement('div')
						yield* BrowserHost.mountEffect(ViewportView, {}, container)
						yield* TestHost.settle
						expect(JSON.parse(container.textContent ?? '')).toEqual({
							_tag: 'Resized',
							left: 13,
							top: 27,
							width: 600,
							height: 320,
						})
						const viewport = container.querySelector<HTMLElement>(
							'[data-testid=viewport]'
						)
						if (!viewport) throw new Error('Missing viewport')
						vi.spyOn(viewport, 'clientHeight', 'get').mockReturnValue(320)
						for (const [deltaMode, deltaY, pinch, expected] of [
							[0, 25, false, 25],
							[1, -3, true, -48],
							[2, 2, false, 640],
						] as const) {
							// happy-dom's WheelEvent extends UIEvent, omitting MouseEvent fields.
							const wheel = Object.assign(
								new WheelEvent('wheel', {
									deltaMode,
									deltaY,
									cancelable: true,
								}),
								{
									clientX: 75,
									clientY: 40,
									ctrlKey: pinch,
								}
							)
							viewport.dispatchEvent(wheel)
							yield* TestHost.settle
							expect(wheel.defaultPrevented).toBe(true)
							expect(JSON.parse(container.textContent ?? '')).toEqual({
								_tag: 'Wheeled',
								x: 75,
								y: 40,
								deltaY: expected,
								pinch,
							})
						}
						return viewport
					})
				)
				const wheel = new WheelEvent('wheel', { deltaY: 1, cancelable: true })
				viewport.dispatchEvent(wheel)
				expect(wheel.defaultPrevented).toBe(false)
			})
	)
})
