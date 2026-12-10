import { planCrafting } from '#domain/plan'
import { catalogOf } from '#domain/planning/catalog'
import { GameData } from '#domain/Recipe'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import bundled from '../../public/games/grounded.json'
import { itemId, recipeId } from '../ids.ts'

const game = Schema.decodeUnknownSync(GameData)(bundled)
const catalog = catalogOf(game.recipes)
const options = { inventory: {}, gather: [], recipeChoice: {} }

describe('bundled Grounded recipes', () => {
	it('contains named positive stacks, distinct recipes, and no removed content', () => {
		expect(game.id).toBe('grounded')
		expect(game.recipes.length).toBeGreaterThan(700)
		expect(new Set(game.recipes.map(({ id }) => id)).size).toBe(
			game.recipes.length
		)
		for (const recipe of game.recipes) {
			expect(recipe.stations.length).toBeGreaterThan(0)
			expect(recipe.inputs.length).toBeGreaterThan(0)
			for (const stack of [recipe.output, ...recipe.inputs]) {
				expect(game.items[stack.item]?.name.trim()).toBeTruthy()
				expect(Number.isSafeInteger(stack.qty) && stack.qty > 0).toBe(true)
				expect(stack.item).not.toMatch(/\(Old\)|G2$/)
			}
		}
		for (const removed of [
			'Armor Glue',
			'Super Armor Glue',
			'Harpoon Gun',
			'Strider Skates',
		]) {
			expect(game.items).not.toHaveProperty(`wiki:${removed}`)
		}
		expect(
			catalog.recipes
				.get(itemId('wiki:Mite Fuzz'))
				?.every((recipe) => recipe.explicitOnly)
		).toBe(true)
		// The source's second, shadowed entry uses an obsolete Oven recipe.
		expect(
			catalog.recipes
				.get(itemId('wiki:Termite Delight'))
				?.filter((recipe) => !recipe.explicitOnly)
		).toMatchObject([
			{
				stations: ['Cookery'],
				inputs: [
					{ item: 'wiki:Termite Part', qty: 5 },
					{ item: 'wiki:Dust Mite Fuzz', qty: 1 },
					{ item: 'wiki:Tough Gunk', qty: 1 },
				],
			},
		])
	})

	it('shares rope demand, subtracts owned intermediates, and supports spinning', () => {
		const targets = [
			{ item: itemId('wiki:Pebblet Axe'), qty: 2 },
			{ item: itemId('wiki:Pebblet Hammer'), qty: 1 },
		]
		const inventory = {
			[itemId('wiki:Crude Rope')]: 1,
			[itemId('wiki:Plant Fiber')]: 1,
		}
		const ordinary = Result.getOrThrow(
			planCrafting(catalog, targets, { ...options, inventory })
		)
		expect(
			Object.fromEntries(ordinary.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			'wiki:Sprig': 9,
			'wiki:Pebblet': 8,
			'wiki:Plant Fiber': 5,
		})
		const spun = Result.getOrThrow(
			planCrafting(catalog, targets, {
				...options,
				inventory,
				recipeChoice: {
					[itemId('wiki:Crude Rope')]: recipeId('wiki:Crude Rope Alt'),
				},
			})
		)
		expect(
			Object.fromEntries(spun.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			'wiki:Sprig': 9,
			'wiki:Pebblet': 8,
			'wiki:Plant Fiber': 1,
		})
		expect(
			spun.nodes.find(({ item }) => item === 'wiki:Crude Rope')
		).toMatchObject({
			recipe: { stations: ['Spinning Wheel'] },
		})
	})

	it('rounds building and ammunition batches using actual output yields', () => {
		const plan = Result.getOrThrow(
			planCrafting(
				catalog,
				[
					{ item: itemId('wiki:Mushroom Wall'), qty: 3 },
					{ item: itemId('wiki:Arrow'), qty: 11 },
				],
				{
					...options,
					inventory: {
						[itemId('wiki:Mushroom Brick')]: 3,
						[itemId('wiki:Mushroom Slurry')]: 5,
					},
				}
			)
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			'wiki:Mushroom Chunk': 2,
			'wiki:Mite Fuzz': 4,
			'wiki:Thistle Needle': 10,
		})
		expect(
			plan.nodes.find(({ item }) => item === 'wiki:Mushroom Brick')
		).toMatchObject({
			crafts: 3,
			surplus: 3,
			recipe: { output: { qty: 4 } },
		})
		expect(plan.nodes.find(({ item }) => item === 'wiki:Arrow')).toMatchObject({
			crafts: 2,
			surplus: 9,
			recipe: { output: { qty: 10 } },
		})
	})

	it('keeps all smoothie strengths separate and charges their bases', () => {
		const smoothies = game.recipes.filter(({ stations }) =>
			stations.includes('Smoothie Station')
		)
		expect(smoothies).toHaveLength(39)
		for (const [prefix, base] of [
			['', 'Grub Sludge'],
			['Beefy ', 'Muscle Sprout'],
			['Sticky ', 'Gum Nugget'],
		]) {
			const recipe = catalog.recipes.get(
				itemId(`wiki:${prefix}Green Machine`)
			)![0]!
			expect(recipe.inputs).toEqual([
				{ item: 'wiki:Lilypad Wax', qty: 1 },
				{ item: 'wiki:Sprig', qty: 1 },
				{ item: 'wiki:Clover Leaf', qty: 1 },
				{ item: `wiki:${base}`, qty: 1 },
			])
		}
		for (const recipe of smoothies) {
			expect(
				recipe.inputs.filter(({ item }) =>
					[
						'wiki:Grub Sludge',
						'wiki:Muscle Sprout',
						'wiki:Gum Nugget',
					].includes(item)
				)
			).toHaveLength(1)
		}
	})

	it('charges each Smithing level and keeps the chosen weapon or armor path', () => {
		for (const [equipment, path, earlyMaterial, lateMaterial, quantities] of [
			['Pebblet Axe', 'Mighty', 'Mighty Glob', 'Mighty Jewel', [5, 10, 5, 10]],
			['Pebblet Axe', 'Fresh', 'Mint Glob', 'Mint Jewel', [5, 10, 5, 10]],
			['Pebblet Axe', 'Salty', 'Salt Glob', 'Salty Jewel', [5, 10, 5, 10]],
			['Pebblet Axe', 'Sour', 'Sour Glob', 'Sour Jewel', [5, 10, 5, 10]],
			['Pebblet Axe', 'Spicy', 'Spicy Glob', 'Spicy Jewel', [5, 10, 5, 10]],
			[
				'Ladybug Faceplate',
				'Bulky',
				'Sturdy Plating',
				'Supreme Plating',
				[2, 4, 2, 4],
			],
			[
				'Ladybug Faceplate',
				'Sleek',
				'Sturdy Plating',
				'Supreme Plating',
				[2, 4, 2, 4],
			],
		] as const) {
			for (let level = 6; level <= 9; level++) {
				const output = `wiki:${equipment} (${path} +${level})`
				expect(catalog.recipes.get(itemId(output))).toMatchObject([
					{
						output: { item: output, qty: 1 },
						inputs: [
							{
								item: `wiki:${equipment} (${level === 6 ? '' : `${path} `}+${level - 1})`,
								qty: 1,
							},
							{
								item: `wiki:${level < 8 ? earlyMaterial : lateMaterial}`,
								qty: quantities[level - 6],
							},
						],
						stations: ['Smithing Station'],
					},
				])
			}
		}
	})

	it('continues weapon and armor paths through Yoking level 15', () => {
		for (const [equipment, path] of [
			['Pebblet Axe', 'Fresh'],
			['Ladybug Faceplate', 'Sleek'],
		]) {
			for (let level = 10; level <= 15; level++) {
				expect(
					catalog.recipes.get(itemId(`wiki:${equipment} (${path} +${level})`))
				).toMatchObject([
					{
						inputs: [
							{ item: `wiki:${equipment} (${path} +${level - 1})`, qty: 1 },
							{ item: 'wiki:Fusion Crystal', qty: (level - 9) * 5 },
						],
						stations: ['Yoking Station'],
					},
				])
			}
			expect(game.items).not.toHaveProperty(`wiki:${equipment} (${path} +16)`)
		}
		const plan = Result.getOrThrow(
			planCrafting(
				catalog,
				[
					{ item: itemId('wiki:Pebblet Axe (Fresh +15)'), qty: 1 },
					{ item: itemId('wiki:Ladybug Faceplate (Sleek +15)'), qty: 1 },
				],
				{
					...options,
					inventory: {
						[itemId('wiki:Pebblet Axe (Fresh +9)')]: 1,
						[itemId('wiki:Pebblet Axe (Mighty +14)')]: 1,
						[itemId('wiki:Ladybug Faceplate (Sleek +10)')]: 1,
					},
					gather: [itemId('wiki:Fusion Crystal')],
				}
			)
		)
		expect(plan.raw).toEqual([{ item: 'wiki:Fusion Crystal', qty: 205 }])
	})

	it('subtracts owned upgrade levels without treating another branch as interchangeable', () => {
		const plan = Result.getOrThrow(
			planCrafting(
				catalog,
				[
					{ item: itemId('wiki:Pebblet Axe (Fresh +9)'), qty: 1 },
					{ item: itemId('wiki:Ladybug Faceplate (Sleek +8)'), qty: 1 },
				],
				{
					...options,
					inventory: {
						[itemId('wiki:Pebblet Axe (+4)')]: 1,
						[itemId('wiki:Pebblet Axe (Mighty +8)')]: 1,
						[itemId('wiki:Ladybug Faceplate (+5)')]: 1,
					},
					gather: [
						'Brittle Whetstone',
						'Mint Glob',
						'Mint Jewel',
						'Sturdy Plating',
						'Supreme Plating',
					].map((name) => itemId(`wiki:${name}`)),
				}
			)
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			'wiki:Brittle Whetstone': 10,
			'wiki:Mint Glob': 15,
			'wiki:Mint Jewel': 15,
			'wiki:Sturdy Plating': 6,
			'wiki:Supreme Plating': 2,
		})
		const fromScratch = Result.getOrThrow(
			planCrafting(
				catalog,
				[
					{ item: itemId('wiki:Pebblet Axe (+5)'), qty: 1 },
					{ item: itemId('wiki:Ladybug Faceplate (+5)'), qty: 1 },
				],
				{
					...options,
					inventory: {
						[itemId('wiki:Pebblet Axe')]: 1,
						[itemId('wiki:Ladybug Faceplate')]: 1,
					},
					gather: [
						itemId('wiki:Brittle Whetstone'),
						itemId('wiki:Brittle Plating'),
					],
				}
			)
		)
		expect(
			Object.fromEntries(fromScratch.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			'wiki:Brittle Whetstone': 30,
			'wiki:Brittle Plating': 15,
		})
	})

	it('offers only legal upgrade paths and leaves non-upgradable equipment alone', () => {
		for (const name of [
			'Sprig Bow',
			'Mint Staff',
			'Mint Mace',
			'Acorn Shovel',
			'Repair Tool',
			'Pinch Whacker',
			'Prod Smacker',
			'Rotten Larva Blade',
			'Infused Bow',
			'Infused Crossbow',
			'Infused Blaster',
		]) {
			expect(catalog.recipes.has(itemId(`wiki:${name} (Mighty +9)`))).toBe(true)
			for (const path of ['Fresh', 'Salty', 'Sour', 'Spicy'])
				expect(game.items).not.toHaveProperty(`wiki:${name} (${path} +6)`)
		}
		for (const name of ['Infused Axe', "BURG.L's Old Flipper"])
			for (const path of ['Mighty', 'Fresh', 'Salty', 'Sour', 'Spicy'])
				expect(catalog.recipes.has(itemId(`wiki:${name} (${path} +9)`))).toBe(
					true
				)
		for (const name of ['Rotten Bee Face Mask', 'Crusty Roly Poly Helmet']) {
			expect(catalog.recipes.has(itemId(`wiki:${name} (Bulky +9)`))).toBe(true)
			expect(game.items).not.toHaveProperty(`wiki:${name} (Sleek +6)`)
		}
		for (const name of [
			'Weevil Shield',
			'Torch',
			'Slime Lantern',
			'Arrow',
			'Bratburst',
			'Aphid',
			'Acorn Plate',
		])
			expect(game.items).not.toHaveProperty(`wiki:${name} (+1)`)
	})

	it('crafts BURG.L recipe upgrades from materials, including upgraded Fin Flops', () => {
		const plan = Result.getOrThrow(
			planCrafting(
				catalog,
				[
					{ item: itemId('wiki:Canteen+'), qty: 2 },
					{ item: itemId('wiki:Torch+'), qty: 1 },
					{ item: itemId('wiki:Slime Lantern+'), qty: 1 },
					{ item: itemId('wiki:Fin Flops+ (Sleek +6)'), qty: 1 },
				],
				{
					...options,
					gather: [
						itemId('wiki:Brittle Plating'),
						itemId('wiki:Sturdy Plating'),
					],
				}
			)
		)
		expect(
			Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))
		).toEqual({
			'wiki:Grub Hide': 6,
			'wiki:Plant Fiber': 18,
			'wiki:Sprig': 2,
			'wiki:Sap': 1,
			'wiki:Dry Grass Chunk': 3,
			'wiki:Slime Mold Stalk': 4,
			'wiki:Eelgrass Strand': 6,
			'wiki:Lilypad Wax': 6,
			'wiki:Water Boatman Fin': 4,
			'wiki:Brittle Plating': 15,
			'wiki:Sturdy Plating': 2,
		})
	})

	it('keeps cultivation optional and charges seeds for minimum harvest batches', () => {
		for (const [seed, product, qty] of [
			['Clover Leaf', 'Clover Leaf', 12],
			['Plant Fiber', 'Plant Fiber', 4],
			['Sprig', 'Sprig', 4],
			['Grass Seeds', 'Grass Plank', 12],
			['Grass Seeds', 'Plant Fiber', 12],
			['Mushroom', 'Mushroom', 16],
			['Muscle Sprout', 'Muscle Sprout', 2],
			['Mushroom Chunk', 'Mushroom Chunk', 3],
			['Toadstool Chunk', 'Toadstool Chunk', 3],
		] as const) {
			expect(
				game.recipes.find(({ id }) => id === `wiki:garden:${seed}:${product}`)
			).toMatchObject({
				output: { item: `wiki:${product}`, qty },
				inputs: [{ item: `wiki:${seed}`, qty: 1 }],
				explicitOnly: true,
				stations: expect.arrayContaining([
					'Garden Patch',
					'Unfertilized minimum harvest',
				]),
			})
		}
		const targets = [{ item: itemId('wiki:Clover Leaf'), qty: 13 }]
		expect(
			Result.getOrThrow(planCrafting(catalog, targets, options)).raw
		).toEqual([{ item: 'wiki:Clover Leaf', qty: 13 }])
		const cultivated = Result.getOrThrow(
			planCrafting(catalog, targets, {
				...options,
				recipeChoice: {
					[itemId('wiki:Clover Leaf')]: recipeId(
						'wiki:garden:Clover Leaf:Clover Leaf'
					),
				},
			})
		)
		expect(cultivated.raw).toEqual([{ item: 'wiki:Clover Leaf', qty: 2 }])
		expect(cultivated.nodes[0]).toMatchObject({ crafts: 2, surplus: 11 })
	})

	it('duplicates only when selected and labels the retained source requirement', () => {
		for (const [name, cost] of [
			['Plant Fiber', 50],
			['Sap', 150],
			['Muscle Sprout', 500],
			['Berry Leather', 800],
			['Repair Glue', 1000],
			['DeDuper Jelly', 10000],
			['Fusion Crystal', 20000],
			['Perfect Toast', 4500],
			["Beefy Worker's Comp", 1000],
		] as const)
			expect(
				game.recipes.find(({ id }) => id === `wiki:duplicate:${name}`)
			).toMatchObject({
				output: { item: `wiki:${name}`, qty: 1 },
				inputs: [{ item: 'wiki:Raw Science', qty: cost }],
				stations: ['Super Duper', 'Requires existing source item (retained)'],
				explicitOnly: true,
			})
		const duplicated = Result.getOrThrow(
			planCrafting(catalog, [{ item: itemId('wiki:Plant Fiber'), qty: 3 }], {
				...options,
				inventory: { [itemId('wiki:Plant Fiber')]: 1 },
				recipeChoice: {
					[itemId('wiki:Plant Fiber')]: recipeId('wiki:duplicate:Plant Fiber'),
				},
			})
		)
		expect(duplicated.raw).toEqual([{ item: 'wiki:Raw Science', qty: 100 }])
		for (const removed of [
			'Acorn Shovel+',
			'Armor Glue',
			'Acorn Armor',
			'UNKNOWN',
		])
			expect(
				game.recipes.some(({ id }) => id === `wiki:duplicate:${removed}`)
			).toBe(false)
	})

	it('recycles individual badges and charms without substituting a different one', () => {
		for (const category of ['Ominent Badge', 'BURG.L Charm'])
			expect(game.items).not.toHaveProperty(`wiki:${category}`)
		const recycled = Result.getOrThrow(
			planCrafting(catalog, [{ item: itemId('wiki:DeDuper Jelly'), qty: 5 }], {
				...options,
				inventory: {
					[itemId('wiki:Biomedical Badge')]: 1,
					[itemId('wiki:Intern Badge')]: 3,
				},
				recipeChoice: {
					[itemId('wiki:DeDuper Jelly')]: recipeId(
						'wiki:DeDuper Jelly (Biomedical Badge)'
					),
				},
			})
		)
		expect(recycled.raw).toEqual([{ item: 'wiki:Biomedical Badge', qty: 2 }])
		expect(
			game.recipes.find(
				({ id }) => id === 'wiki:DeDuper Jelly (BURG.L Charm: Pond)'
			)
		).toMatchObject({
			output: { item: 'wiki:DeDuper Jelly', qty: 2 },
			inputs: [{ item: 'wiki:BURG.L Charm: Pond', qty: 1 }],
		})
	})

	it('requires opting into de-duplication instead of destroying valuables by default', () => {
		const targets = [{ item: itemId('wiki:DeDuper Jelly'), qty: 7 }]
		expect(
			Result.getOrThrow(planCrafting(catalog, targets, options)).raw
		).toEqual([{ item: 'wiki:DeDuper Jelly', qty: 7 }])
		const selected = Result.getOrThrow(
			planCrafting(catalog, targets, {
				...options,
				recipeChoice: {
					[itemId('wiki:DeDuper Jelly')]: recipeId('wiki:DeDuper Jelly (Cone)'),
				},
			})
		)
		expect(selected.raw).toEqual([{ item: 'wiki:Science Cone', qty: 2 }])
	})
})
