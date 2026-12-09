import type { PlanRequest } from '#domain/planning/request'
import type { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Effect, Layer } from 'effect'
import { Query } from 'effect/ui'
import { expect, it } from 'vitest'

import { GetPlanGraph } from '../../src/components/graphPlan.ts'
import { asGameId, itemId, recipeId } from '../ids.ts'

const base: GameData = {
	id: asGameId('test'),
	name: 'Test',
	source: { name: 'Test', url: 'https://example.com', license: 'CC0' },
	importedAt: '2026-12-01',
	items: {},
	recipes: [],
}

const graphOf = (
	game: GameData,
	request: Omit<PlanRequest, 'recipeChoice' | 'gather'>
) =>
	Effect.runPromise(
		GetPlanGraph.get({
			gameId: game.id,
			request: { recipeChoice: {}, gather: [], ...request },
		}).pipe(
			Effect.provide(
				GetPlanGraph.layer.pipe(
					Layer.provideMerge(GetPlan.layer),
					Layer.provideMerge(GetGame.toLayer(() => Effect.succeed(game))),
					Layer.merge(Query.layer())
				)
			)
		)
	)

/** The previewed items of one alternative option, by their own item IDs. */
const branch = (graph: Awaited<ReturnType<typeof graphOf>>, option: string) =>
	graph.nodes.filter((node) => node.alternative?.option === option)

/** Wax takes two of one fiber; Reed is made from Essence, a costed group. */
const fiberGame = (essenceCosts: Record<string, number>): GameData => ({
	...base,
	ingredientGroups: {
		[itemId('Any Fiber')]: {
			mode: 'oneKind',
			members: [itemId('Fiber'), itemId('Reed')],
		},
		[itemId('Essence')]: {
			mode: 'batches',
			costs: Object.fromEntries(
				Object.entries(essenceCosts).map(([amount, qty]) => [
					amount,
					[{ item: itemId('Dust'), qty }],
				])
			),
		},
	},
	recipes: [
		{
			id: recipeId('wax'),
			output: { item: itemId('Wax'), qty: 1 },
			inputs: [{ item: itemId('Any Fiber'), qty: 2 }],
			stations: [],
		},
		{
			id: recipeId('fiber'),
			output: { item: itemId('Fiber'), qty: 2 },
			inputs: [{ item: itemId('Ore'), qty: 1 }],
			stations: [],
		},
		{
			id: recipeId('reed'),
			output: { item: itemId('Reed'), qty: 2 },
			inputs: [{ item: itemId('Essence'), qty: 3 }],
			stations: [],
		},
	],
})

const waxWithFiber = {
	targets: [{ item: itemId('Wax'), qty: 1 }],
	ingredientChoice: { [itemId('Any Fiber')]: itemId('Fiber') },
	inventory: {},
}

it('leaves out an alternative recipe whose group cost is missing', async () => {
	// Control: with a cost for 3 Essence, Reed is previewed beside Fiber.
	const costed = await graphOf(fiberGame({ '3': 4 }), waxWithFiber)
	expect(
		branch(costed, 'Reed').map((node) => node.alternative?.item)
	).toContain('Reed')

	const graph = await graphOf(fiberGame({ '1': 4 }), waxWithFiber)
	expect(branch(graph, 'Reed')).toEqual([])
	// The selected plan still draws, through the chosen Fiber.
	expect(graph.nodes.map((node) => node.item)).toEqual(
		expect.arrayContaining(['Wax', 'Fiber', 'Ore'])
	)
})

it('gathers completed Flame levels in alternative previews', async () => {
	const game: GameData = {
		...base,
		ingredientGroups: {
			[itemId('Any Fuel')]: {
				mode: 'oneKind',
				members: [itemId('Coal'), itemId('Charcoal')],
			},
		},
		recipes: [
			{
				id: recipeId('torch'),
				output: { item: itemId('Torch'), qty: 1 },
				inputs: [{ item: itemId('Any Fuel'), qty: 2 }],
				stations: [],
			},
			{
				id: recipeId('coal'),
				output: { item: itemId('Coal'), qty: 1 },
				inputs: [{ item: itemId('Wood'), qty: 1 }],
				stations: [],
			},
			{
				id: recipeId('charcoal'),
				output: { item: itemId('Charcoal'), qty: 1 },
				inputs: [
					{ item: itemId('progress:flame:2'), qty: 1 },
					{ item: itemId('Wood'), qty: 2 },
				],
				stations: [],
			},
			{
				id: recipeId('flame-2'),
				output: { item: itemId('progress:flame:2'), qty: 1 },
				inputs: [{ item: itemId('Ore'), qty: 5 }],
				stations: [],
			},
		],
	}
	const graph = await graphOf(game, {
		targets: [{ item: itemId('Torch'), qty: 1 }],
		ingredientChoice: { [itemId('Any Fuel')]: itemId('Coal') },
		inventory: { [itemId('progress:flame:2')]: 1 },
	})
	const charcoal = branch(graph, 'Charcoal')
	const flame = charcoal.find(
		(node) => node.alternative?.item === 'progress:flame:2'
	)
	// Two Charcoal crafts need the Flame twice: one owned, and the level is
	// reached, so the preview gathers it rather than crafting another from Ore.
	expect(flame).toMatchObject({ needed: 2, fromInventory: 1, crafts: 0 })
	expect(flame?.recipe).toBeUndefined()
	expect(charcoal.map((node) => node.alternative?.item)).not.toContain('Ore')
})
