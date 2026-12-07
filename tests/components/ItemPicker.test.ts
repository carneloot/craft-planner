import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { ItemPicker } from '../../src/components/ItemPicker.ts'
import { emptyPlan, game, uiLayer } from '../fixtures.ts'

const nativeGame = {
	...game,
	items: {
		'123': { name: 'Helmet' },
		'456': { name: 'Helmet' },
		'789': { name: 'Boots' },
	},
	recipes: ['123', '456', '789'].map((item) => ({
		id: `recipe-${item}`,
		output: { item, qty: 1 },
		inputs: [],
		stations: [],
	})),
}

layer(uiLayer(emptyPlan, '/', nativeGame), { buildPerTest: true })(
	'ItemPicker native IDs',
	(it) => {
		it.effect(
			'keeps same-name items distinct and retains chip labels across searches',
			() =>
				Effect.gen(function* () {
					const p = yield* HtmlPlay.make(ItemPicker, {
						gameId: game.id,
						scope: 'craftable',
						label: 'Craft item',
					})
					const search = HtmlLocator.role('combobox', { name: 'Craft item' })
					yield* p.type(search, 'helmet')
					expect(
						p.root.all(HtmlLocator.role('option')).map(Locator.textOf)
					).toEqual(['Helmet', 'Helmet'])
					yield* p.keydown(search, 'Enter')
					yield* p.type(search, 'boots')
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Remove Helmet' }))
						.toExist()
					yield* p.keydown(search, 'Enter')
					yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
					expect(p.root.emitted).toEqual([
						{ _tag: 'Added', items: ['123', '789'], qty: 1 },
					])
				})
		)
	}
)

layer(uiLayer(), { buildPerTest: true })('ItemPicker', (it) => {
	it.effect(
		'retains the search and pending picks after closing and reopening',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(ItemPicker, {
					gameId: game.id,
					scope: 'craftable',
					label: 'Craft item',
				})
				const search = HtmlLocator.role('combobox', { name: 'Craft item' })
				yield* p.type(HtmlLocator.role('spinbutton', { name: 'Quantity' }), '3')
				yield* p.type(search, 'bar')
				yield* p.click(HtmlLocator.role('option', { name: 'Bars' }))
				yield* p.type(search, 'helmet')
				yield* p.click(HtmlLocator.role('button', { name: 'Open' }))
				yield* p.expect(HtmlLocator.role('listbox')).toBeAbsent()
				yield* p.expect(search).toHaveValue('helmet')
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Remove Bars' }))
					.toExist()
				yield* p.click(search)
				yield* p
					.expect(HtmlLocator.role('option', { name: 'Helmet' }))
					.toExist()
				yield* p.expect(Locator.text('1 selected')).toExist()
				expect(p.root.emitted).toEqual([])
				yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
				expect(p.root.emitted).toEqual([
					{ _tag: 'Added', items: ['Bars'], qty: 3 },
				])
				yield* p.expect(search).toHaveValue('')
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Remove Bars' }))
					.toBeAbsent()
			})
	)

	it.effect(
		'stages multiple matches across searches and adds them at the chosen quantity',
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
				yield* p.click(HtmlLocator.role('option', { name: 'Barstool' }))
				yield* p.click(HtmlLocator.role('option', { name: 'Bars' }))
				yield* p.type(search, 'helmet')
				yield* p.keydown(search, 'Enter')
				expect(p.root.emitted).toEqual([])
				yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
				expect(p.root.emitted).toContainEqual({
					_tag: 'Added',
					items: ['Barstool', 'Helmet'],
					qty: 3,
				})
				yield* p.expect(search).toHaveValue('')
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Quantity' }))
					.toHaveValue('3')
			})
	)

	it.effect('discards pending picks on Cancel and Escape', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(ItemPicker, {
				gameId: game.id,
				scope: 'craftable',
				label: 'Craft item',
			})
			const search = HtmlLocator.role('combobox', { name: 'Craft item' })
			for (const cancel of ['button', 'escape']) {
				yield* p.type(search, 'bar')
				yield* p.click(HtmlLocator.role('option', { name: 'Bars' }))
				if (cancel === 'button')
					yield* p.click(HtmlLocator.role('button', { name: 'Cancel' }))
				else yield* p.keydown(search, 'Escape')
				yield* p.expect(search).toHaveValue('')
				yield* p.type(search, 'helmet')
				yield* p.expect(Locator.text('0 selected')).toExist()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Add' }))
					.toBeDisabled()
			}
			yield* p.keydown(search, 'Enter')
			yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
			expect(p.root.emitted).toEqual([
				{ _tag: 'Added', items: ['Helmet'], qty: 1 },
			])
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
				.expect(Locator.text('No matching items'))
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
				yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
				expect(p.root.emitted).toContainEqual({
					_tag: 'Added',
					items: ['Helmet'],
					qty: 1,
				})
			})
	)
})
