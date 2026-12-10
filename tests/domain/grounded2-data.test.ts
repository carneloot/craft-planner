import { planCrafting } from '#domain/plan'
import { catalogOf } from '#domain/planning/catalog'
import { GameData } from '#domain/Recipe'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import bundled from '../../public/games/grounded-2.json'
import { itemId } from '../ids.ts'

const game = Schema.decodeUnknownSync(GameData)(bundled)
const catalog = catalogOf(game.recipes)
const options = { inventory: {}, gather: [], recipeChoice: {} }
const rawOf = (plan: { raw: readonly { item: string; qty: number }[] }) =>
	Object.fromEntries(plan.raw.map(({ item, qty }) => [item, qty]))

describe('bundled Grounded 2 recipes', () => {
	it('contains named positive stacks and distinct recipes', () => {
		expect(game.id).toBe('grounded-2')
		expect(game.recipes.length).toBeGreaterThan(2000)
		expect(new Set(game.recipes.map(({ id }) => id)).size).toBe(
			game.recipes.length
		)
		for (const recipe of game.recipes) {
			expect(recipe.stations.length).toBeGreaterThan(0)
			expect(recipe.inputs.length).toBeGreaterThan(0)
			for (const stack of [recipe.output, ...recipe.inputs]) {
				expect(game.items[stack.item]?.name).toMatch(/^\S(.*\S)?$/)
				expect(game.items[stack.item]?.name).not.toMatch(/\s{2}/)
				expect(Number.isSafeInteger(stack.qty) && stack.qty > 0).toBe(true)
			}
		}
	})

	it('repairs the source typos instead of dropping ingredients', () => {
		expect(catalog.recipes.get(itemId('wiki:Discord'))?.[0]?.inputs).toEqual([
			{ item: 'wiki:Cricket Lute Bow', qty: 1 },
			{ item: 'wiki:Fabulous Femur', qty: 1 },
			{ item: 'wiki:Gloom Sap', qty: 3 },
			{ item: 'wiki:O.R.C. Receiver', qty: 2 },
		])
		expect(
			catalog.recipes.get(itemId('wiki:Astonishing Acid'))?.[0]?.inputs
		).toContainEqual({ item: 'wiki:Larva Spike', qty: 2 })
		// Both roofs keep their own costs rather than one shadowing the other.
		expect(
			catalog.recipes.get(itemId('wiki:Feather Quarter Flat Roof'))
		).toHaveLength(1)
		expect(
			catalog.recipes.get(itemId('wiki:Feather Flat Triangle Roof'))?.[0]
				?.inputs
		).toContainEqual({ item: 'wiki:Crow Feather Piece', qty: 2 })
	})

	it('gives each Omni-tool tier its own item and reads thousands of Raw Science', () => {
		expect(
			catalog.recipes.get(itemId('wiki:Omni-Wrench (Tier 2)'))?.[0]?.inputs
		).toContainEqual({ item: 'wiki:Raw Science', qty: 2500 })
		expect(
			catalog.recipes
				.get(itemId('wiki:Omni-Axe (Tier 4)'))?.[0]
				?.inputs.map(({ item }) => item)
		).not.toContain('wiki:Omni-Axe (Tier 3)')
		expect(game.items).not.toHaveProperty('wiki:Omni-Axe')
	})

	it('keeps all four smoothie bases separate', () => {
		for (const [prefix, base] of [
			['', 'Grub Sludge'],
			['Chunky ', 'Chocolate Chunk'],
			['Sticky ', 'Gum Nugget'],
			['Beefy ', "Pumpin' Seed"],
		]) {
			expect(
				catalog.recipes.get(itemId(`wiki:${prefix}Mintito`))?.[0]?.inputs
			).toEqual([
				{ item: 'wiki:Mint Shard', qty: 1 },
				{ item: 'wiki:Ice Splinter', qty: 1 },
				{ item: 'wiki:Nectar', qty: 1 },
				{ item: `wiki:${base}`, qty: 1 },
			])
		}
	})

	it('gathers Plant Fiber unless grinding is chosen', () => {
		expect(
			catalog.recipes
				.get(itemId('wiki:Plant Fiber'))
				?.every((recipe) => recipe.explicitOnly)
		).toBe(true)
	})

	it('charges the Smithing levels from owned equipment and keeps paths apart', () => {
		const plan = Result.getOrThrow(
			planCrafting(
				catalog,
				[
					{ item: itemId('wiki:Mantis Blade (Fresh +5)'), qty: 1 },
					{ item: itemId('wiki:Acorn Plate (Sleek +4)'), qty: 1 },
				],
				{
					...options,
					inventory: {
						[itemId('wiki:Mantis Blade (+2)')]: 1,
						// Another path's level must not count toward Fresh.
						[itemId('wiki:Mantis Blade (Spicy +4)')]: 1,
						[itemId('wiki:Acorn Plate (+3)')]: 1,
					},
					gather: [
						itemId('wiki:Brittle Whetstone'),
						itemId('wiki:Mint Glob'),
						itemId('wiki:Sturdy Plating'),
					],
				}
			)
		)
		expect(rawOf(plan)).toEqual({
			'wiki:Brittle Whetstone': 15,
			'wiki:Mint Glob': 15,
			'wiki:Sturdy Plating': 2,
		})
		// Bows take only the Mighty path.
		expect(game.items).toHaveProperty('wiki:Sprig Bow (Mighty +5)')
		expect(game.items).not.toHaveProperty('wiki:Sprig Bow (Fresh +4)')
		// Staves take elemental paths unless they already carry an element.
		expect(game.items).toHaveProperty('wiki:Cane-tipede (Sour +5)')
		expect(game.items).not.toHaveProperty('wiki:Glacial Sting (Fresh +4)')
		expect(game.items).not.toHaveProperty('wiki:Mantis Blade (Fresh +6)')
	})
})
