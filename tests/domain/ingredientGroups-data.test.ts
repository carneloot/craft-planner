import { GameData } from '#domain/Recipe'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import bundled from '../../public/games/enshrouded.json'
import {
	wikiIngredientGroups,
	wikiIngredientGroupsUnresolved,
} from '../../scripts/enshrouded-item-mapping.ts'
import { itemId } from '../ids.ts'

const game = Schema.decodeUnknownSync(GameData)(bundled)

describe('bundled Enshrouded ingredient groups', () => {
	it('includes the verified unit alternatives for Piscine Ivory Dust', () => {
		expect(game.ingredientGroups?.[itemId('group:any-fish-parts')]).toEqual({
			mode: 'oneKind',
			members: [itemId('2352305513'), itemId('2244383765')], // Fish Teeth, Fish Bones
		})
		expect(
			game.recipes.find((recipe) => recipe.id === 'Piscine Ivory Dust1')
		).toMatchObject({ inputs: [{ item: 'group:any-fish-parts', qty: 1 }] })
	})

	it('accounts for all groups with 17 one-kind groups and four batch groups', () => {
		const groups = new Set(
			game.recipes.flatMap((recipe) =>
				recipe.inputs
					.map((input) => input.item)
					.filter((item) => item.startsWith('group:'))
			)
		)
		const definitions = Object.values(game.ingredientGroups ?? {})
		expect(groups.size).toBe(22)
		expect(
			definitions.filter((group) => group.mode === 'oneKind')
		).toHaveLength(17)
		expect(
			definitions.filter((group) => group.mode === 'batches')
		).toHaveLength(4)
		expect(Object.keys(game.ingredientGroups ?? {}).sort()).toEqual(
			Object.keys(wikiIngredientGroups).sort()
		)
		expect(Object.keys(wikiIngredientGroupsUnresolved)).toEqual([
			'group:any-trophy-fish',
		])
		for (const group of groups) {
			if (wikiIngredientGroupsUnresolved[group])
				expect(game.ingredientGroups?.[group]).toBeUndefined()
			else expect(game.ingredientGroups?.[group]).toBeDefined()
		}
	})

	it('owns exactly five verified batch cost tables with native item identities', () => {
		expect(game.ingredientGroups?.[itemId('group:any-critter-parts')]).toEqual({
			mode: 'batches',
			costs: {
				'3': [
					{ item: itemId('3264892278'), qty: 8 },
					{ item: itemId('1611805749'), qty: 3 },
				],
			},
		})
		expect(game.ingredientGroups?.[itemId('group:any-gold-source')]).toEqual({
			mode: 'batches',
			costs: {
				'20': [
					{ item: itemId('2715107589'), qty: 20 },
					{ item: itemId('2141541288'), qty: 16 },
				],
			},
		})
		expect(game.ingredientGroups?.[itemId('group:any-venom')]).toEqual({
			mode: 'batches',
			costs: {
				'2': [
					{ item: itemId('2632607216'), qty: 4 },
					{ item: itemId('3610183331'), qty: 2 },
				],
			},
		})
		const ids = [
			'1782638906',
			'1323406480',
			'3928746815',
			'3561488499',
			'3844432901',
			'417655603',
			'2135602472',
		]
		expect(
			game.ingredientGroups?.[itemId('group:any-archaic-essence')]
		).toEqual({
			mode: 'batches',
			costs: {
				'1': [5, 4, 4, 3, 3, 2, 1].map((qty, index) => ({
					item: ids[index],
					qty,
				})),
				'2': [9, 8, 7, 6, 5, 4, 2].map((qty, index) => ({
					item: ids[index],
					qty,
				})),
			},
		})
	})

	it('resolves all 12 batch inputs by required quantity for one recipe batch', () => {
		const expected: Record<string, { required: number; quantities: number[] }> =
			{
				'Chitin Powder1': { required: 3, quantities: [8, 3] },
				'Gold Bars1': { required: 20, quantities: [20, 16] },
				'Poisoned Celestium Arrow1': { required: 2, quantities: [4, 2] },
				Goalpost1: { required: 1, quantities: [5, 4, 4, 3, 3, 2, 1] },
				'Lever With Indicator1': {
					required: 1,
					quantities: [5, 4, 4, 3, 3, 2, 1],
				},
				Light1: { required: 1, quantities: [5, 4, 4, 3, 3, 2, 1] },
				'Lightning Trap1': { required: 1, quantities: [5, 4, 4, 3, 3, 2, 1] },
				'Shootable Button1': { required: 1, quantities: [5, 4, 4, 3, 3, 2, 1] },
				'Sparkworks Switchbox1': {
					required: 1,
					quantities: [5, 4, 4, 3, 3, 2, 1],
				},
				'Sparkworks Tool1': { required: 1, quantities: [5, 4, 4, 3, 3, 2, 1] },
				'Sparkworks Workbench1': {
					required: 2,
					quantities: [9, 8, 7, 6, 5, 4, 2],
				},
				'Switch Button1': { required: 1, quantities: [5, 4, 4, 3, 3, 2, 1] },
			}
		const resolved: string[] = []
		for (const recipe of game.recipes)
			for (const input of recipe.inputs) {
				const group = game.ingredientGroups?.[input.item]
				if (group?.mode !== 'batches') continue
				expect(input.qty).toBe(expected[recipe.id]?.required)
				expect(group.costs[String(input.qty)]?.map(({ qty }) => qty)).toEqual(
					expected[recipe.id]?.quantities
				)
				resolved.push(recipe.id)
			}
		expect(resolved.sort()).toEqual(Object.keys(expected).sort())
		// Two Goalpost batches must not select the table for one Workbench batch.
		const essence = game.ingredientGroups?.[itemId('group:any-archaic-essence')]
		if (essence?.mode !== 'batches')
			throw new Error('Missing essence batch group')
		expect(essence.costs['1']?.[0]?.qty).toBe(5)
		expect(essence.costs['2']?.[0]?.qty).toBe(9)
	})

	it('stores plain input stacks and derives batch membership only from costs', () => {
		for (const recipe of bundled.recipes)
			for (const input of recipe.inputs) {
				expect(Object.keys(input).sort()).toEqual(['item', 'qty'])
			}
		for (const [id, group] of Object.entries(game.ingredientGroups ?? {})) {
			expect(game.items[itemId(id)]).toBeDefined()
			if (group.mode === 'batches') {
				expect(Object.keys(group).sort()).toEqual(['costs', 'mode'])
				for (const key of Object.keys(group.costs)) {
					expect(key).toMatch(/^[1-9]\d*$/)
					expect(Number.isSafeInteger(Number(key))).toBe(true)
				}
			}
			const tables =
				group.mode !== 'batches'
					? [group.members.map((item) => ({ item, qty: 1 }))]
					: Object.values(group.costs)
			for (const table of tables) {
				expect(table.length).toBeGreaterThan(0)
				expect(new Set(table.map(({ item }) => item)).size).toBe(table.length)
				for (const { item, qty } of table) {
					expect(item).toMatch(/^\d+$/)
					expect(game.items[item]).toBeDefined()
					expect(Number.isSafeInteger(qty) && qty > 0).toBe(true)
				}
			}
		}
		const sand = game.ingredientGroups?.[itemId('group:any-sand')]
		if (sand?.mode !== 'oneKind') throw new Error('Missing one-kind sand group')
		expect(sand.members).toContain('2493843175')
		expect(sand.members).not.toContain('4113393955')
	})
})
