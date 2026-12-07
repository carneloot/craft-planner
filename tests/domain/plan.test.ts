import { indexRecipes, planCrafting, type PlanOptions } from '#domain/plan'
import type { Recipe } from '#domain/Recipe'
import { describe, expect, it } from 'vitest'

const recipe = (
	id: string,
	output: [string, number],
	inputs: [string, number][]
): Recipe => ({
	id,
	output: { item: output[0], qty: output[1] },
	inputs: inputs.map(([item, qty]) => ({ item, qty })),
	stations: [],
})

const recipes = [
	recipe(
		'bars-smelter',
		['Bars', 10],
		[
			['Ore', 10],
			['Charcoal', 10],
		]
	),
	recipe(
		'bars-furnace',
		['Bars', 20],
		[
			['Ore', 20],
			['Coal', 10],
		]
	),
	recipe('charcoal', ['Charcoal', 10], [['Wood', 12]]),
	recipe(
		'helmet',
		['Helmet', 1],
		[
			['Bars', 3],
			['Charcoal', 1],
		]
	),
	recipe('boots', ['Boots', 1], [['Bars', 4]]),
]
const none: PlanOptions = { recipeChoice: {}, gather: [], inventory: {} }
const plan = (
	targets: [string, number][],
	options: Partial<PlanOptions> = {},
	list = recipes
) =>
	planCrafting(
		indexRecipes(list),
		targets.map(([item, qty]) => ({ item, qty })),
		{ ...none, ...options }
	)
const node = (result: ReturnType<typeof plan>, item: string) =>
	result.nodes.find((entry) => entry.item === item)
const raw = (result: ReturnType<typeof plan>) =>
	Object.fromEntries(result.raw.map((stack) => [stack.item, stack.qty]))

describe('planCrafting', () => {
	it('rounds batches once over the summed demand of every consumer', () => {
		// 3 + 4 = 7 Bars is one batch of 10. Rounding per consumer would smelt
		// two batches. Charcoal: 10 for Bars + 1 for Helmet = 11, two batches.
		const result = plan([
			['Helmet', 1],
			['Boots', 1],
		])
		expect(node(result, 'Bars')).toMatchObject({
			needed: 7,
			crafts: 1,
			surplus: 3,
		})
		expect(node(result, 'Charcoal')).toMatchObject({ needed: 11, crafts: 2 })
		expect(raw(result)).toEqual({ Ore: 10, Wood: 24 })
	})

	it('lists every consumer before its ingredients', () => {
		const items = plan([['Helmet', 1]]).nodes.map((entry) => entry.item)
		expect(items.indexOf('Helmet')).toBeLessThan(items.indexOf('Bars'))
		expect(items.indexOf('Bars')).toBeLessThan(items.indexOf('Charcoal'))
		expect(items.indexOf('Charcoal')).toBeLessThan(items.indexOf('Wood'))
	})

	it('uses owned items before crafting and skips their ingredients', () => {
		const result = plan([['Boots', 5]], { inventory: { Bars: 15, Ore: 4 } })
		// 20 Bars needed, 15 owned: one batch makes the other 5.
		expect(node(result, 'Bars')).toMatchObject({
			fromInventory: 15,
			crafts: 1,
			surplus: 5,
		})
		expect(raw(result)).toEqual({ Ore: 6, Wood: 12 })
	})

	it('uses the chosen recipe and gathers overridden items', () => {
		const furnace = plan([['Boots', 1]], {
			recipeChoice: { Bars: 'bars-furnace' },
		})
		expect(raw(furnace)).toEqual({ Ore: 20, Coal: 10 })

		const gathered = plan([['Helmet', 2]], { gather: ['Charcoal'] })
		expect(node(gathered, 'Charcoal')).toMatchObject({ crafts: 0, gather: 12 })
		expect(raw(gathered)).toEqual({ Ore: 10, Charcoal: 12 })
	})

	it('gathers an ingredient that would make a crafting cycle', () => {
		const result = plan([['Seedling', 3]], {}, [
			recipe(
				'seedling',
				['Seedling', 5],
				[
					['Plant', 1],
					['Water', 1],
				]
			),
			recipe('plant', ['Plant', 2], [['Seedling', 1]]),
		])
		// 1 Seedling batch needs 1 Plant: 1 Plant batch needs 1 Seedling,
		// which is gathered rather than looping back into crafting.
		expect(node(result, 'Seedling')).toMatchObject({ needed: 3, crafts: 1 })
		expect(raw(result)).toEqual({ Seedling: 1, Water: 1 })
	})
})
