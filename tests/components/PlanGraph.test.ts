import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { PlanGraph } from '../../src/components/PlanGraph.ts'
import { TrackViewport } from '../../src/components/TrackViewport.ts'
import { game, helmetPlan, uiLayer } from '../fixtures.ts'

const graph = HtmlLocator.role('img')
const bars = HtmlLocator.role('button', { name: /^Bars, 8 needed/ })

layer(uiLayer(helmetPlan), { buildPerTest: true })('PlanGraph', (it) => {
	it.effect(
		'renders the supply chain and emits edits from a keyboard-opened panel',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: ['Helmet'],
				})
				yield* p
					.expect(graph)
					.toHaveAccessibleName(
						'Crafting graph with 3 items. Drag to pan, scroll to zoom.'
					)
				yield* p.keydown(bars, 'Enter')
				yield* p.expect(HtmlLocator.role('dialog', { name: 'Bars' })).toExist()
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
					'7'
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Gather instead' }))
				yield* p.click(
					HtmlLocator.role('combobox', { name: 'Recipe for Bars' })
				)
				yield* p.click(
					HtmlLocator.role('option', { name: 'Furnace (makes 10)' })
				)
				yield* p.click(
					HtmlLocator.role('button', { name: 'See what it makes' })
				)
				expect(p.root.emitted).toEqual([
					{ _tag: 'RequestedOwned', item: 'Bars', value: '7' },
					{ _tag: 'RequestedGatherInstead', item: 'Bars' },
					{ _tag: 'RequestedRecipe', item: 'Bars', recipeId: 'bars-furnace' },
					{ _tag: 'RequestedUses', item: 'Bars' },
				])
				yield* p.keydown(HtmlLocator.role('dialog', { name: 'Bars' }), 'Escape')
				yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
			})
	)

	it.effect('zooms, pans without opening a node, and restores fit', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(PlanGraph, {
				gameId: game.id,
				targets: ['Helmet'],
			})
			yield* p.mounted(TrackViewport, {
				_tag: 'Resized',
				left: 20,
				top: 30,
				width: 1000,
				height: 600,
			})
			const camera = Locator.attr('transform', /^translate\(.+ scale\(/)
			const fitted = p.root.get(camera).attrs?.transform
			yield* p.click(HtmlLocator.role('button', { name: 'Zoom in' }))
			expect(p.root.get(camera).attrs?.transform).toContain('scale(1.25)')
			yield* p.click(HtmlLocator.role('button', { name: 'Zoom out' }))
			expect(p.root.get(camera).attrs?.transform).toBe(fitted)
			yield* p.fire(bars, 'pointerdown', {
				pointerId: 1,
				x: 100,
				y: 100,
				button: 0,
				pointerType: 'mouse',
			})
			yield* p.fire(graph, 'pointermove', { pointerId: 1, x: 145, y: 120 })
			yield* p.fire(graph, 'pointerup', { pointerId: 1 })
			expect(p.root.get(camera).attrs?.transform).not.toBe(fitted)
			yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
			yield* p.click(HtmlLocator.role('button', { name: 'Fit to view' }))
			expect(p.root.get(camera).attrs?.transform).toBe(fitted)
		})
	)
})
