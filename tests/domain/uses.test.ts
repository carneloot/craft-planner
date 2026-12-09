import type { Recipe } from '#domain/Recipe'
import { indexUses, usesOf } from '#domain/uses'
import { describe, expect, it } from 'vitest'

import { itemId, recipeId } from '../ids.ts'

const recipe = (id: string, output: string, inputs: string[]): Recipe => ({
	id: recipeId(id),
	output: { item: itemId(output), qty: 1 },
	inputs: inputs.map((item) => ({ item: itemId(item), qty: 1 })),
	stations: [],
})

const index = indexUses([
	recipe('bars-smelter', 'Bars', ['Ore', 'Charcoal']),
	recipe('bars-furnace', 'Bars', ['Ore', 'Coal']),
	recipe('helmet', 'Helmet', ['Bars', 'Charcoal']),
	recipe('crown', 'Crown', ['Helmet', 'Gem']),
	recipe('statue', 'Statue', ['Crown', 'Helmet']),
	recipe('ore-dust', 'Ore Dust', ['Ore', 'Ore']),
	recipe('seedling', 'Seedling', ['Plant']),
	recipe('plant', 'Plant', ['Seedling']),
])

describe('usesOf', () => {
	it('lists every recipe that takes the item, once each', () => {
		// Ore Dust lists Ore twice but is one use.
		expect(usesOf(index, itemId('Ore')).direct.map((r) => r.id)).toEqual([
			'bars-smelter',
			'bars-furnace',
			'ore-dust',
		])
	})

	it('groups further items by the fewest crafts that reach them', () => {
		// Charcoal makes Helmet directly, so Helmet is not repeated at depth 2
		// even though Charcoal -> Bars -> Helmet also reaches it. Statue is
		// reached in two crafts through Helmet, not three through Crown.
		expect(usesOf(index, itemId('Charcoal')).further).toEqual([
			['Crown', 'Statue'],
		])
		expect(usesOf(index, itemId('Ore')).further).toEqual([
			['Helmet'],
			['Crown', 'Statue'],
		])
	})

	it('stops at cycles and leaves out the item itself', () => {
		expect(usesOf(index, itemId('Seedling'))).toMatchObject({ further: [] })
		expect(usesOf(index, itemId('Gem')).further).toEqual([['Statue']])
		expect(usesOf(index, itemId('Statue'))).toEqual({ direct: [], further: [] })
	})

	it('includes recipes using a member through a group, without duplicate uses', () => {
		const grouped = indexUses(
			[
				recipe('dust', 'Dust', ['Parts', 'Bones']),
				recipe('potion', 'Potion', ['Dust']),
			],
			{
				[itemId('Parts')]: {
					mode: 'oneKind',
					members: [itemId('Bones'), itemId('Teeth')],
				},
			}
		)
		expect(
			usesOf(grouped, itemId('Bones')).direct.map((entry) => entry.id)
		).toEqual(['dust'])
		expect(usesOf(grouped, itemId('Teeth')).further).toEqual([['Potion']])
	})

	it('only lists members accepted at the recipe’s required group quantity', () => {
		const grouped = indexUses([recipe('dust', 'Dust', ['Parts'])], {
			[itemId('Parts')]: {
				mode: 'batches',
				costs: {
					'1': [{ item: itemId('Bones'), qty: 5 }],
					'2': [{ item: itemId('Teeth'), qty: 3 }],
				},
			},
		})
		expect(
			usesOf(grouped, itemId('Bones')).direct.map((entry) => entry.id)
		).toEqual(['dust'])
		expect(usesOf(grouped, itemId('Teeth'))).toEqual({
			direct: [],
			further: [],
		})
	})
})
