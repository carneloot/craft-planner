import { planCrafting as planCraftingResult } from '#domain/plan'
import { catalogOf } from '#domain/planning/catalog'
import { resolveGroup } from '#domain/planning/groups'
import { stockLedger } from '#domain/planning/ledger'
import { craftingOrder } from '#domain/planning/order'
import { recipePolicy } from '#domain/planning/policy'
import { groupJunction } from '#domain/planning/views'
import type { IngredientGroups, Stack } from '#domain/Recipe'
import { Result } from 'effect'
import { expect, it } from 'vitest'

import { itemId, recipeId } from '../ids.ts'

const planCrafting = (...args: Parameters<typeof planCraftingResult>) =>
	Result.getOrThrow(planCraftingResult(...args))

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
			{ item: itemId('Helmet'), qty: 1 },
			{ item: itemId('Boots'), qty: 1 },
		],
		(item) =>
			(inputs[item] ?? []).map((input) => ({ item: itemId(input), qty: 1 }))
	)
	// Bars comes after both of its consumers, though Helmet reached it first.
	expect(order).toEqual(['Boots', 'Helmet', 'Seed', 'Plant', 'Bars', 'Ore'])
	expect(isCyclic(itemId('Plant'), itemId('Seed'))).toBe(true)
	expect(isCyclic(itemId('Seed'), itemId('Plant'))).toBe(false)
})

it('keeps held and taken stock away from groups until released', () => {
	const stock = stockLedger({ [itemId('Bones')]: 5, [itemId('Teeth')]: 3 })
	stock.hold(itemId('Bones'), 4)
	stock.remove([{ item: itemId('Teeth'), qty: 1 }])
	expect(stock.free()).toEqual({ Bones: 1, Teeth: 2 })
	expect(stock.take(itemId('Bones'), 9)).toBe(5)
	stock.release(itemId('Bones'))
	expect(stock.free()).toEqual({ Bones: 0, Teeth: 2 })
	expect(stock.take(itemId('Ore'), 2)).toBe(0)
})

it('keeps reserved group stock, tops it up, and crafts only what is still short', () => {
	const groups: IngredientGroups = {
		[itemId('Parts')]: {
			mode: 'oneKind',
			members: [itemId('Bones'), itemId('Teeth')],
		},
	}
	const catalog = catalogOf(
		[
			{
				id: recipeId('teeth'),
				output: { item: itemId('Teeth'), qty: 3 },
				inputs: [{ item: itemId('Fish'), qty: 1 }],
				stations: [],
			},
		],
		groups
	)
	const policy = recipePolicy(catalog, { recipeChoice: {}, gather: [] })
	const resolved = resolveGroup(
		itemId('Parts'),
		[{ item: itemId('Parts'), qty: 6, batches: 3, consumer: itemId('Dust') }],
		{
			fromInventory: 2,
			stock: [{ item: itemId('Bones'), qty: 2 }],
			byConsumer: { [itemId('Dust')]: [{ item: itemId('Bones'), qty: 2 }] },
		},
		// One Teeth cannot pay a craft of 2 by itself.
		{ [itemId('Bones')]: 2, [itemId('Teeth')]: 1 },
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
		{ item: 'Teeth', qty: 2, consumer: itemId('Dust'), units: 2 },
	])
})

it('splits a group by consumer and shows each junction its own stock and crafts', () => {
	const groups: IngredientGroups = {
		[itemId('Parts')]: {
			mode: 'oneKind',
			members: [itemId('Bones'), itemId('Teeth')],
		},
	}
	const recipe = (id: string, output: Stack, inputs: Stack[]) => ({
		id: recipeId(id),
		output,
		inputs,
		stations: [],
	})
	const catalog = catalogOf(
		[
			recipe('dust', { item: itemId('Dust'), qty: 1 }, [
				{ item: itemId('Parts'), qty: 2 },
			]),
			recipe('teeth', { item: itemId('Teeth'), qty: 3 }, [
				{ item: itemId('Fish'), qty: 1 },
				{ item: itemId('Coins'), qty: 2 },
			]),
			recipe('tool', { item: itemId('Tool'), qty: 1 }, [
				{ item: itemId('Teeth'), qty: 2 },
				{ item: itemId('Coins'), qty: 1 },
			]),
		],
		groups
	)
	const plan = planCrafting(
		catalog,
		[
			{ item: itemId('Dust'), qty: 2 },
			{ item: itemId('Tool'), qty: 1 },
		],
		{
			recipeChoice: {},
			gather: [],
			inventory: {
				[itemId('Teeth')]: 3,
				[itemId('Bones')]: 2,
				[itemId('Coins')]: 2,
			},
		}
	)
	// Tool takes 2 Teeth; the 1 left cannot pay a craft of 2 Parts alone.
	expect(
		groupJunction(plan, groups, itemId('Parts'), itemId('Dust'))
	).toMatchObject({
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
	expect(
		groupJunction(plan, groups, itemId('Teeth'), itemId('Tool'))
	).toBeUndefined()
	expect(
		groupJunction(plan, groups, itemId('Parts'), itemId('Tool'))
	).toBeUndefined()
})
