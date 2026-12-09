import type { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { localPlans, type SavedPlan } from '#state/SavedPlans'
import { Settings, Theme } from '#state/Settings'
import { Duration, Effect, Layer } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { Router } from 'effect/ui'
import { type Locator, TestHost } from 'effect/ui/testing'
import ELK from 'elkjs/lib/elk.bundled.js'

import { ReadInventory } from '../src/components/InventoryImport.ts'
import { layoutGraph, LayoutGraph } from '../src/components/LayoutGraph.ts'
import { readInventoryFile } from '../src/domain/inventory.ts'
import { AppRoute } from '../src/routes.ts'

export const game: GameData = {
	id: 'enshrouded',
	name: 'Enshrouded',
	source: {
		name: 'Test wiki',
		url: 'https://example.com',
		license: 'CC BY-SA',
	},
	importedAt: '2026-12-01',
	recipeOutputs: { '12345': 'Bars', '98765': 'Barstool' },
	items: Object.fromEntries(
		['Bars', 'Ore', 'Coal', 'Helmet', 'Barstool', 'Wood', 'A Bar'].map(
			(name) => [name, { name }]
		)
	),
	recipes: [
		{
			id: 'bars',
			output: { item: 'Bars', qty: 5 },
			inputs: [{ item: 'Ore', qty: 3 }],
			stations: ['Smelter'],
			time: Duration.seconds(60),
		},
		{
			id: 'bars-furnace',
			output: { item: 'Bars', qty: 10 },
			inputs: [{ item: 'Coal', qty: 2 }],
			stations: ['Furnace'],
			time: Duration.seconds(90),
		},
		{
			id: 'helmet',
			output: { item: 'Helmet', qty: 1 },
			inputs: [{ item: 'Bars', qty: 4 }],
			stations: [],
		},
		{
			id: 'barstool',
			output: { item: 'Barstool', qty: 1 },
			inputs: [{ item: 'Wood', qty: 2 }],
			stations: [],
		},
		{
			id: 'a-bar',
			output: { item: 'A Bar', qty: 1 },
			inputs: [{ item: 'Wood', qty: 1 }],
			stations: [],
		},
	],
}

export const emptyPlan: SavedPlan = {
	targets: [],
	recipeChoice: {},
	gather: [],
	inventory: {},
}

export const helmetPlan: SavedPlan = {
	...emptyPlan,
	targets: [{ item: 'Helmet', qty: 2 }],
}

export const uiLayer = (saved: SavedPlan = emptyPlan, url = '/', data = game) =>
	Layer.mergeAll(
		GetGame.toLayer(() => Effect.succeed(data)),
		LayoutGraph.toLayer(({ graph }) =>
			Effect.promise(() => layoutGraph(new ELK(), graph))
		),
		ReadInventory.toLayer(({ file, gameId, request }) =>
			readInventoryFile(file, gameId).pipe(
				Effect.match({
					onSuccess: (snapshot) => ({
						_tag: 'ReadFile' as const,
						request,
						snapshot,
						error: '',
					}),
					onFailure: (error) => ({
						_tag: 'ReadFile' as const,
						request,
						snapshot: null,
						error,
					}),
				})
			)
		),
		AtomRegistry.layerOptions({
			initialValues: [
				[localPlans(game.id), saved],
				[Settings.family(game.id), { productionSpeed: 100 }],
				[Theme.atom, 'dark'],
			],
		}),
		Router.memory({ routes: AppRoute, url })
	).pipe(
		Layer.provide(
			Layer.effectDiscard(
				Effect.sync(() => {
					localStorage.clear()
					localStorage.setItem(
						`craft-planner:2:${game.id}`,
						JSON.stringify(saved)
					)
					localStorage.setItem(
						`craft-planner:${game.id}:settings`,
						JSON.stringify({ productionSpeed: 100 })
					)
					localStorage.setItem('craft-planner:theme', JSON.stringify('dark'))
				})
			)
		),
		Layer.provideMerge(TestHost.layer())
	)

/** Follows a link the way the browser Router would; Play only dispatches handlers. */
export const follow = (
	play: {
		readonly root: { readonly get: (locator: Locator.Locator) => unknown }
	},
	locator: Locator.Locator
) =>
	Effect.gen(function* () {
		const { attrs } = play.root.get(locator) as TestHost.TestElement
		yield* (yield* Router.Router).navigate(attrs.href!)
		yield* TestHost.settle
	})
