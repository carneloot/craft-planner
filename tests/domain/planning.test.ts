import { stockLedger } from '#domain/planning/ledger'
import { craftingOrder } from '#domain/planning/order'
import { expect, it } from 'vitest'

it('orders consumers before shared ingredients and marks only the edge that loops', () => {
	const inputs: Record<string, string[]> = {
		Helmet: ['Bars', 'Seed'],
		Boots: ['Bars'],
		Bars: ['Ore'],
		Seed: ['Plant'],
		Plant: ['Seed'],
	}
	const { order, isCyclic } = craftingOrder(
		[
			{ item: 'Helmet', qty: 1 },
			{ item: 'Boots', qty: 1 },
		],
		(item) => (inputs[item] ?? []).map((input) => ({ item: input, qty: 1 }))
	)
	// Bars comes after both of its consumers, though Helmet reached it first.
	expect(order).toEqual(['Boots', 'Helmet', 'Seed', 'Plant', 'Bars', 'Ore'])
	expect(isCyclic('Plant', 'Seed')).toBe(true)
	expect(isCyclic('Seed', 'Plant')).toBe(false)
})

it('keeps held and taken stock away from groups until released', () => {
	const stock = stockLedger({ Bones: 5, Teeth: 3 })
	stock.hold('Bones', 4)
	stock.remove([{ item: 'Teeth', qty: 1 }])
	expect(stock.free()).toEqual({ Bones: 1, Teeth: 2 })
	expect(stock.take('Bones', 9)).toBe(5)
	stock.release('Bones')
	expect(stock.free()).toEqual({ Bones: 0, Teeth: 2 })
	expect(stock.take('Ore', 2)).toBe(0)
})
