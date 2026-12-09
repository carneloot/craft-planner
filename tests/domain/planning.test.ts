import { planCrafting } from '#domain/plan'
import { catalogOf } from '#domain/planning/catalog'
import { resolveGroup } from '#domain/planning/groups'
import { stockLedger } from '#domain/planning/ledger'
import { craftingOrder } from '#domain/planning/order'
import { recipePolicy } from '#domain/planning/policy'
import { groupJunction } from '#domain/planning/views'
import type { IngredientGroups, Stack } from '#domain/Recipe'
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

it('keeps reserved group stock, tops it up, and crafts only what is still short', () => {
	const groups: IngredientGroups = {
		Parts: { mode: 'oneKind', members: ['Bones', 'Teeth'] },
	}
	const catalog = catalogOf(
		[
			{
				id: 'teeth',
				output: { item: 'Teeth', qty: 3 },
				inputs: [{ item: 'Fish', qty: 1 }],
				stations: [],
			},
		],
		groups
	)
	const policy = recipePolicy(catalog, { recipeChoice: {}, gather: [] })
	const resolved = resolveGroup(
		'Parts',
		[{ item: 'Parts', qty: 6, batches: 3, consumer: 'Dust' }],
		{
			fromInventory: 2,
			stock: [{ item: 'Bones', qty: 2 }],
			byConsumer: { Dust: [{ item: 'Bones', qty: 2 }] },
		},
		// One Teeth cannot pay a craft of 2 by itself.
		{ Bones: 2, Teeth: 1 },
		groups,
		policy
	)
	expect(resolved.added).toEqual([{ item: 'Bones', qty: 2 }])
	expect(resolved.reserved).toEqual({
		fromInventory: 4,
		stock: [
			{ item: 'Bones', qty: 2 },
			{ item: 'Bones', qty: 2 },
		],
		byConsumer: {
			Dust: [
				{ item: 'Bones', qty: 2 },
				{ item: 'Bones', qty: 2 },
			],
		},
	})
	expect(resolved.crafts).toEqual([
		{ item: 'Teeth', qty: 2, consumer: 'Dust', units: 2 },
	])
})

it('splits a group by consumer and shows each junction its own stock and crafts', () => {
	const groups: IngredientGroups = {
		Parts: { mode: 'oneKind', members: ['Bones', 'Teeth'] },
	}
	const recipe = (id: string, output: Stack, inputs: Stack[]) => ({
		id,
		output,
		inputs,
		stations: [],
	})
	const catalog = catalogOf(
		[
			recipe('dust', { item: 'Dust', qty: 1 }, [{ item: 'Parts', qty: 2 }]),
			recipe('teeth', { item: 'Teeth', qty: 3 }, [
				{ item: 'Fish', qty: 1 },
				{ item: 'Coins', qty: 2 },
			]),
			recipe('tool', { item: 'Tool', qty: 1 }, [
				{ item: 'Teeth', qty: 2 },
				{ item: 'Coins', qty: 1 },
			]),
		],
		groups
	)
	const plan = planCrafting(
		catalog,
		[
			{ item: 'Dust', qty: 2 },
			{ item: 'Tool', qty: 1 },
		],
		{
			recipeChoice: {},
			gather: [],
			inventory: { Teeth: 3, Bones: 2, Coins: 2 },
		}
	)
	// Tool takes 2 Teeth; the 1 left cannot pay a craft of 2 Parts alone.
	expect(groupJunction(plan, groups, 'Parts', 'Dust')).toMatchObject({
		batches: 2,
		perBatch: 2,
		needed: 4,
		fromInventory: 2,
		fromCrafting: 2,
		gather: 0,
		coveredBatches: 1,
		stock: [{ item: 'Bones', qty: 2 }],
		crafted: [{ item: 'Teeth', qty: 2 }],
	})
	expect(groupJunction(plan, groups, 'Teeth', 'Tool')).toBeUndefined()
	expect(groupJunction(plan, groups, 'Parts', 'Tool')).toBeUndefined()
})
