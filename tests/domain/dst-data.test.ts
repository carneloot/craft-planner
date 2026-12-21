import { craftChange } from '#domain/craft'
import { planCrafting as planCraftingResult } from '#domain/plan'
import { catalogOf } from '#domain/planning/catalog'
import { GameData } from '#domain/Recipe'
import { Schema, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import bundled from '../../public/games/dont-starve-together.json'
import { itemId, recipeId } from '../ids.ts'

const planCrafting = (...args: Parameters<typeof planCraftingResult>) =>
	Result.getOrThrow(planCraftingResult(...args))

const game = Schema.decodeUnknownSync(GameData)(bundled)
const catalog = catalogOf(game.recipes, game.ingredientGroups)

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
		expect(
			Object.entries(game.ingredientGroups ?? {})
				.filter(([, group]) => group.mode === 'units')
				.map(([id]) => id)
				.sort()
		).toEqual([
			'group:dst-berries',
			'group:dst-berries-or-ice',
			'group:dst-birchnut',
			'group:dst-compostables',
			'group:dst-egg',
			'group:dst-large-meat',
		])
		for (const [id, group] of Object.entries(game.ingredientGroups ?? {})) {
			expect(group.mode).not.toBe('batches')
			if (group.mode === 'batches') continue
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
		expect(cooking.length).toBeGreaterThanOrEqual(81)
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
		expect(catalog.recipes.get(itemId('voltgoatjelly'))?.[0]?.stations).toEqual(
			['Portable Crock Pot (ingredient groups)', 'Warly']
		)
		expect(catalog.recipes.get(itemId('meatballs'))?.[0]?.stations).toEqual([
			'Crock Pot (ingredient groups)',
		])
	})

	it('includes seasoning, sculptures, sewing, event dishes and level-specific tea trades', () => {
		expect(
			game.recipes.filter(({ id }) => id.startsWith('season:')).length
		).toBeGreaterThanOrEqual(316)
		expect(
			catalog.recipes.get(itemId('jellybean_spice_salt'))?.[0]
		).toMatchObject({
			output: { item: 'jellybean_spice_salt', qty: 1 },
			inputs: [
				{ item: 'jellybean', qty: 1 },
				{ item: 'spice_salt', qty: 1 },
			],
		})
		const sculptures = game.recipes.filter(({ id }) =>
			id.startsWith('chesspiece_')
		)
		expect(sculptures.length).toBeGreaterThanOrEqual(168)
		for (const material of ['marble', 'stone', 'moonglass']) {
			expect(
				sculptures.find(
					({ id }) => id === `chesspiece_pawn_builder:${material}`
				)
			).toMatchObject({
				output: { item: `chesspiece_pawn_${material}`, qty: 1 },
				inputs: [
					{ item: material === 'stone' ? 'cutstone' : material, qty: 1 },
					{ item: 'rocks', qty: 2 },
				],
			})
		}
		expect(
			game.recipes.filter(({ id }) => id.startsWith('sew:')).length
		).toBeGreaterThanOrEqual(9)
		expect(
			catalog.recipes.get(itemId('victorian_blueprint'))?.[0]?.inputs
		).toEqual([
			{ item: 'yotb_pattern_fragment_1', qty: 1 },
			{ item: 'yotb_pattern_fragment_2', qty: 1 },
			{ item: 'yotb_pattern_fragment_3', qty: 1 },
		])
		expect(
			game.recipes.filter(({ id }) => id.startsWith('wintercooking_')).length
		).toBeGreaterThanOrEqual(18)
		expect(
			game.recipes.find(({ id }) => id === 'wintercooking_roastturkey')
		).toMatchObject({
			output: { item: 'roastturkey', qty: 1 },
			stations: ["Masonry Oven (Winter's Feast)"],
		})
		const teas = catalog.recipes.get(itemId('hermitcrabtea_petals'))!
		expect(teas.map(({ inputs }) => inputs)).toEqual(
			[8, 6, 4].map((qty) => [
				{ item: 'messagebottleempty', qty: 1 },
				{ item: 'petals_dried', qty },
			])
		)
		expect(new Set(teas.map(({ stations }) => stations[0])).size).toBe(3)
		expect(teas.every(({ explicitOnly }) => explicitOnly)).toBe(true)
		// The tea shop teaches this tea at every level during Winter's Feast.
		expect(
			catalog.recipes.get(itemId('hermitcrabtea_wintersfeast'))?.[0]?.stations
		).toEqual(["Pearl tea shop (Winter's Feast)"])
	})

	it('keeps construction prerequisites and skips only stages already owned', () => {
		expect(
			game.recipes.filter(({ id }) => id.startsWith('construction:')).length
		).toBeGreaterThanOrEqual(14)
		const plan = planCrafting(
			catalog,
			[{ item: itemId('cotl_tabernacle_level3'), qty: 1 }],
			{
				recipeChoice: {},
				gather: [],
				inventory: { [itemId('cotl_tabernacle_level1')]: 1 },
			}
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			goldnugget: 10,
			rocks: 45,
			log: 2,
		})
		const skipped = planCrafting(
			catalog,
			[{ item: itemId('cotl_tabernacle_level3'), qty: 1 }],
			{
				recipeChoice: {},
				gather: [],
				inventory: { [itemId('cotl_tabernacle_level2')]: 1 },
			}
		)
		expect(
			Object.fromEntries(skipped.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			goldnugget: 10,
			rocks: 30,
			log: 1,
		})
		expect(
			catalog.recipes.get(itemId('multiplayer_portal_moonrock_constr'))?.[0]
				?.inputs
		).toEqual([
			{ item: 'multiplayer_portal', qty: 1 },
			{ item: 'multiplayer_portal_moonrock_constr_plans', qty: 1 },
		])
		expect(
			catalog.recipes.get(itemId('hermithotspring'))?.[0]?.inputs
		).toContainEqual({
			item: 'shovel',
			qty: 1,
		})
	})

	it('uses fixed bird, fermentation and compost yields with mixed owned ingredients', () => {
		expect(
			game.recipes.find(({ id }) => id === 'bird:monstermeat')
		).toMatchObject({
			output: { item: 'bird_egg', qty: 1 },
			explicitOnly: true,
			inputs: [{ item: 'monstermeat', qty: 1 }],
			stations: ['Birdcage (normal bird) (from Monster Meat)'],
		})
		expect(game.recipes.find(({ id }) => id === 'bird:carrot')?.output).toEqual(
			{ item: 'carrot_seeds', qty: 1 }
		)
		expect(
			catalog.recipes.get(itemId('soil_amender_fermented'))?.[0]?.inputs
		).toEqual([{ item: 'soil_amender', qty: 1 }])
		expect(
			craftChange(
				catalog.recipes.get(itemId('compost'))![0]!,
				4,
				{
					[itemId('cutgrass')]: 1,
					[itemId('twigs')]: 2,
					[itemId('petals')]: 1,
					[itemId('log')]: 1,
					[itemId('hambat')]: 1,
					[itemId('carrot_seeds')]: 1,
					[itemId('spoiled_food')]: 1,
				},
				game.ingredientGroups
			)
		).toEqual({
			cutgrass: -1,
			twigs: -2,
			petals: -1,
			log: -1,
			hambat: -1,
			carrot_seeds: -1,
			spoiled_food: -1,
			compost: 4,
		})
		expect(
			planCrafting(catalog, [{ item: itemId('compost'), qty: 1 }], {
				recipeChoice: {},
				gather: [],
				inventory: {},
			}).raw
		).toEqual([{ item: 'cave_banana', qty: 2 }])
	})

	it('groups Pig King offerings by verified gold yield and opts in before spending them', () => {
		const trades = game.recipes.filter(({ id }) => id.startsWith('pigking:'))
		expect(trades.length).toBeGreaterThanOrEqual(10)
		for (const [qty, member] of [
			[1, 'meat'],
			[2, 'manrabbit_tail'],
			[3, 'trinket_46'],
			[4, 'trinket_1'],
			[5, 'eel'],
			[6, 'trinket_2'],
			[7, 'trinket_9'],
			[8, 'cotl_trinket'],
			[9, 'trinket_26'],
			[15, 'vault_pillar_guard_piece_1'],
		] as const) {
			const group = `group:dst-pig-king-gold-${qty}`
			expect(trades.find((recipe) => recipe.output.qty === qty)).toMatchObject({
				explicitOnly: true,
				inputs: [{ item: qty === 9 ? member : group, qty: 1 }],
			})
			if (qty !== 9) {
				expect(game.ingredientGroups?.[itemId(group)]).toMatchObject({
					mode: 'oneKind',
					members: expect.arrayContaining([member]),
				})
			}
		}
		const members = trades.flatMap((recipe) => {
			const group = game.ingredientGroups?.[recipe.inputs[0]!.item]
			return group && group.mode !== 'batches'
				? group.members
				: [recipe.inputs[0]!.item]
		})
		for (const rejected of [
			'monstermeat',
			'cookedmonstermeat',
			'humanmeat',
			'barnacle',
			'froglegs',
		]) {
			expect(members).not.toContain(rejected)
		}
		const options = {
			recipeChoice: {},
			gather: [],
			inventory: { goldnugget: 1, trinket_2: 1 },
		}
		const targets = [{ item: itemId('goldnugget'), qty: 14 }]
		expect(planCrafting(catalog, targets, options).raw).toEqual([
			{ item: 'goldnugget', qty: 13 },
		])
		const group = 'group:dst-pig-king-gold-6'
		const recipe = trades.find(({ output }) => output.qty === 6)!
		const plan = planCrafting(catalog, targets, {
			...options,
			recipeChoice: { [itemId('goldnugget')]: recipe.id },
		})
		expect(plan.raw).toEqual([{ item: group, qty: 2 }])
		expect(plan.nodes.find(({ item }) => item === group)).toMatchObject({
			kind: 'group',
			inventoryUsed: [{ item: 'trinket_2', qty: 1 }],
		})
		expect(plan.nodes.find(({ item }) => item === 'goldnugget')).toMatchObject({
			crafts: 3,
			surplus: 5,
		})
		expect(
			craftChange(
				recipe,
				18,
				{ [itemId('trinket_2')]: 3 },
				game.ingredientGroups
			)
		).toEqual({
			trinket_2: -3,
			goldnugget: 18,
		})
	})

	it('uses mixed eligible Antlion offerings and pig food without accepting special rewards or raw nuts', () => {
		const antlion = catalog.recipes
			.get(itemId('townportaltalisman'))!
			.find(({ id }) => id.startsWith('antlion:'))!
		const pig = catalog.recipes
			.get(itemId('poop'))!
			.find(({ id }) => id.startsWith('feedpig:'))!
		for (const recipe of [antlion, pig]) {
			expect(recipe.explicitOnly).toBe(true)
			expect(
				planCrafting(catalog, [{ item: recipe.output.item, qty: 2 }], {
					recipeChoice: {},
					gather: [],
					inventory: {},
				}).raw
			).toEqual([{ item: recipe.output.item, qty: 2 }])
		}
		const offerings =
			game.ingredientGroups?.[itemId('group:dst-antlion-offerings')]
		expect(offerings).toMatchObject({
			mode: 'oneKind',
			members: expect.arrayContaining([
				'bird_egg',
				'trinket_1',
				'trinket_46',
				'vault_pillar_guard_piece_3',
			]),
		})
		if (offerings?.mode !== 'oneKind')
			throw new Error('Expected one-kind offerings')
		for (const rejected of [
			'antliontrinket',
			'cotl_trinket',
			'heatrock',
			'bird_egg_cooked',
			'rocks',
		]) {
			expect(offerings.members).not.toContain(rejected)
		}
		expect(
			craftChange(
				antlion,
				2,
				{ [itemId('bird_egg')]: 1, [itemId('trinket_1')]: 1 },
				game.ingredientGroups
			)
		).toEqual({
			bird_egg: -1,
			trinket_1: -1,
			townportaltalisman: 2,
		})
		expect(
			craftChange(
				pig,
				3,
				{
					[itemId('acorn')]: 4,
					[itemId('petals')]: 1,
					[itemId('carrot_cooked')]: 1,
					[itemId('durian')]: 1,
				},
				game.ingredientGroups
			)
		).toEqual({
			petals: -1,
			carrot_cooked: -1,
			durian: -1,
			poop: 3,
		})
		const plan = planCrafting(
			catalog,
			[{ item: itemId('townportaltalisman'), qty: 3 }],
			{
				recipeChoice: { [itemId('townportaltalisman')]: antlion.id },
				gather: [],
				inventory: {
					[itemId('townportaltalisman')]: 1,
					[itemId('bird_egg')]: 1,
					[itemId('trinket_1')]: 1,
				},
			}
		)
		expect(plan.raw).toEqual([])
		expect(
			plan.nodes.find(({ item }) => item === 'townportaltalisman')
		).toMatchObject({ kind: 'craft', crafts: 2 })
	})

	it('rounds cooking yields after stock and expands crafted cooking ingredients', () => {
		const plan = planCrafting(
			catalog,
			[
				{ item: itemId('jellybean'), qty: 7 },
				{ item: itemId('meatballs'), qty: 2 },
				{ item: itemId('dustmeringue'), qty: 2 },
			],
			{
				recipeChoice: {},
				gather: [],
				inventory: {
					[itemId('jellybean')]: 1,
					[itemId('refined_dust')]: 1,
					[itemId('monstermeat')]: 1,
					[itemId('ice')]: 1,
				},
			}
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			royal_jelly: 2,
			berries: 17,
			meat: 1,
			saltrock: 1,
			rocks: 2,
			nitre: 1,
		})
		const rounded = planCrafting(
			catalog,
			[{ item: itemId('jellybean'), qty: 7 }],
			{
				recipeChoice: {},
				gather: [],
				inventory: {},
			}
		)
		expect(
			Object.fromEntries(rounded.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({ royal_jelly: 3, berries: 9 })
	})

	it('shares mixed native stock across overlapping cooking groups without counting it twice', () => {
		const targets = [
			{ item: itemId('meatballs'), qty: 2 },
			{ item: itemId('baconeggs'), qty: 1 },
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
			planCrafting(catalog, targets, {
				recipeChoice: {},
				gather: [],
				inventory,
			}).raw
		).toEqual([])
		const short = planCrafting(catalog, targets, {
			recipeChoice: {},
			gather: [],
			inventory: { ...inventory, [itemId('smallmeat')]: 0 },
		})
		expect(short.raw).toEqual([{ item: 'meat', qty: 1 }])
	})

	it('includes one-for-one fire cooking and drying with distinct alternate sources', () => {
		const processing = game.recipes.filter(({ id }) => /^(cook|dry):/.test(id))
		expect(
			processing.filter(({ id }) => id.startsWith('cook:')).length
		).toBeGreaterThanOrEqual(93)
		expect(
			processing.filter(({ id }) => id.startsWith('dry:')).length
		).toBeGreaterThanOrEqual(21)
		for (const recipe of processing) {
			expect(recipe.output.qty).toBe(1)
			expect(recipe.inputs).toHaveLength(1)
			expect(recipe.inputs[0]?.qty).toBe(1)
			expect(recipe.stations.join(' ')).toMatch(
				recipe.id.startsWith('cook:')
					? /^Fire \(from .+\)$/
					: /^Drying Rack \(from .+\)$/
			)
		}
		for (const [id, product] of [
			['cook:meat', 'cookedmeat'],
			['cook:corn', 'corn_cooked'],
			['cook:bird_egg', 'bird_egg_cooked'],
			['cook:carrot_seeds', 'seeds_cooked'],
			['cook:oceanfish_small_5_inv', 'corn_cooked'],
			['cook:oceanfish_small_6_inv', 'plantmeat_cooked'],
			['cook:oceanfish_medium_8_inv', 'fishmeat_cooked'],
			['dry:batwing', 'smallmeat_dried'],
			['dry:fish', 'fishmeat_small_dried'],
			['dry:fishmeat', 'fishmeat_dried'],
			['dry:kelp', 'kelp_dried'],
			['dry:petals', 'petals_dried'],
		]) {
			expect(game.recipes.find((recipe) => recipe.id === id)?.output.item).toBe(
				product
			)
		}
		expect(
			catalog.recipes.get(itemId('smallmeat_dried'))?.map(({ id }) => id)
		).toEqual([
			'dry:smallmeat',
			'dry:drumstick',
			'dry:batwing',
			'dry:batnose',
			'dry:froglegs',
		])
		expect(
			catalog.recipes
				.get(itemId('smallmeat_dried'))
				?.map(({ stations }) => stations[0])
		).toEqual([
			'Drying Rack (from Morsel)',
			'Drying Rack (from Drumstick)',
			'Drying Rack (from Batilisk Wing)',
			'Drying Rack (from Naked Nostrils)',
			'Drying Rack (from Frog Legs)',
		])
		// Rabbit cooking depends on sanity, rather than having a fixed product.
		expect(game.recipes.some(({ id }) => id === 'cook:rabbit')).toBe(false)
	})

	it('expands processing chains after stock, honors alternate drying sources and gather overrides', () => {
		const targets = [
			{ item: itemId('meat_dried'), qty: 3 },
			{ item: itemId('cookedmeat'), qty: 2 },
			{ item: itemId('kelp_dried'), qty: 2 },
			{ item: itemId('smallmeat_dried'), qty: 5 },
		]
		const options = {
			recipeChoice: { smallmeat_dried: 'dry:froglegs' },
			gather: [],
			inventory: {
				meat_dried: 1,
				cookedmeat: 1,
				meat: 2,
				smallmeat_dried: 1,
				froglegs: 2,
			},
		}
		const plan = planCrafting(catalog, targets, options)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			meat: 1,
			kelp: 2,
			froglegs: 2,
		})
		expect(
			craftChange(
				catalog.recipes
					.get(itemId('smallmeat_dried'))!
					.find(({ id }) => id === 'dry:froglegs')!,
				2,
				{ [itemId('froglegs')]: 2 },
				game.ingredientGroups
			)
		).toEqual({ froglegs: -2, smallmeat_dried: 2 })
		const gathered = planCrafting(
			catalog,
			[{ item: itemId('kelp_dried'), qty: 3 }],
			{
				...options,
				gather: [itemId('kelp_dried')],
				inventory: { [itemId('kelp_dried')]: 1 },
			}
		)
		expect(gathered.raw).toEqual([{ item: 'kelp_dried', qty: 2 }])
		const meal = planCrafting(
			catalog,
			[{ item: itemId('meatballs'), qty: 2 }],
			{
				recipeChoice: {},
				gather: [],
				inventory: { [itemId('meat_dried')]: 1, [itemId('berries')]: 6 },
				ingredientChoice: {
					[itemId('group:dst-hearty-meat')]: itemId('meat_dried'),
				},
			}
		)
		expect(meal.raw).toEqual([{ item: 'meat', qty: 1 }])
		expect(meal.nodes.find(({ item }) => item === 'meat_dried')).toMatchObject({
			kind: 'craft',
			recipe: { id: 'dry:meat' },
		})
	})

	it('records the actual raw, cooked and dried ingredients used for grouped dishes', () => {
		const recipe = catalog.recipes.get(itemId('perogies'))![0]!
		expect(
			craftChange(
				recipe,
				1,
				{
					[itemId('bird_egg_cooked')]: 1,
					[itemId('cookedmonstermeat')]: 1,
					[itemId('kelp_dried')]: 1,
					[itemId('berries_juicy_cooked')]: 1,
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
			catalog,
			[
				{ item: itemId('spear'), qty: 2 },
				{ item: itemId('backpack'), qty: 1 },
				{ item: itemId('wall_stone_item'), qty: 7 },
				{ item: itemId('torch'), qty: 3 },
				{ item: itemId('treasurechest'), qty: 1 },
			],
			{
				recipeChoice: {},
				gather: [],
				inventory: {
					[itemId('rope')]: 1,
					[itemId('cutstone')]: 1,
					[itemId('boards')]: 1,
				},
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
		const plan = planCrafting(catalog, [{ item: itemId('boards'), qty: 2 }], {
			recipeChoice: { [itemId('boards')]: recipeId('woodie_boards') },
			gather: [],
			inventory: {},
		})
		expect(plan.raw).toEqual([{ item: 'log', qty: 6 }])
	})
})
