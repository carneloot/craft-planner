import { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Effect, Exit, Layer } from 'effect'
import { Query } from 'effect/ui'
import { expect, it } from 'vitest'

import { asGameId, itemId, recipeId } from '../ids.ts'

const game: GameData = {
	id: asGameId('test'),
	name: 'Test',
	source: { name: 'Test', url: 'https://example.com', license: 'CC0' },
	importedAt: '2026-12-01',
	items: {},
	ingredientGroups: {
		[itemId('Essence')]: {
			mode: 'batches',
			costs: { '1': [{ item: itemId('I'), qty: 5 }] },
		},
	},
	recipes: [
		{
			id: recipeId('bars'),
			output: { item: itemId('Bars'), qty: 5 },
			inputs: [{ item: itemId('Ore'), qty: 3 }],
			stations: [],
		},
		{
			id: recipeId('relic'),
			output: { item: itemId('Relic'), qty: 1 },
			inputs: [{ item: itemId('Essence'), qty: 3 }],
			stations: [],
		},
	],
}

const run = <A, E>(effect: Effect.Effect<A, E, GetPlan | Query.Cache>) =>
	Effect.runPromise(
		Effect.exit(effect).pipe(
			Effect.provide(
				GetPlan.layer.pipe(
					Layer.provideMerge(GetGame.toLayer(() => Effect.succeed(game))),
					Layer.merge(Query.layer())
				)
			)
		)
	)

const request = (item: string, qty: number) => ({
	gameId: game.id,
	request: {
		targets: [{ item: itemId(item), qty }],
		recipeChoice: {},
		gather: [],
		inventory: { [itemId('Ore')]: 3 },
	},
})

it('plans a saved plan from the game it loads, counting owned stock', async () => {
	const exit = await run(GetPlan.get(request('Bars', 7)))
	expect(Exit.isSuccess(exit) && exit.value.raw).toEqual([
		{ item: 'Ore', qty: 3 },
	])
})

it('fails with MissingGroupCost when a group has no cost for the quantity', async () => {
	const exit = await run(GetPlan.get(request('Relic', 1)))
	expect(Exit.isFailure(exit) && Exit.findErrorOption(exit)).toMatchObject({
		value: { _tag: 'MissingGroupCost', group: 'Essence', qty: 3 },
	})
})
