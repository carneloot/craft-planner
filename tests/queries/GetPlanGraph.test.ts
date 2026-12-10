import type { PlanRequest } from '#domain/planning/request'
import { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Effect, Layer, Schema } from 'effect'
import { Query } from 'effect/ui'
import { expect, it } from 'vitest'

import groundedData from '../../public/games/grounded.json'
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

const grounded = Schema.decodeUnknownSync(GameData)(groundedData)
const groundedItem = (name: string) => itemId(`wiki:${name}`)

it('folds upgrade chains and sums shared material connections after owned levels', async () => {
	const scythe = groundedItem('Scythe of Blossoms (Fresh +12)')
	const axe = groundedItem('Pebblet Axe (Fresh +12)')
	const graph = await graphOf(grounded, {
		targets: [
			{ item: scythe, qty: 1 },
			{ item: axe, qty: 1 },
		],
		inventory: {
			[groundedItem('Scythe of Blossoms (Fresh +7)')]: 1,
			[groundedItem('Pebblet Axe (Fresh +8)')]: 1,
			[groundedItem('Fusion Crystal')]: 12,
		},
	})
	expect(
		graph.nodes
			.filter((node) => node.upgrade)
			.map((node) => node.item)
			.sort()
	).toEqual([scythe, axe].sort())
	expect(
		graph.nodes.filter((node) => node.item === groundedItem('Mint Jewel'))
	).toMatchObject([{ needed: 25 }])
	expect(
		graph.nodes.find((node) => node.item === groundedItem('Fusion Crystal'))
	).toMatchObject({ needed: 60, fromInventory: 12 })
	for (const [target, mint] of [
		[scythe, 15],
		[axe, 10],
	] as const) {
		expect(
			graph.edges.filter(
				(edge) => edge.from === groundedItem('Mint Jewel') && edge.to === target
			)
		).toEqual([{ from: groundedItem('Mint Jewel'), to: target, qty: mint }])
		expect(
			graph.edges.filter(
				(edge) =>
					edge.from === groundedItem('Fusion Crystal') && edge.to === target
			)
		).toEqual([{ from: groundedItem('Fusion Crystal'), to: target, qty: 30 }])
	}
})

it('keeps a separately requested intermediate level as its own upgrade card', async () => {
	const middle = groundedItem('Scythe of Blossoms (Fresh +9)')
	const target = groundedItem('Scythe of Blossoms (Fresh +12)')
	const graph = await graphOf(grounded, {
		targets: [
			{ item: middle, qty: 1 },
			{ item: target, qty: 1 },
		],
		inventory: {},
	})
	expect(graph.nodes.find((node) => node.item === middle)).toMatchObject({
		needed: 2,
	})
	expect(
		graph.nodes
			.find((node) => node.item === target)
			?.upgrade?.steps.map((step) => step.recipe.upgrade?.level)
	).toEqual([10, 11, 12])
	expect(graph.edges).toContainEqual({ from: middle, to: target, qty: 1 })
})

it('keeps the shared standard chain separate from two upgrade paths', async () => {
	const standard = groundedItem('Scythe of Blossoms (+5)')
	const fresh = groundedItem('Scythe of Blossoms (Fresh +8)')
	const spicy = groundedItem('Scythe of Blossoms (Spicy +8)')
	const graph = await graphOf(grounded, {
		targets: [
			{ item: fresh, qty: 1 },
			{ item: spicy, qty: 1 },
		],
		inventory: {},
	})
	expect(
		graph.nodes
			.filter((node) => node.upgrade)
			.map((node) => node.item)
			.sort()
	).toEqual([standard, fresh, spicy].sort())
	expect(graph.edges).toEqual(
		expect.arrayContaining([
			{ from: standard, to: fresh, qty: 1 },
			{ from: standard, to: spicy, qty: 1 },
		])
	)
})

it('splits crafts across recipes with a node per recipe, after owned stock', async () => {
	const crystal = groundedItem('Fusion Crystal')
	const mantis = recipeId('wiki:Fusion Crystal (Mantis)')
	const wasp = recipeId('wiki:Fusion Crystal (Wasp Queen)')
	const main = recipeId('wiki:Fusion Crystal')
	const graph = await graphOf(grounded, {
		targets: [{ item: crystal, qty: 105 }],
		inventory: { [crystal]: 5 },
		recipeSplit: {
			[crystal]: [
				{ recipe: mantis, crafts: 30 },
				{ recipe: wasp, crafts: 20 },
			],
		},
	})
	const recipeNodes = graph.nodes.filter((node) => node.recipeOf === crystal)
	expect(
		Object.fromEntries(
			recipeNodes.map((node) => [node.recipe!.id, node.crafts])
		)
	).toEqual({ [main]: 50, [mantis]: 30, [wasp]: 20 })
	for (const node of recipeNodes)
		expect(graph.edges).toContainEqual({
			from: node.item,
			to: crystal,
			qty: node.crafts,
		})
	const gather = Object.fromEntries(
		graph.nodes
			.filter((node) => node.gather > 0)
			.map((node) => [node.item, node.gather])
	)
	expect(gather).toEqual({
		[groundedItem('Mantis Infused Ooze')]: 60,
		[groundedItem('Wasp Queen Infused Ooze')]: 40,
		[groundedItem('Infused Ooze')]: 500,
		[groundedItem('DeDuper Jelly')]: 400,
	})
	// Ingredients feed their own recipe's node, never the item directly.
	expect(graph.edges.filter((edge) => edge.to === crystal)).toHaveLength(3)
})

it('caps an extra recipe at the demand and drops the unused main recipe', async () => {
	const crystal = groundedItem('Fusion Crystal')
	const graph = await graphOf(grounded, {
		targets: [{ item: crystal, qty: 10 }],
		inventory: {},
		recipeSplit: {
			[crystal]: [
				{ recipe: recipeId('wiki:Fusion Crystal (Mantis)'), crafts: 200 },
			],
		},
	})
	expect(
		graph.nodes
			.filter((node) => node.recipeOf === crystal)
			.map((node) => [node.recipe!.id, node.crafts])
	).toEqual([['wiki:Fusion Crystal (Mantis)', 10]])
	expect(
		graph.nodes.some((node) => node.item === groundedItem('Infused Ooze'))
	).toBe(false)
})
