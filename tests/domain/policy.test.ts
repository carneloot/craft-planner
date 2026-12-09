import { catalogOf } from '#domain/planning/catalog'
import { type PlanChoices, recipePolicy } from '#domain/planning/policy'
import type { IngredientGroups, Recipe } from '#domain/Recipe'
import { expect, it } from 'vitest'

const recipe = (id: string, item: string, explicitOnly = false): Recipe => ({
	id,
	output: { item, qty: 1 },
	inputs: [],
	stations: [],
	...(explicitOnly ? { explicitOnly } : {}),
})

const recipes = [
	recipe('bars-trade', 'Bars', true),
	recipe('bars-smelter', 'Bars'),
	recipe('bars-furnace', 'Bars'),
	recipe('fiber', 'Fiber'),
	recipe('reed-trade', 'Reed', true),
	recipe('parts', 'Parts'),
]
const groups: IngredientGroups = {
	Parts: { mode: 'units', members: ['Reed', 'Ore', 'Fiber'] },
}
const catalog = catalogOf(recipes, groups)
const none: PlanChoices = { recipeChoice: {}, gather: [] }

it('picks recipes by choice, then the first regular recipe, never for groups or gathered items', () => {
	const cases: [string, Partial<PlanChoices>, string | undefined][] = [
		['Bars', {}, 'bars-smelter'],
		['Bars', { recipeChoice: { Bars: 'bars-furnace' } }, 'bars-furnace'],
		['Bars', { recipeChoice: { Bars: 'bars-trade' } }, 'bars-trade'],
		['Bars', { recipeChoice: { Bars: 'missing' } }, 'bars-smelter'],
		['Bars', { gather: ['Bars'] }, undefined],
		['Reed', {}, undefined],
		['Reed', { ingredientChoice: { Parts: 'Reed' } }, 'reed-trade'],
		['Ore', {}, undefined],
		// A group is never crafted, even when a recipe outputs its ID.
		['Parts', {}, undefined],
	]
	for (const [item, choices, expected] of cases)
		expect(
			recipePolicy(catalog, { ...none, ...choices }).recipeFor(item)?.id,
			`${item} with ${JSON.stringify(choices)}`
		).toBe(expected)
})

it('crafts group shortfalls only from options with a usable recipe', () => {
	const input = { item: 'Parts', qty: 2 }
	const items = (choices: Partial<PlanChoices>) => {
		const policy = recipePolicy(catalog, { ...none, ...choices })
		return [
			policy.craftOptions(input).map((option) => option.item),
			policy.craftOption(input)?.item,
		]
	}
	expect(items({})).toEqual([['Fiber'], 'Fiber'])
	expect(items({ ingredientChoice: { Parts: 'Reed' } })).toEqual([
		['Reed', 'Fiber'],
		'Reed',
	])
	expect(items({ recipeChoice: { Reed: 'reed-trade' } })).toEqual([
		['Reed', 'Fiber'],
		'Reed',
	])
	expect(items({ gather: ['Parts'] })).toEqual([['Fiber'], undefined])
})
