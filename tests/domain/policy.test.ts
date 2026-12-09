import { catalogOf } from '#domain/planning/catalog'
import { type PlanChoices, recipePolicy } from '#domain/planning/policy'
import type { IngredientGroups, Recipe } from '#domain/Recipe'
import { expect, it } from 'vitest'

import { itemId, recipeId } from '../ids.ts'

const recipe = (id: string, item: string, explicitOnly = false): Recipe => ({
	id: recipeId(id),
	output: { item: itemId(item), qty: 1 },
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
	[itemId('Parts')]: {
		mode: 'units',
		members: [itemId('Reed'), itemId('Ore'), itemId('Fiber')],
	},
}
const catalog = catalogOf(recipes, groups)
const none: PlanChoices = { recipeChoice: {}, gather: [] }

it('picks recipes by choice, then the first regular recipe, never for groups or gathered items', () => {
	const cases: [string, Partial<PlanChoices>, string | undefined][] = [
		['Bars', {}, 'bars-smelter'],
		[
			'Bars',
			{ recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') } },
			'bars-furnace',
		],
		[
			'Bars',
			{ recipeChoice: { [itemId('Bars')]: recipeId('bars-trade') } },
			'bars-trade',
		],
		[
			'Bars',
			{ recipeChoice: { [itemId('Bars')]: recipeId('missing') } },
			'bars-smelter',
		],
		['Bars', { gather: [itemId('Bars')] }, undefined],
		['Reed', {}, undefined],
		[
			'Reed',
			{ ingredientChoice: { [itemId('Parts')]: itemId('Reed') } },
			'reed-trade',
		],
		['Ore', {}, undefined],
		// A group is never crafted, even when a recipe outputs its ID.
		['Parts', {}, undefined],
	]
	for (const [item, choices, expected] of cases)
		expect(
			recipePolicy(catalog, { ...none, ...choices }).recipeFor(itemId(item))
				?.id,
			`${item} with ${JSON.stringify(choices)}`
		).toBe(expected)
})

it('crafts group shortfalls only from options with a usable recipe', () => {
	const input = { item: itemId('Parts'), qty: 2 }
	const items = (choices: Partial<PlanChoices>) => {
		const policy = recipePolicy(catalog, { ...none, ...choices })
		return [
			policy.craftOptions(input).map((option) => option.item),
			policy.craftOption(input)?.item,
		]
	}
	expect(items({})).toEqual([['Fiber'], 'Fiber'])
	expect(
		items({ ingredientChoice: { [itemId('Parts')]: itemId('Reed') } })
	).toEqual([['Reed', 'Fiber'], 'Reed'])
	expect(
		items({ recipeChoice: { [itemId('Reed')]: recipeId('reed-trade') } })
	).toEqual([['Reed', 'Fiber'], 'Reed'])
	expect(items({ gather: [itemId('Parts')] })).toEqual([['Fiber'], undefined])
})
