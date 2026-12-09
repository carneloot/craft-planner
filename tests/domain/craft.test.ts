import { applyChange, craftChange } from '#domain/craft'
import type { IngredientGroups, Recipe } from '#domain/Recipe'
import { expect, it } from 'vitest'

it('records and undoes real group members, reserving exact ingredients first', () => {
	const recipe: Recipe = {
		id: 'dust',
		output: { item: 'Dust', qty: 2 },
		stations: [],
		inputs: [
			{ item: 'Parts', qty: 3 },
			{ item: 'Bones', qty: 2 },
		],
	}
	const inventory = { Bones: 7, Scales: 4, Dust: 1 }
	const change = craftChange(recipe, 3, inventory, {
		Parts: { mode: 'oneKind', members: ['Bones', 'Scales'] },
	})
	// After 4 exact Bones, one craft takes 3 Bones and the other 3 Scales.
	expect(change).toEqual({ Bones: -7, Scales: -3, Dust: 3 })
	const next = applyChange(inventory, change)
	expect(next).toEqual({ Bones: 0, Scales: 1, Dust: 4 })
	expect(applyChange(next, change, -1)).toEqual(inventory)
})

it('pays native per-batch costs, mixes complete batches, and undoes exactly', () => {
	const recipe: Recipe = {
		id: 'powder',
		output: { item: 'Powder', qty: 3 },
		stations: [],
		inputs: [{ item: 'Parts', qty: 3 }],
	}
	const inventory = { Critter: 9, Carapace: 5, Powder: 2 }
	const groups: IngredientGroups = {
		Parts: {
			mode: 'batches',
			costs: {
				'3': [
					{ item: 'Critter', qty: 8 },
					{ item: 'Carapace', qty: 3 },
				],
			},
		},
	}
	// Four output items still require two complete batches.
	const change = craftChange(recipe, 4, inventory, groups)
	expect(change).toEqual({ Critter: -8, Carapace: -3, Powder: 4 })
	expect(applyChange(applyChange(inventory, change), change, -1)).toEqual(
		inventory
	)
	// Fractions of two different alternatives do not pay for a batch.
	expect(craftChange(recipe, 3, { Critter: 7, Carapace: 2 }, groups)).toEqual({
		Powder: 3,
	})
})
