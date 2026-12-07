import { SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { App } from '../src/App.ts'
import { AppRoute } from '../src/routes.ts'
import { emptyPlan, game, helmetPlan, uiLayer } from './fixtures.ts'

layer(uiLayer(), { buildPerTest: true })('App home', (it) => {
	it.effect(
		'opens a game from the selector and rejects unknown game routes',
		() =>
			Effect.gen(function* () {
				const router = yield* Router.Router
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* p
					.expect(
						HtmlLocator.role('heading', { name: 'What are you crafting?' })
					)
					.toExist()
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Open Enshrouded planner' }))
					.toHaveAttributes({ href: '/enshrouded' })
				yield* p
					.expect(
						HtmlLocator.role('combobox', { name: 'Search an item to craft' })
					)
					.toBeAbsent()
				yield* router.navigate('/enshrouded')
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Games' }))
					.toHaveAttributes({ href: '/' })
				yield* router.navigate('/')
				yield* p
					.expect(
						HtmlLocator.role('heading', { name: 'What are you crafting?' })
					)
					.toExist()
				yield* router.navigate('/unknown-game/settings')
				yield* p
					.expect(HtmlLocator.role('heading', { name: 'Game not found' }))
					.toExist()
				yield* p
					.expect(
						HtmlLocator.role('combobox', { name: 'Workshop Production Speed' })
					)
					.toBeAbsent()
			})
	)
})

layer(uiLayer(undefined, '/enshrouded'), { buildPerTest: true })(
	'App',
	(it) => {
		it.effect(
			'shows attribution and opens settings without leaving the planner',
			() =>
				Effect.gen(function* () {
					const router = yield* Router.Router
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* p
						.expect(
							HtmlLocator.role('heading', {
								name: 'Craft Planner · Enshrouded',
							})
						)
						.toExist()
					yield* p
						.expect(HtmlLocator.role('link', { name: 'Test wiki' }))
						.toHaveAttributes({ href: game.source.url, target: '_blank' })
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Settings' }))
						.toHaveAttributes({ 'aria-haspopup': 'dialog' })
					yield* p.click(HtmlLocator.role('button', { name: 'Settings' }))
					yield* p
						.expect(HtmlLocator.role('dialog', { name: 'Settings' }))
						.toExist()
					expect(router.location().url).toBe('/enshrouded')
					yield* p
						.expect(HtmlLocator.role('link', { name: 'Planner' }))
						.toHaveAttributes({ href: '/enshrouded' })
					yield* p.click(HtmlLocator.role('button', { name: 'Close settings' }))
					yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
					yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				})
		)

		it.effect('keeps the share URL in sync after target edits', () =>
			Effect.gen(function* () {
				const router = yield* Router.Router
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				const search = HtmlLocator.role('combobox', {
					name: 'Search an item to craft',
				})
				yield* p.type(search, 'helmet')
				yield* p.click(HtmlLocator.role('option', { name: 'Helmet' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
				expect(router.location().url).toBe(
					AppRoute.Planner.href({
						params: { gameId: game.id },
						search: {
							plan: {
								...helmetPlan,
								targets: [{ item: 'Helmet', qty: 1 }],
								settings: { productionSpeed: 100 },
							},
						},
					})
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
				expect(router.location().url).toBe('/enshrouded')
			})
		)
	}
)

layer(
	uiLayer(
		helmetPlan,
		AppRoute.Planner.href({
			params: { gameId: game.id },
			search: { plan: { ...helmetPlan, settings: { productionSpeed: 200 } } },
		})
	),
	{ buildPerTest: true }
)('App shared link', (it) => {
	it.effect(
		'imports linked world settings even when targets already match, without changing other games',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const router = yield* Router.Router
				registry.set(Settings.family('another-game'), { productionSpeed: 50 })
				registry.set(SavedPlans.family('another-game'), emptyPlan)
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				expect(registry.get(SavedPlans.family(game.id))).toEqual(helmetPlan)
				expect(registry.get(Settings.family(game.id))).toEqual({
					productionSpeed: 200,
				})
				expect(registry.get(Settings.family('another-game'))).toEqual({
					productionSpeed: 50,
				})
				expect(registry.get(SavedPlans.family('another-game'))).toEqual(
					emptyPlan
				)
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
					.toHaveValue('2')
				const linkedUrl = router.location().url
				yield* p.click(HtmlLocator.role('button', { name: 'Settings' }))
				expect(router.location().url).toBe(linkedUrl)
				yield* p.click(
					HtmlLocator.role('combobox', { name: 'Workshop Production Speed' })
				)
				yield* p.click(HtmlLocator.role('option', { name: '150%' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Close settings' }))
				yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
				yield* router.navigate('/')
				yield* p
					.expect(
						HtmlLocator.role('heading', { name: 'What are you crafting?' })
					)
					.toExist()
				yield* router.navigate('/enshrouded')
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
					.toHaveValue('2')
				expect(router.location().url).toBe(
					AppRoute.Planner.href({
						params: { gameId: game.id },
						search: {
							plan: { ...helmetPlan, settings: { productionSpeed: 150 } },
						},
					})
				)
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Settings' }))
					.toHaveAttributes({ 'aria-expanded': 'false' })
			})
	)
})

layer(
	uiLayer(undefined, AppRoute.Home.href({ search: { plan: helmetPlan } })),
	{ buildPerTest: true }
)('App legacy share link', (it) => {
	it.effect(
		'moves old root links to the game route without overwriting world settings',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				registry.set(Settings.family(game.id), { productionSpeed: 150 })
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
					.toHaveValue('2')
				expect(registry.get(Settings.family(game.id))).toEqual({
					productionSpeed: 150,
				})
				const router = yield* Router.Router
				expect(router.location().url).toContain('/enshrouded?plan=')
			})
	)
})

layer(
	uiLayer(
		{
			...helmetPlan,
			targets: [...helmetPlan.targets, { item: 'Barstool', qty: 1 }],
			recipeChoice: { Bars: 'bars-furnace' },
			ingredientChoice: { Parts: 'Bones' },
			gather: ['Bars'],
			inventory: { Bars: 3 },
		},
		'/enshrouded'
	),
	{ buildPerTest: true }
)('App empty plan', (it) => {
	it.effect(
		'clears the query and overrides but preserves stock after removing the last target',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const router = yield* Router.Router
				registry.set(Settings.family(game.id), { productionSpeed: 200 })
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Barstool' }))
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...helmetPlan,
					recipeChoice: { Bars: 'bars-furnace' },
					ingredientChoice: { Parts: 'Bones' },
					gather: ['Bars'],
					inventory: { Bars: 3 },
				})
				expect(router.location().url).toContain('?plan=')
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				expect(router.location().url).toBe('/enshrouded')
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...emptyPlan,
					ingredientChoice: {},
					inventory: { Bars: 3 },
				})
				expect(registry.get(Settings.family(game.id))).toEqual({
					productionSpeed: 200,
				})
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Copy link' }))
					.toBeAbsent()
			})
	)
})
