import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { ItemPicker } from '../../src/components/ItemPicker.ts'
import { game, uiLayer } from '../fixtures.ts'

layer(uiLayer(), { buildPerTest: true })('ItemPicker', (it) => {
	it.effect(
		'ranks craftable matches, emits the quantity, and clears the search',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(ItemPicker, {
					gameId: game.id,
					scope: 'craftable',
					label: 'Craft item',
				})
				const search = HtmlLocator.role('combobox', { name: 'Craft item' })
				yield* p.type(HtmlLocator.role('spinbutton', { name: 'Quantity' }), '3')
				yield* p.type(search, 'bAr')
				expect(
					p.root.all(HtmlLocator.role('option')).map(Locator.textOf)
				).toEqual(['Bars', 'Barstool', 'A Bar'])
				yield* p.click(HtmlLocator.role('option', { name: 'Bars' }))
				expect(p.root.emitted).toContainEqual({
					_tag: 'Picked',
					item: 'Bars',
					qty: 3,
				})
				yield* p.expect(search).toHaveValue('')
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Quantity' }))
					.toHaveValue('3')
			})
	)

	it.effect('matches words in any order and requires every word', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(ItemPicker, {
				gameId: game.id,
				scope: 'craftable',
				label: 'Craft item',
			})
			const search = HtmlLocator.role('combobox', { name: 'Craft item' })
			yield* p.type(search, 'bar a')
			yield* p.expect(HtmlLocator.role('option', { name: 'A Bar' })).toExist()
			yield* p.type(search, 'bar helmet')
			yield* p.expect(HtmlLocator.role('option')).toBeAbsent()
			yield* p
				.expect(HtmlLocator.role('status'))
				.toHaveText('No matching items')
		})
	)

	it.effect(
		'includes raw resources only in all scope and handles no matches',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(ItemPicker, {
					gameId: game.id,
					scope: 'all',
					label: 'Uses item',
				})
				const search = HtmlLocator.role('combobox', { name: 'Uses item' })
				yield* p.expect(HtmlLocator.role('spinbutton')).toBeAbsent()
				yield* p.type(search, 'ore')
				yield* p.click(HtmlLocator.role('option', { name: 'Ore' }))
				expect(p.root.emitted).toContainEqual({
					_tag: 'Picked',
					item: 'Ore',
					qty: 1,
				})
				yield* p.type(search, 'missing')
				yield* p
					.expect(HtmlLocator.role('status'))
					.toHaveText('No matching items')
			})
	)

	it.effect(
		'excludes raw resources, finds misspelled items, and clamps quantities',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(ItemPicker, {
					gameId: game.id,
					scope: 'craftable',
					label: 'Craft item',
				})
				const search = HtmlLocator.role('combobox', { name: 'Craft item' })
				yield* p.type(search, 'ore')
				yield* p.expect(HtmlLocator.role('option')).toBeAbsent()
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Quantity' }),
					'-2'
				)
				yield* p.type(search, '  hElmt  ')
				expect(
					p.root.all(HtmlLocator.role('option')).map(Locator.textOf)
				).toEqual(['Helmet'])
				yield* p.keydown(search, 'Enter')
				expect(p.root.emitted).toContainEqual({
					_tag: 'Picked',
					item: 'Helmet',
					qty: 1,
				})
			})
	)
})
