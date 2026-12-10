import {
	planCrafting as planCraftingResult,
	type PlanOptions,
} from '#domain/plan'
import { catalogOf } from '#domain/planning/catalog'
import { gatherDemand, materials } from '#domain/planning/views'
import type { IngredientGroups, ItemId, Recipe } from '#domain/Recipe'
import { Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { itemId, recipeId } from '../ids.ts'

const planCrafting = (...args: Parameters<typeof planCraftingResult>) =>
	Result.getOrThrow(planCraftingResult(...args))

const recipe = (
	id: string,
	output: [string, number],
	inputs: [string, number][]
): Recipe => ({
	id: recipeId(id),
	output: { item: itemId(output[0]), qty: output[1] },
	inputs: inputs.map(([item, qty]) => ({ item: itemId(item), qty })),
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
	{
		ingredientGroups,
		...options
	}: Partial<PlanOptions> & { ingredientGroups?: IngredientGroups } = {},
	list = recipes
) =>
	planCrafting(
		catalogOf(list, ingredientGroups),
		targets.map(([item, qty]) => ({ item: itemId(item), qty })),
		{ ...none, ...options }
	)
const node = (result: ReturnType<typeof plan>, item: string) =>
	result.nodes.find((entry) => entry.item === item)
const craft = (result: ReturnType<typeof plan>, item: string) => {
	const found = node(result, item)
	return found?.kind === 'craft' ? found : undefined
}
const group = (result: ReturnType<typeof plan>, item: string) => {
	const found = node(result, item)
	return found?.kind === 'group' ? found : undefined
}
const raw = (result: ReturnType<typeof plan>) =>
	Object.fromEntries(result.raw.map((stack) => [stack.item, stack.qty]))

describe('planCrafting', () => {
	it('uses opt-in recipes only when selected, including group alternatives', () => {
		const list = [
			{ ...recipe('trade', ['Wood', 2], [['Coins', 3]]), explicitOnly: true },
			recipe('boards', ['Boards', 1], [['Wood', 4]]),
			recipe('fire', ['Fire', 1], [['Fuel', 2]]),
		]
		expect(raw(plan([['Boards', 1]], {}, list))).toEqual({ Wood: 4 })
		expect(raw(plan([['Wood', 3]], {}, list))).toEqual({ Wood: 3 })
		expect(
			raw(
				plan(
					[['Boards', 1]],
					{
						recipeChoice: { [itemId('Wood')]: recipeId('trade') },
						inventory: { [itemId('Wood')]: 1 },
					},
					list
				)
			)
		).toEqual({ Coins: 6 })
		const ingredientGroups: IngredientGroups = {
			[itemId('Fuel')]: {
				mode: 'oneKind',
				members: [itemId('Wood'), itemId('Coal')],
			},
		}
		expect(raw(plan([['Fire', 1]], { ingredientGroups }, list))).toEqual({
			Fuel: 2,
		})
		expect(
			raw(
				plan(
					[['Fire', 1]],
					{
						ingredientGroups,
						recipeChoice: { [itemId('Wood')]: recipeId('trade') },
					},
					list
				)
			)
		).toEqual({ Coins: 3 })
		expect(
			raw(
				plan(
					[['Fire', 1]],
					{
						ingredientGroups,
						ingredientChoice: { [itemId('Fuel')]: itemId('Wood') },
					},
					list
				)
			)
		).toEqual({ Coins: 3 })
		// A normal recipe remains the default even when an opt-in trade is first.
		list.push(recipe('wood', ['Wood', 1], [['Logs', 1]]))
		expect(raw(plan([['Boards', 1]], {}, list))).toEqual({ Logs: 4 })
	})

	it('credits active output without owning it or requiring its consumed ingredients again', () => {
		const list = [
			recipe('powder', ['Black Powder', 1], [['Nitrate', 7]]),
			recipe('nitrate', ['Nitrate', 5], [['Salt', 1]]),
		]
		const inventory = { 'Black Powder': 1, Nitrate: 340 }
		const active = plan(
			[['Black Powder', 50]],
			{
				inventory,
				inProgress: { [itemId('Black Powder')]: 1 },
			},
			list
		)
		expect(node(active, 'Black Powder')).toMatchObject({
			needed: 50,
			fromInventory: 1,
			fromInProgress: 1,
			crafts: 48,
		})
		expect(node(active, 'Nitrate')).toMatchObject({ needed: 336, crafts: 0 })
		expect(raw(active)).toEqual({})
		expect(inventory).toEqual({ 'Black Powder': 1, Nitrate: 340 })
		const completed = plan(
			[['Black Powder', 50]],
			{
				inventory: { ...inventory, [itemId('Black Powder')]: 2 },
			},
			list
		)
		expect(node(completed, 'Nitrate')?.needed).toBe(336)
		const disconnected = plan([['Black Powder', 50]], { inventory }, list)
		expect(node(disconnected, 'Nitrate')).toMatchObject({
			needed: 343,
			crafts: 1,
		})
		const surplus = plan(
			[['Black Powder', 2]],
			{
				inventory,
				inProgress: { [itemId('Black Powder')]: 5 },
			},
			list
		)
		expect(node(surplus, 'Black Powder')).toMatchObject({
			fromInventory: 1,
			fromInProgress: 1,
			crafts: 0,
			surplus: 0,
		})
		expect(node(surplus, 'Nitrate')?.needed).toBe(0)
	})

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
		expect(items.indexOf(itemId('Helmet'))).toBeLessThan(
			items.indexOf(itemId('Bars'))
		)
		expect(items.indexOf(itemId('Bars'))).toBeLessThan(
			items.indexOf(itemId('Charcoal'))
		)
		expect(items.indexOf(itemId('Charcoal'))).toBeLessThan(
			items.indexOf(itemId('Wood'))
		)
	})

	it('uses owned items before crafting and skips their ingredients', () => {
		const result = plan([['Boots', 5]], {
			inventory: { [itemId('Bars')]: 15, [itemId('Ore')]: 4 },
		})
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
			recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') },
		})
		expect(raw(furnace)).toEqual({ Ore: 20, Coal: 10 })

		const gathered = plan([['Helmet', 2]], { gather: [itemId('Charcoal')] })
		expect(node(gathered, 'Charcoal')).toMatchObject({
			kind: 'gather',
			gather: 12,
		})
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

	it('pays each craft from one group member after reserving exact stock, regardless of target order', () => {
		const list = [
			recipe('dust', ['Dust', 1], [['Parts', 2]]),
			recipe('tool', ['Tool', 1], [['Bones', 3]]),
		]
		for (const targets of [
			[
				['Dust', 3],
				['Tool', 1],
			],
			[
				['Tool', 1],
				['Dust', 3],
			],
		] as [string, number][][]) {
			const result = plan(
				targets,
				{
					inventory: {
						[itemId('Bones')]: 5,
						[itemId('Scales')]: 3,
						[itemId('Unrelated')]: 99,
					},
					ingredientGroups: {
						[itemId('Parts')]: {
							mode: 'oneKind',
							members: [itemId('Bones'), itemId('Scales')],
						},
					},
				},
				list
			)
			// 2 Bones and 3 Scales left: each pays one craft of 2, never 2+3 for 2.5.
			expect(raw(result)).toEqual({ Parts: 2 })
			expect(node(result, 'Bones')?.fromInventory).toBe(3)
			expect(node(result, 'Parts')).toMatchObject({
				fromInventory: 4,
				inventoryUsed: [
					{ item: 'Bones', qty: 2 },
					{ item: 'Scales', qty: 2 },
				],
			})
		}
	})

	it('gathers a group shortfall as the chosen members, paying with their free stock first', () => {
		const list = [recipe('dust', ['Dust', 1], [['Parts', 2]])]
		const options = (split: number) => ({
			// 2 Bones pay 1 batch; the third Bone and the 1 Scale cannot.
			inventory: { [itemId('Bones')]: 3, [itemId('Scales')]: 1 },
			ingredientGroups: {
				[itemId('Parts')]: {
					mode: 'oneKind' as const,
					members: [itemId('Bones'), itemId('Scales'), itemId('Shells')],
				},
			},
			ingredientChoice: { [itemId('Parts')]: itemId('Bones') },
			ingredientSplit: {
				[itemId('Parts')]: [{ item: itemId('Scales'), qty: split }],
			},
		})
		// 4 batches, 1 owned: Scales take 1 batch, Bones the other 2.
		const result = plan([['Dust', 4]], options(2), list)
		expect(raw(result)).toEqual({ Bones: 3, Scales: 1 })
		expect(gatherDemand(result, itemId('Bones'))).toEqual({
			needed: 6,
			fromInventory: 3,
		})
		expect(materials(result).map((stack) => stack.item)).not.toContain('Parts')
		// A share never takes more than the shortfall.
		expect(raw(plan([['Dust', 4]], options(100), list))).toEqual({ Scales: 5 })
	})

	it('crafts missing group alternatives after reserving stock and combines shared batches', () => {
		const list = [
			recipe('dust', ['Dust', 1], [['Parts', 2]]),
			recipe(
				'teeth',
				['Teeth', 3],
				[
					['Fish', 1],
					['Coins', 2],
				]
			),
			recipe(
				'tool',
				['Tool', 1],
				[
					['Teeth', 2],
					['Coins', 1],
				]
			),
		]
		for (const targets of [
			[
				['Dust', 2],
				['Tool', 1],
			],
			[
				['Tool', 1],
				['Dust', 2],
			],
		] as [string, number][][]) {
			const result = plan(
				targets,
				{
					inventory: {
						[itemId('Teeth')]: 3,
						[itemId('Bones')]: 2,
						[itemId('Coins')]: 2,
					},
					ingredientGroups: {
						[itemId('Parts')]: {
							mode: 'oneKind',
							members: [itemId('Bones'), itemId('Teeth')],
						},
					},
				},
				list
			)
			expect(node(result, 'Parts')).toMatchObject({
				fromInventory: 2,
				fromCrafting: 2,
				gather: 0,
			})
			// The 1 Teeth left after Tool's 2 cannot pay a craft of 2 by itself.
			expect(node(result, 'Teeth')).toMatchObject({
				needed: 4,
				fromInventory: 3,
				crafts: 1,
				surplus: 2,
			})
			expect(raw(result)).toEqual({ Fish: 1, Coins: 1 })
			expect(result.edges).toContainEqual({
				from: 'Teeth',
				to: 'Parts',
				qty: 2,
				consumer: 'Dust',
			})
		}
		const owned = plan(
			[['Dust', 1]],
			{
				inventory: { [itemId('Bones')]: 2 },
				ingredientGroups: {
					[itemId('Parts')]: {
						mode: 'oneKind',
						members: [itemId('Teeth'), itemId('Bones')],
					},
				},
			},
			list
		)
		expect(raw(owned)).toEqual({})
		expect(node(owned, 'Teeth')).toBeUndefined()
		const gathered = plan(
			[['Dust', 1]],
			{
				gather: [itemId('Teeth')],
				ingredientGroups: {
					[itemId('Parts')]: {
						mode: 'oneKind',
						members: [itemId('Teeth'), itemId('Bones')],
					},
				},
			},
			list
		)
		expect(raw(gathered)).toEqual({ Teeth: 2 })
	})

	it('expands the chosen craftable alternative without requiring the other recipes', () => {
		const list = [
			recipe('product', ['Product', 1], [['Material', 2]]),
			recipe('fiber', ['Fiber', 1], [['Wood', 2]]),
			recipe('reed', ['Reed', 4], [['Ore', 3]]),
		]
		for (const [group, needed, ore] of [
			// 1 Fiber cannot pay a craft of 2, so all 6 come from Reed.
			[{ mode: 'oneKind', members: [itemId('Fiber'), itemId('Reed')] }, 6, 6],
			[
				{
					mode: 'batches',
					costs: {
						'2': [
							{ item: itemId('Fiber'), qty: 2 },
							{ item: itemId('Reed'), qty: 3 },
						],
					},
				},
				9,
				9,
			],
		] satisfies [IngredientGroups[ItemId], number, number][]) {
			const result = plan(
				[['Product', 3]],
				{
					ingredientGroups: { [itemId('Material')]: group },
					ingredientChoice: { [itemId('Material')]: itemId('Reed') },
					inventory: { [itemId('Fiber')]: 1 },
				},
				list
			)
			expect(node(result, 'Reed')?.needed).toBe(needed)
			expect(node(result, 'Fiber')).toBeUndefined()
			expect(raw(result)).toEqual({ Ore: ore })
		}
	})

	it('expands weighted group shortages using each consumer’s native cost', () => {
		const result = plan(
			[
				['Dust', 2],
				['Tool', 1],
			],
			{
				inventory: { [itemId('Bones')]: 5 },
				ingredientGroups: {
					[itemId('Parts')]: {
						mode: 'batches',
						costs: {
							'1': [
								{ item: itemId('Teeth'), qty: 2 },
								{ item: itemId('Bones'), qty: 5 },
							],
							'2': [
								{ item: itemId('Teeth'), qty: 3 },
								{ item: itemId('Bones'), qty: 9 },
							],
						},
					},
				},
			},
			[
				recipe('dust', ['Dust', 1], [['Parts', 1]]),
				recipe('tool', ['Tool', 1], [['Parts', 2]]),
				recipe('teeth', ['Teeth', 4], [['Fish', 1]]),
			]
		)
		expect(node(result, 'Parts')).toMatchObject({
			needed: 4,
			fromInventory: 1,
			fromCrafting: 3,
			gather: 0,
		})
		expect(node(result, 'Teeth')).toMatchObject({
			needed: 5,
			crafts: 2,
			surplus: 3,
		})
		expect(raw(result)).toEqual({ Fish: 2 })
	})

	it('expands nested groups without reusing reserved stock and stops group cycles', () => {
		const ingredientGroups: IngredientGroups = {
			[itemId('Parts')]: {
				mode: 'oneKind',
				members: [itemId('Teeth'), itemId('Bones')],
			},
			[itemId('Bait')]: { mode: 'oneKind', members: [itemId('Worm')] },
		}
		const list = [
			recipe('dust', ['Dust', 1], [['Parts', 2]]),
			recipe(
				'teeth',
				['Teeth', 1],
				[
					['Bait', 1],
					['Bones', 1],
				]
			),
			recipe('worm', ['Worm', 1], [['Earth', 2]]),
		]
		const result = plan(
			[['Dust', 1]],
			{
				inventory: { [itemId('Bones')]: 1, [itemId('Worm')]: 1 },
				ingredientGroups,
			},
			list
		)
		// 1 Bones cannot pay the craft of 2 Parts, so both Teeth are crafted.
		expect(raw(result)).toEqual({ Earth: 2, Bones: 1 })
		expect(node(result, 'Bait')).toMatchObject({ fromInventory: 1, gather: 0 })
		expect(node(result, 'Teeth')).toMatchObject({ crafts: 2 })
		const nested = plan([['Dust', 1]], { ingredientGroups }, list)
		expect(raw(nested)).toEqual({ Earth: 4, Bones: 2 })
		const cyclic = plan([['Dust', 1]], { ingredientGroups }, [
			list[0]!,
			recipe('teeth', ['Teeth', 1], [['Parts', 1]]),
		])
		expect(raw(cyclic)).toEqual({ Parts: 2 })
	})

	it('prefers the largest available stack after reserving exact requirements', () => {
		for (const members of [
			[itemId('Bones'), itemId('Scales')],
			[itemId('Scales'), itemId('Bones')],
		]) {
			const result = plan(
				[
					['Dust', 1],
					['Tool', 1],
				],
				{
					inventory: { [itemId('Bones')]: 12, [itemId('Scales')]: 6 },
					ingredientGroups: { [itemId('Parts')]: { mode: 'oneKind', members } },
				},
				[
					recipe('dust', ['Dust', 1], [['Parts', 3]]),
					recipe('tool', ['Tool', 1], [['Bones', 8]]),
				]
			)
			expect(raw(result)).toEqual({})
			expect(craft(result, 'Dust')?.groupInventory).toEqual([
				{ item: 'Scales', qty: 3 },
			])
			expect(node(result, 'Bones')?.fromInventory).toBe(8)
		}
	})

	it('pays each one-kind craft from a single member instead of adding types together', () => {
		const list = [recipe('glass', ['Glass', 1], [['Sand', 40]])]
		const result = plan(
			[['Glass', 3]],
			{
				inventory: { [itemId('Fine')]: 45, [itemId('Wet')]: 30 },
				ingredientGroups: {
					[itemId('Sand')]: {
						mode: 'oneKind',
						members: [itemId('Fine'), itemId('Wet')],
					},
				},
			},
			list
		)
		// Mixing would cover 75; one kind covers one craft from Fine Sand.
		expect(node(result, 'Sand')?.fromInventory).toBe(40)
		expect(group(result, 'Sand')?.gather).toBe(80)
	})

	it('mixes partial stacks only when the group data allows it', () => {
		const list = [recipe('product', ['Product', 1], [['Material', 3]])]
		for (const [mode, covered, missing] of [
			['units', 6, 0],
			['oneKind', 3, 3],
		] as const) {
			const result = plan(
				[['Product', 2]],
				{
					inventory: { [itemId('First')]: 4, [itemId('Second')]: 2 },
					ingredientGroups: {
						[itemId('Material')]: {
							mode,
							members: [itemId('First'), itemId('Second')],
						},
					},
				},
				list
			)
			expect(node(result, 'Material')).toMatchObject({
				fromInventory: covered,
				gather: missing,
			})
		}
	})

	it('prefers the largest stack for weighted alternatives, not the cheapest payment', () => {
		const result = plan(
			[['Dust', 3]],
			{
				inventory: { [itemId('Teeth')]: 4, [itemId('Bones')]: 21 },
				ingredientGroups: {
					[itemId('Parts')]: {
						mode: 'batches',
						costs: {
							'1': [
								{ item: itemId('Teeth'), qty: 1 },
								{ item: itemId('Bones'), qty: 5 },
							],
						},
					},
				},
			},
			[recipe('dust', ['Dust', 1], [['Parts', 1]])]
		)
		expect(raw(result)).toEqual({})
		expect(craft(result, 'Dust')?.groupInventory).toEqual([
			{ item: 'Bones', qty: 15 },
		])
	})

	it('prefers abundant stock between equally covered batch and one-kind plans', () => {
		const result = plan(
			[['Product', 1]],
			{
				inventory: { [itemId('A')]: 4, [itemId('B')]: 0, [itemId('C')]: 1 },
				ingredientGroups: {
					[itemId('First')]: {
						mode: 'batches',
						costs: {
							'1': [
								{ item: itemId('A'), qty: 3 },
								{ item: itemId('B'), qty: 3 },
							],
						},
					},
					[itemId('Second')]: {
						mode: 'oneKind',
						members: [itemId('A'), itemId('C')],
					},
				},
			},
			[
				recipe(
					'product',
					['Product', 1],
					[
						['First', 1],
						['Second', 3],
					]
				),
			]
		)
		// Either allocation covers three units. Prefer three A in Second over
		// three A in First plus one A and one C in Second.
		expect(raw(result)).toEqual({ First: 1 })
		expect(group(result, 'Second')?.inventoryUsed).toEqual([
			{ item: 'A', qty: 3 },
		])
	})

	it('shares stock between overlapping groups without false shortages', () => {
		const result = plan(
			[['Product', 1]],
			{
				inventory: { [itemId('A')]: 4, [itemId('B')]: 3, [itemId('C')]: 0 },
				ingredientGroups: {
					[itemId('First')]: {
						mode: 'oneKind',
						members: [itemId('A'), itemId('B')],
					},
					[itemId('Second')]: {
						mode: 'oneKind',
						members: [itemId('A'), itemId('C')],
					},
				},
			},
			[
				recipe(
					'product',
					['Product', 1],
					[
						['First', 3],
						['Second', 4],
					]
				),
			]
		)
		expect(raw(result)).toEqual({})
		expect(node(result, 'First')?.fromInventory).toBe(3)
		expect(node(result, 'Second')?.fromInventory).toBe(4)
	})

	it('selects shared group costs by required quantity and reallocates scarce stock', () => {
		const ingredientGroups: IngredientGroups = {
			[itemId('Essence')]: {
				mode: 'batches',
				costs: {
					'1': [
						{ item: itemId('I'), qty: 5 },
						{ item: itemId('VII'), qty: 1 },
					],
					'2': [
						{ item: itemId('I'), qty: 9 },
						{ item: itemId('VII'), qty: 2 },
					],
				},
			},
		}
		const list: Recipe[] = [
			{
				id: recipeId('goal'),
				output: { item: itemId('Goal'), qty: 1 },
				stations: [],
				inputs: [{ item: itemId('Essence'), qty: 1 }],
			},
			{
				id: recipeId('bench'),
				output: { item: itemId('Bench'), qty: 1 },
				stations: [],
				inputs: [{ item: itemId('Essence'), qty: 2 }],
			},
		]
		for (const targets of [
			[
				['Goal', 1],
				['Bench', 1],
			],
			[
				['Bench', 1],
				['Goal', 1],
			],
		] as [string, number][][]) {
			const result = plan(
				targets,
				{
					inventory: { [itemId('I')]: 9, [itemId('VII')]: 1 },
					ingredientGroups,
				},
				list
			)
			expect(raw(result)).toEqual({})
			expect(node(result, 'Essence')).toMatchObject({
				needed: 3,
				fromInventory: 3,
			})
			expect(craft(result, 'Goal')?.groupInventory).toEqual([
				{ item: 'VII', qty: 1 },
			])
			expect(craft(result, 'Bench')?.groupInventory).toEqual([
				{ item: 'I', qty: 9 },
			])
		}
		const short = plan(
			[['Bench', 1]],
			{
				inventory: { [itemId('I')]: 8, [itemId('VII')]: 1 },
				ingredientGroups,
			},
			list
		)
		expect(raw(short)).toEqual({ Essence: 2 })
		const repeated = plan(
			[['Goal', 2]],
			{ inventory: { [itemId('I')]: 9 }, ingredientGroups },
			list
		)
		// Two quantity-1 crafts cost 10 I, not the quantity-2 table's 9 I.
		expect(raw(repeated)).toEqual({ Essence: 1 })
		const missing = planCraftingResult(
			catalogOf(
				[recipe('unknown', ['Unknown', 1], [['Essence', 3]])],
				ingredientGroups
			),
			[{ item: itemId('Unknown'), qty: 1 }],
			none
		)
		expect(Result.isFailure(missing) && missing.failure).toMatchObject({
			_tag: 'MissingGroupCost',
			group: 'Essence',
			qty: 3,
			message: 'No verified costs for Essence at required quantity 3',
		})
	})
})
