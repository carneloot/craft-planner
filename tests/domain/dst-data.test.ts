import { craftChange } from '#domain/craft'
import { indexRecipes, planCrafting } from '#domain/plan'
import { GameData } from '#domain/Recipe'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import bundled from '../../public/games/dont-starve-together.json'

const game = Schema.decodeUnknownSync(GameData)(bundled)
const index = indexRecipes(game.recipes, game.ingredientGroups)

describe("bundled Don't Starve Together recipes", () => {
	it('contains named, positive stacks with distinct recipe IDs', () => {
		expect(game.id).toBe('dont-starve-together')
		expect(game.recipes.length).toBeGreaterThan(700)
		expect(new Set(game.recipes.map(({ id }) => id)).size).toBe(
			game.recipes.length
		)
		for (const recipe of game.recipes) {
			for (const stack of [recipe.output, ...recipe.inputs]) {
				expect(game.items[stack.item]?.name.trim()).toBeTruthy()
				expect(Number.isSafeInteger(stack.qty) && stack.qty > 0).toBe(true)
			}
		}
		for (const [id, group] of Object.entries(game.ingredientGroups ?? {})) {
			expect(group.mode).toBe('units')
			if (group.mode !== 'units') continue
			expect(new Set(group.members).size).toBe(group.members.length)
			expect(group.members.length).toBeGreaterThan(1)
			for (const member of group.members) {
				expect(game.items[member]?.name.trim()).toBeTruthy()
				expect(member.startsWith('group:')).toBe(false)
			}
			expect(
				game.recipes.some(({ inputs }) =>
					inputs.some(({ item }) => item === id)
				)
			).toBe(true)
		}
	})

	it('includes four-slot Crock Pot combinations and labels Warly-only dishes', () => {
		const cooking = game.recipes.filter(({ id }) => id.startsWith('crockpot:'))
		expect(cooking.length).toBe(81)
		for (const recipe of cooking) {
			expect(recipe.inputs.reduce((slots, { qty }) => slots + qty, 0)).toBe(4)
			expect(recipe.stations.join(' ')).toMatch(
				/example combination|ingredient groups/
			)
		}
		expect(
			cooking.filter(({ inputs }) =>
				inputs.some(({ item }) => game.ingredientGroups?.[item])
			).length
		).toBe(15)
		expect(index.get('voltgoatjelly')?.[0]?.stations).toEqual([
			'Portable Crock Pot (ingredient groups)',
			'Warly',
		])
		expect(index.get('meatballs')?.[0]?.stations).toEqual([
			'Crock Pot (ingredient groups)',
		])
	})

	it('rounds cooking yields after stock and expands crafted cooking ingredients', () => {
		const plan = planCrafting(
			index,
			[
				{ item: 'jellybean', qty: 7 },
				{ item: 'meatballs', qty: 2 },
				{ item: 'dustmeringue', qty: 2 },
			],
			{
				recipeChoice: {},
				gather: [],
				inventory: { jellybean: 1, refined_dust: 1, monstermeat: 1, ice: 1 },
			}
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			royal_jelly: 2,
			berries: 6,
			'group:dst-hearty-meat': 1,
			'group:dst-berries-or-ice': 11,
			saltrock: 1,
			rocks: 2,
			nitre: 1,
		})
		const rounded = planCrafting(index, [{ item: 'jellybean', qty: 7 }], {
			recipeChoice: {},
			gather: [],
			inventory: {},
		})
		expect(
			Object.fromEntries(rounded.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({ royal_jelly: 3, 'group:dst-berries-or-ice': 9 })
	})

	it('shares mixed native stock across overlapping cooking groups without counting it twice', () => {
		const targets = [
			{ item: 'meatballs', qty: 2 },
			{ item: 'baconeggs', qty: 1 },
		]
		const inventory = {
			cookedmeat: 1,
			meat_dried: 1,
			cookedmonstermeat: 1,
			smallmeat: 1,
			bird_egg: 1,
			bird_egg_cooked: 1,
			berries_juicy: 2,
			berries_cooked: 1,
			ice: 3,
		}
		expect(
			planCrafting(index, targets, { recipeChoice: {}, gather: [], inventory })
				.raw
		).toEqual([])
		const short = planCrafting(index, targets, {
			recipeChoice: {},
			gather: [],
			inventory: { ...inventory, smallmeat: 0 },
		})
		expect(short.raw).toHaveLength(1)
		expect(short.raw[0]?.qty).toBe(1)
		expect([
			'group:dst-hearty-meat',
			'group:dst-large-meat',
			'group:dst-meat',
		]).toContain(short.raw[0]?.item)
	})

	it('records the actual raw, cooked and dried ingredients used for grouped dishes', () => {
		const recipe = index.get('perogies')![0]!
		expect(
			craftChange(
				recipe,
				1,
				{
					bird_egg_cooked: 1,
					cookedmonstermeat: 1,
					kelp_dried: 1,
					berries_juicy_cooked: 1,
				},
				game.ingredientGroups
			)
		).toEqual({
			bird_egg_cooked: -1,
			cookedmonstermeat: -1,
			kelp_dried: -1,
			berries_juicy_cooked: -1,
			perogies: 1,
		})
	})

	it('expands shared materials, rounds wall batches, and subtracts owned intermediates', () => {
		const plan = planCrafting(
			index,
			[
				{ item: 'spear', qty: 2 },
				{ item: 'backpack', qty: 1 },
				{ item: 'wall_stone_item', qty: 7 },
				{ item: 'torch', qty: 3 },
				{ item: 'treasurechest', qty: 1 },
			],
			{
				recipeChoice: {},
				gather: [],
				inventory: { rope: 1, cutstone: 1, boards: 1 },
			}
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			cutgrass: 13,
			twigs: 14,
			flint: 2,
			rocks: 9,
			log: 8,
		})
	})

	it('preserves alternate products, character costs and reusable tools', () => {
		expect(game.recipes.find(({ id }) => id === 'woodie_boards')).toMatchObject(
			{
				output: { item: 'boards', qty: 1 },
				inputs: [{ item: 'log', qty: 3 }],
				stations: expect.arrayContaining([
					'Requires Lucy the Axe (not consumed)',
				]),
			}
		)
		expect(game.recipes.find(({ id }) => id === 'balloon')).toMatchObject({
			inputs: [{ item: 'stat:sanity', qty: 5 }],
			stations: ['Wes', "Requires Pile o' Balloons (not consumed)"],
		})
		expect(
			game.recipes.find(({ id }) => id === 'reviver')?.inputs
		).toContainEqual({
			item: 'stat:health',
			qty: 40,
		})
		const plan = planCrafting(index, [{ item: 'boards', qty: 2 }], {
			recipeChoice: { boards: 'woodie_boards' },
			gather: [],
			inventory: {},
		})
		expect(plan.raw).toEqual([{ item: 'log', qty: 6 }])
	})
})
