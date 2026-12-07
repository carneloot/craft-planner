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
		'keeps fully owned materials and crafts editable in the left list',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				const sidebar = Locator.tag('aside')
				const ore = HtmlLocator.role('spinbutton', { name: 'Ore owned' }).pipe(
					Locator.inside(sidebar)
				)
				const oreRow = Locator.make('Ore inventory row', (root) =>
					Locator.tag('li')
						.pipe(Locator.inside(sidebar))
						.all(root)
						.filter(
							(node) =>
								HtmlLocator.role('spinbutton', { name: 'Ore owned' }).all(node)
									.length > 0
						)
				)
				for (const [owned, missing] of [
					['2', '4'],
					['6', '0'],
					['9', '0'],
					['1', '5'],
				] as const) {
					yield* p.type(ore, owned)
					yield* p.expect(ore).toHaveValue(owned)
					yield* p
						.expect(
							HtmlLocator.role('button', { name: 'Mark Ore as done' }).pipe(
								Locator.inside(sidebar)
							)
						)
						.toHaveAttribute(
							'aria-pressed',
							Number(owned) >= 6 ? 'true' : 'false'
						)
					yield* p
						.expect(
							Locator.attr('title', `${missing} left to gather`).pipe(
								Locator.inside(oreRow)
							)
						)
						.toHaveText(missing)
				}
				yield* p.keydown(
					HtmlLocator.role('button', { name: /^Bars, 8 needed/ }),
					'Enter'
				)
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
					'8'
				)
				const bars = HtmlLocator.role('spinbutton', {
					name: 'Bars owned',
				}).pipe(Locator.inside(sidebar))
				yield* p.expect(bars).toHaveValue('8')
				yield* p.expect(ore).toHaveValue('1')
				yield* p
					.expect(
						Locator.attr('title', '0 left to gather').pipe(
							Locator.inside(oreRow)
						)
					)
					.toHaveText('0')
				yield* p.type(bars, '')
				yield* p.expect(bars).toHaveValue('')
				yield* p.type(bars, '3')
				yield* p.expect(bars).toHaveValue('3')
				yield* p
					.expect(
						Locator.attr('title', '2 left to gather').pipe(
							Locator.inside(oreRow)
						)
					)
					.toHaveText('2')
			})
	)

	it.effect(
		'links completion to inventory and keeps completed crafts visible across views',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				const bars = HtmlLocator.role('button', { name: /^Bars, 8 needed/ })
				const toggle = HtmlLocator.role('button', {
					name: 'Mark Bars as done',
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Mark Ore as done' }))
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
					Ore: 6,
				})
				yield* p.keydown(bars, 'Enter')
				yield* p.click(toggle.pipe(Locator.inside(HtmlLocator.role('dialog'))))
				yield* p
					.expect(toggle.pipe(Locator.inside(HtmlLocator.role('dialog'))))
					.toHaveAttribute('aria-pressed', 'true')
				yield* p
					.expect(bars)
					.toHaveAccessibleName('Bars, 8 needed. Done. Covered by inventory')
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...helmetPlan,
					inventory: { Ore: 6, Bars: 8 },
				})
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p
					.expect(Locator.tag('ol'))
					.toHaveText(/Bars: covered by inventory/)
				const toggleBars = toggle.pipe(Locator.inside(Locator.tag('ol')))
				const owned = HtmlLocator.role('spinbutton', {
					name: 'Bars owned',
				}).pipe(Locator.inside(Locator.tag('ol')))
				for (const [qty, checked] of [
					['9', 'true'],
					['8', 'true'],
					['7', 'false'],
				] as const) {
					yield* p.type(owned, qty)
					yield* p.expect(owned).toHaveValue(qty)
					yield* p.expect(toggleBars).toHaveAttribute('aria-pressed', checked)
				}
				yield* p.click(toggleBars)
				yield* p.expect(owned).toHaveValue('8')
				yield* p.expect(toggleBars).toHaveAttribute('aria-pressed', 'true')
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }),
					'3'
				)
				yield* p.expect(toggleBars).toHaveAttribute('aria-pressed', 'false')
				yield* p.click(toggleBars)
				yield* p.expect(owned).toHaveValue('12')
				yield* p.click(toggleBars)
				yield* p.expect(toggleBars).toHaveAttribute('aria-pressed', 'false')
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
					Ore: 6,
					Bars: 0,
				})
				yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Bars, 12 needed/ }))
					.toHaveAccessibleName('Bars, 12 needed. Craft 3× · Smelter')
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
				expect(registry.get(SavedPlans.family(game.id))).toEqual(emptyPlan)
			})
	)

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
