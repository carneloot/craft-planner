import { emptyRoom, roomState } from '#state/Rooms'
import { localPlans, PlanTabs, SavedPlans } from '#state/SavedPlans'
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
import { asGameId, asRoomId, itemId, planTabId, recipeId } from './ids.ts'

layer(
	uiLayer(
		{
			...helmetPlan,
			recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') },
			ingredientChoice: { [itemId('Parts')]: itemId('Bones') },
			gather: [itemId('Bars')],
			inventory: { [itemId('Wood')]: 7 },
		},
		'/enshrouded'
	),
	{ buildPerTest: true }
)('App plan tabs', (it) => {
	it.effect.each(['solo', 'room'] as const)(
		'marks only inventory-affected background plans until viewed (%s)',
		(source) =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				registry.set(PlanTabs.family(game.id), {
					activeId: planTabId('third'),
					tabs: [
						{
							id: planTabId('default'),
							name: 'Plan 1',
							plan: registry.get(PlanTabs.family(game.id)).tabs[0]!.plan,
						},
						{
							id: planTabId('second'),
							name: 'Plan 2',
							plan: {
								...emptyPlan,
								targets: [{ item: itemId('Barstool'), qty: 6 }],
							},
						},
						{ id: planTabId('third'), name: 'Plan 3', plan: emptyPlan },
					],
				})
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				const changed = (name: string) =>
					Locator.and(
						HtmlLocator.role('tab', { name }),
						Locator.attr(
							'aria-description',
							'Plan changed after inventory update'
						)
					)
				const updates = Locator.attr(
					'aria-description',
					'Plan changed after inventory update'
				)
				if (source === 'room')
					registry.set(roomState(game.id), {
						...emptyRoom,
						id: asRoomId('shared-stock'),
						status: 'connected',
						inventory: { [itemId('Wood')]: 7 },
					})
				const stock = (inventory: Readonly<Record<string, number>>) => {
					if (source === 'room')
						registry.set(roomState(game.id), {
							...registry.get(roomState(game.id)),
							inventory,
						})
					else
						registry.set(localPlans(game.id), {
							...registry.get(localPlans(game.id)),
							inventory,
						})
				}
				yield* p.expect(updates).toBeAbsent()
				stock({ Wood: 3, Bars: 2, Coal: 5 })
				yield* p.expect(changed('Plan 1')).toExist()
				yield* p.expect(changed('Plan 2')).toExist()
				yield* p.expect(changed('Plan 3')).toBeAbsent()
				yield* p.click(HtmlLocator.role('tab', { name: 'Plan 1' }))
				yield* p.expect(changed('Plan 1')).toBeAbsent()
				yield* p.expect(changed('Plan 2')).toExist()
				stock({ Wood: 4, Bars: 3, Coal: 5 })
				yield* p.expect(changed('Plan 1')).toBeAbsent()
				yield* p.expect(changed('Plan 2')).toExist()
				yield* p.click(HtmlLocator.role('tab', { name: 'Plan 2' }))
				yield* p.click(HtmlLocator.role('tab', { name: 'Plan 3' }))
				stock({ Wood: 4, Bars: 3, Coal: 5 })
				yield* p.expect(updates).toBeAbsent()
				stock({ Wood: 4, Bars: 3, Coal: 99 })
				yield* p.expect(updates).toBeAbsent()
				stock({ Wood: 2, Coal: 99 })
				yield* p.expect(changed('Plan 1')).toExist()
				yield* p.expect(changed('Plan 2')).toExist()
			})
	)
	it.effect(
		'keeps plans independent, shares stock, and confirms deletion',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const router = yield* Router.Router
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				const original = registry.get(SavedPlans.family(game.id))
				const originalUrl = router.location().url
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Plan 1' }))
					.toHaveAttributes({ 'aria-selected': 'true' })
				yield* p.click(HtmlLocator.role('button', { name: 'New plan' }))
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				expect(router.location().url).toBe('/enshrouded')
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...emptyPlan,
					recipeChoice: { Bars: 'bars-furnace' },
					ingredientChoice: { Parts: 'Bones' },
					gather: ['Bars'],
					inventory: { Wood: 7 },
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Rename Plan 2' }))
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Plan name' }))
					.toBeFocused()
				yield* p.type(
					HtmlLocator.role('textbox', { name: 'Plan name' }),
					'Furniture'
				)
				yield* p.submit(HtmlLocator.role('textbox', { name: 'Plan name' }))
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Rename Furniture' }))
					.toBeFocused()
				yield* p.type(
					HtmlLocator.role('combobox', { name: 'Search an item to craft' }),
					'barstool'
				)
				yield* p.click(HtmlLocator.role('option', { name: 'Barstool' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
				const furniture = {
					...registry.get(SavedPlans.family(game.id)),
					inventory: { Wood: 3 },
				}
				registry.set(SavedPlans.family(game.id), furniture)
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Barstool quantity' }))
					.toHaveValue('1')
				const furnitureUrl = router.location().url
				expect(furnitureUrl).not.toBe(originalUrl)
				yield* p.click(HtmlLocator.role('tab', { name: 'Plan 1' }))
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
					.toHaveValue('2')
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...original,
					inventory: { Wood: 3 },
				})
				yield* p.click(HtmlLocator.role('tab', { name: 'Furniture' }))
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Barstool quantity' }))
					.toHaveValue('1')
				expect(router.location().url).toBe(furnitureUrl)
				yield* p.click(HtmlLocator.role('button', { name: 'Close Furniture' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Cancel' }))
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Furniture' }))
					.toExist()
				yield* p.click(HtmlLocator.role('button', { name: 'Close Furniture' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Close plan' }))
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Furniture' }))
					.toBeAbsent()
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
					.toHaveValue('2')
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...original,
					inventory: { Wood: 3 },
				})
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Close Plan 1' }))
					.toHaveAttributes({ disabled: '' })
				yield* p.click(HtmlLocator.role('button', { name: 'New plan' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Close Plan 1' }))
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Plan 2' }))
					.toHaveAttributes({ 'aria-selected': 'true' })
				yield* p.click(HtmlLocator.role('button', { name: 'Close plan' }))
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Plan 1' }))
					.toBeAbsent()
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Plan 2' }))
					.toHaveAttributes({ 'aria-selected': 'true' })
				yield* p.fire(HtmlLocator.role('tab', { name: 'Plan 2' }), 'keyup', {
					key: 'F2',
					composing: false,
				})
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Plan name' }))
					.toHaveValue('Plan 2')
				yield* p.keydown(
					HtmlLocator.role('textbox', { name: 'Plan name' }),
					'Escape'
				)
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Plan name' }))
					.toBeAbsent()
			})
	)
	it.effect(
		'reorders plan tabs in both directions without switching or changing plans',
		() =>
			Effect.gen(function* () {
				const router = yield* Router.Router
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				const strip = HtmlLocator.role('tablist', { name: 'Crafting plans' })
				yield* p.click(HtmlLocator.role('button', { name: 'New plan' }))
				yield* p.click(HtmlLocator.role('button', { name: 'New plan' }))
				yield* p.click(HtmlLocator.role('tab', { name: 'Plan 1' }))
				const url = router.location().url
				const move = (name: string, key: 'ArrowLeft' | 'ArrowRight') =>
					p.fire(HtmlLocator.role('tab', { name }), 'keyup', {
						key,
						ctrl: true,
						shift: true,
						composing: false,
					})
				yield* move('Plan 3', 'ArrowLeft')
				yield* move('Plan 3', 'ArrowLeft')
				yield* p.expect(strip).toHaveText('Plan 3Plan 1Plan 2')
				yield* move('Plan 3', 'ArrowLeft')
				yield* p.expect(strip).toHaveText('Plan 3Plan 1Plan 2')
				yield* move('Plan 2', 'ArrowRight')
				yield* p.expect(strip).toHaveText('Plan 3Plan 1Plan 2')
				yield* move('Plan 3', 'ArrowRight')
				yield* p.expect(strip).toHaveText('Plan 1Plan 3Plan 2')
				yield* move('Plan 3', 'ArrowRight')
				yield* p.expect(strip).toHaveText('Plan 1Plan 2Plan 3')
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Plan 1' }))
					.toHaveAttributes({ 'aria-selected': 'true' })
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
					.toHaveValue('2')
				expect(router.location().url).toBe(url)
				yield* p.click(HtmlLocator.role('tab', { name: 'Plan 3' }))
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
			})
	)
})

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
						HtmlLocator.role('link', {
							name: "Open Don't Starve Together planner",
						})
					)
					.toHaveAttributes({ href: '/dont-starve-together' })
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Open Grounded planner' }))
					.toHaveAttributes({ href: '/grounded' })
				yield* p
					.expect(HtmlLocator.role('link', { name: 'Open Grounded 2 planner' }))
					.toHaveAttributes({ href: '/grounded-2' })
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
	'App leaving a game',
	(it) => {
		it.effect(
			'asks before leaving a room, keeps in-game moves, and stops asking when turned off',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const router = yield* Router.Router
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					const games = HtmlLocator.role('link', { name: /^Games/ })
					const dialog = HtmlLocator.role('dialog', {
						name: 'Leave Enshrouded?',
					})
					// Solo with no live sync, Games just leaves.
					yield* p.expect(games).toHaveAccessibleName('Games')
					registry.set(roomState(game.id), {
						...emptyRoom,
						id: asRoomId('a'.repeat(32)),
						status: 'connected',
					})
					yield* p
						.expect(games)
						.toHaveAttribute(
							'title',
							'Games · Leaving Enshrouded will leave the room'
						)
					// Moving between the game's own pages never asks.
					yield* router.navigate('/enshrouded/inventory')
					yield* p.expect(dialog).toBeAbsent()
					expect(router.location().url).toBe('/enshrouded/inventory')
					yield* router.navigate('/')
					yield* p.expect(dialog).toExist()
					expect(router.location().url).toBe('/enshrouded/inventory')
					yield* p.click(HtmlLocator.role('button', { name: 'Stay' }))
					yield* p.expect(dialog).toBeAbsent()
					expect(router.location().url).toBe('/enshrouded/inventory')
					yield* router.navigate('/')
					yield* p.change(
						HtmlLocator.role('checkbox', { name: 'Don’t ask again' }),
						{ checked: true }
					)
					yield* p.click(HtmlLocator.role('button', { name: 'Leave' }))
					yield* p
						.expect(
							HtmlLocator.role('heading', { name: 'What are you crafting?' })
						)
						.toExist()
					// The room is still set, but the setting now lets Games leave at once.
					yield* router.navigate('/enshrouded')
					yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
					yield* router.navigate('/')
					yield* p.expect(dialog).toBeAbsent()
					expect(router.location().url).toBe('/')
				})
		)
	}
)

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
								targets: [{ item: itemId('Helmet'), qty: 1 }],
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
				registry.set(Settings.family(asGameId('another-game')), {
					productionSpeed: 50,
				})
				registry.set(SavedPlans.family(asGameId('another-game')), emptyPlan)
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				expect(registry.get(SavedPlans.family(game.id))).toEqual(helmetPlan)
				expect(registry.get(Settings.family(game.id))).toEqual({
					productionSpeed: 200,
				})
				expect(registry.get(Settings.family(asGameId('another-game')))).toEqual(
					{
						productionSpeed: 50,
					}
				)
				expect(
					registry.get(SavedPlans.family(asGameId('another-game')))
				).toEqual(emptyPlan)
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
			targets: [...helmetPlan.targets, { item: itemId('Barstool'), qty: 1 }],
			recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') },
			ingredientChoice: { [itemId('Parts')]: itemId('Bones') },
			gather: [itemId('Bars')],
			inventory: { [itemId('Bars')]: 3 },
		},
		'/enshrouded'
	),
	{ buildPerTest: true }
)('App empty plan', (it) => {
	it.effect(
		'clears the query but preserves stock and choices after removing the last target',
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
					recipeChoice: { Bars: 'bars-furnace' },
					ingredientChoice: { Parts: 'Bones' },
					gather: ['Bars'],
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
