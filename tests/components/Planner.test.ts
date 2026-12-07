import { GameNotFound } from '#domain/Recipe'
import { SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { afterEach, expect, it, layer, vi } from '@effect/vitest'
import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { Planner } from '../../src/components/Planner.ts'
import { AppRoute } from '../../src/routes.ts'
import { emptyPlan, game, helmetPlan, uiLayer } from '../fixtures.ts'

afterEach(() => vi.restoreAllMocks())

it.effect('Planner shows loading and recipe failures', () =>
	Effect.gen(function* () {
		const s = yield* HtmlScene.make(Planner, { gameId: game.id })
		s.shared(SavedPlans, emptyPlan)
			.shared(Settings, { productionSpeed: 100 })
			.expect(Locator.text('Loading recipes…'))
			.toExist()
			.loadFailed('game', new GameNotFound({ id: game.id }))
			.expect(HtmlLocator.role('alert'))
			.toHaveText('Could not load the enshrouded recipes.')
	})
)

layer(uiLayer(), { buildPerTest: true })('Planner targets', (it) => {
	it.effect(
		'adds, merges, edits, and removes targets through the item picker',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				const search = HtmlLocator.role('combobox', {
					name: 'Search an item to craft',
				})
				for (let i = 0; i < 2; i++) {
					yield* p.type(search, 'helmet')
					yield* p.click(HtmlLocator.role('option', { name: 'Helmet' }))
				}
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
					{ item: 'Helmet', qty: 2 },
				])
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }),
					'3'
				)
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
					{ item: 'Helmet', qty: 3 },
				])
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([])
			})
	)
})

layer(uiLayer(helmetPlan), { buildPerTest: true })('Planner plan', (it) => {
	it.effect(
		'shows the rounded total on graph and steps and updates it with the plan',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				const total = Locator.text('Total crafting time ')
				yield* p
					.expect(total)
					.toHaveText(
						'Total crafting time 2m, if every timed step runs one after another'
					)
				registry.set(Settings.family(game.id), { productionSpeed: 175 })
				yield* p
					.expect(total)
					.toHaveText(
						'Total crafting time 1m 9s, if every timed step runs one after another'
					)
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p
					.expect(total)
					.toHaveText(
						'Total crafting time 1m 9s, if every timed step runs one after another'
					)
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
					'5'
				)
				yield* p
					.expect(total)
					.toHaveText(
						'Total crafting time 34s, if every timed step runs one after another'
					)
				yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
				yield* p
					.expect(total)
					.toHaveText(
						'Total crafting time 34s, if every timed step runs one after another'
					)
				yield* p.click(HtmlLocator.role('tab', { name: 'Uses' }))
				yield* p.expect(total).toBeAbsent()
			})
	)

	it.effect.each([true, false])(
		'reports clipboard success %s and resets its label after two seconds',
		(ok) =>
			Effect.gen(function* () {
				const clipboard = vi.spyOn(navigator.clipboard, 'writeText')
				if (ok) clipboard.mockResolvedValue(undefined)
				else clipboard.mockRejectedValue(new Error('Clipboard refused'))
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				yield* p.click(HtmlLocator.role('button', { name: 'Copy link' }))
				expect(clipboard).toHaveBeenCalledWith(
					new URL(
						AppRoute.Planner.href({
							params: { gameId: game.id },
							search: {
								plan: { ...helmetPlan, settings: { productionSpeed: 100 } },
							},
						}),
						location.origin
					).href
				)
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: ok ? 'Link copied' : 'Copy the address bar instead',
						})
					)
					.toExist()
				yield* TestClock.adjust('2 seconds')
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Copy link' }))
					.toExist()
			})
	)

	it.effect(
		'recomputes steps for owned counts, recipe choices, and gather overrides',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p
					.expect(Locator.tag('ol'))
					.toHaveText(/Craft 2× Bars → 10, 2 spare/)
				yield* p.expect(Locator.text('2m')).toExist()
				registry.set(Settings.family(game.id), { productionSpeed: 200 })
				yield* p.expect(Locator.text('1m')).toExist()
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
					'5'
				)
				yield* p
					.expect(Locator.tag('ol'))
					.toHaveText(/Craft 1× Bars → 5, 2 spare/)
				yield* p.click(
					HtmlLocator.role('combobox', { name: 'Recipe for Bars' })
				)
				yield* p.click(
					HtmlLocator.role('option', { name: 'Furnace (makes 10)' })
				)
				expect(registry.get(SavedPlans.family(game.id)).recipeChoice).toEqual({
					Bars: 'bars-furnace',
				})
				yield* p.expect(Locator.tag('ol')).toHaveText(/2 Coal/)
				const barsStep = Locator.make('Bars crafting step', (root) =>
					Locator.tag('li')
						.all(root)
						.filter((node) => Locator.textOf(node).includes('Craft 1× Bars'))
				)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Gather instead' }).pipe(
						Locator.inside(barsStep)
					)
				)
				expect(registry.get(SavedPlans.family(game.id)).gather).toEqual([
					'Bars',
				])
				yield* p.expect(Locator.tag('ol')).toHaveText(/Helmet/)
				yield* p.click(HtmlLocator.role('button', { name: 'Craft' }))
				expect(registry.get(SavedPlans.family(game.id)).gather).toEqual([])
			})
	)

	it.effect('browses uses and adds a target from a direct recipe', () =>
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
			yield* p.click(HtmlLocator.role('tab', { name: 'Uses' }))
			const search = HtmlLocator.role('combobox', {
				name: 'Search any item to see what it makes',
			})
			yield* p.type(search, 'bars')
			yield* p.click(HtmlLocator.role('option', { name: 'Bars' }))
			yield* p.expect(HtmlLocator.role('heading', { name: 'Bars' })).toExist()
			yield* p.click(HtmlLocator.role('button', { name: 'Plan 1' }))
			expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
				{ item: 'Helmet', qty: 3 },
			])
		})
	)
})
