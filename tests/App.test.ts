import { SavedPlans } from '#state/SavedPlans'
import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { App } from '../src/App.ts'
import { AppRoute } from '../src/routes.ts'
import { emptyPlan, game, helmetPlan, uiLayer } from './fixtures.ts'

layer(uiLayer(), { buildPerTest: true })('App', (it) => {
	it.effect(
		'shows attribution and navigates between planner and settings',
		() =>
			Effect.gen(function* () {
				const router = yield* Router.Router
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* p
					.expect(
						HtmlLocator.role('heading', { name: 'Craft Planner · Enshrouded' })
					)
					.toExist()
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Test wiki' }))
					.toHaveAttributes({ href: game.source.url, target: '_blank' })
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Settings' }))
					.toHaveAttributes({ href: '/settings' })
				yield* router.navigate('/settings')
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Settings' }))
					.toHaveAttributes({ 'aria-current': 'page' })
				yield* p
					.expect(HtmlLocator.role('heading', { name: 'Settings' }))
					.toExist()
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Planner' }))
					.toHaveAttributes({ href: '/' })
				yield* router.navigate('/')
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
			expect(router.location().url).toBe(
				AppRoute.Planner.href({
					search: {
						plan: { ...helmetPlan, targets: [{ item: 'Helmet', qty: 1 }] },
					},
				})
			)
			yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
			expect(router.location().url).toBe('/')
		})
	)
})

layer(
	uiLayer(undefined, AppRoute.Planner.href({ search: { plan: helmetPlan } })),
	{ buildPerTest: true }
)('App shared link', (it) => {
	it.effect('imports a linked plan before rendering its targets', () =>
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
			expect(registry.get(SavedPlans.family(game.id))).toEqual(helmetPlan)
			yield* p
				.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
				.toHaveValue('2')
		})
	)
})

layer(
	uiLayer({
		...helmetPlan,
		targets: [...helmetPlan.targets, { item: 'Barstool', qty: 1 }],
		recipeChoice: { Bars: 'bars-furnace' },
		gather: ['Bars'],
		inventory: { Bars: 3 },
	}),
	{ buildPerTest: true }
)('App empty plan', (it) => {
	it.effect(
		'clears the query and overrides only after removing the last target',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const router = yield* Router.Router
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Barstool' }))
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...helmetPlan,
					recipeChoice: { Bars: 'bars-furnace' },
					gather: ['Bars'],
					inventory: { Bars: 3 },
				})
				expect(router.location().url).toContain('?plan=')
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				expect(router.location().url).toBe('/')
				expect(registry.get(SavedPlans.family(game.id))).toEqual(emptyPlan)
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Copy link' }))
					.toBeAbsent()
			})
	)
})
