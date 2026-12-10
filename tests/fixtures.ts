import type { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import {
	localPlans,
	PlanTabs,
	type SavedPlan,
	splitPlan,
} from '#state/SavedPlans'
import { Settings, Theme } from '#state/Settings'
import { Duration, Effect, Layer } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { Router } from 'effect/ui'
import { type Locator, TestHost } from 'effect/ui/testing'
import ELK from 'elkjs/lib/elk.bundled.js'

import { GetPlanGraph, GetVisibleGraph } from '../src/components/graphPlan.ts'
import { ReadInventory } from '../src/components/InventoryImport.ts'
import { layoutGraph, LayoutGraph } from '../src/components/LayoutGraph.ts'
import { ComparePlans } from '../src/components/PlanWorkspace.ts'
import { readInventoryFile } from '../src/domain/inventory.ts'
import { AppRoute } from '../src/routes.ts'
import { asGameId, itemId, planTabId, recipeId } from './ids.ts'

export const game: GameData = {
	id: asGameId('enshrouded'),
	name: 'Enshrouded',
	source: {
		name: 'Test wiki',
		url: 'https://example.com',
		license: 'CC BY-SA',
	},
	importedAt: '2026-12-01',
	recipeOutputs: {
		[itemId('12345')]: itemId('Bars'),
		[itemId('98765')]: itemId('Barstool'),
	},
	items: Object.fromEntries(
		['Bars', 'Ore', 'Coal', 'Helmet', 'Barstool', 'Wood', 'A Bar'].map(
			(name) => [name, { name }]
		)
	),
	recipes: [
		{
			id: recipeId('bars'),
			output: { item: itemId('Bars'), qty: 5 },
			inputs: [{ item: itemId('Ore'), qty: 3 }],
			stations: ['Smelter'],
			time: Duration.seconds(60),
		},
		{
			id: recipeId('bars-furnace'),
			output: { item: itemId('Bars'), qty: 10 },
			inputs: [{ item: itemId('Coal'), qty: 2 }],
			stations: ['Furnace'],
			time: Duration.seconds(90),
		},
		{
			id: recipeId('helmet'),
			output: { item: itemId('Helmet'), qty: 1 },
			inputs: [{ item: itemId('Bars'), qty: 4 }],
			stations: [],
		},
		{
			id: recipeId('barstool'),
			output: { item: itemId('Barstool'), qty: 1 },
			inputs: [{ item: itemId('Wood'), qty: 2 }],
			stations: [],
		},
		{
			id: recipeId('a-bar'),
			output: { item: itemId('A Bar'), qty: 1 },
			inputs: [{ item: itemId('Wood'), qty: 1 }],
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
	targets: [{ item: itemId('Helmet'), qty: 2 }],
}

/** Plan 1 holding the plan's targets, as a fresh browser would store them. */
export const singleTab = (saved: SavedPlan) => ({
	activeId: planTabId('default'),
	tabs: [
		{ id: planTabId('default'), name: 'Plan 1', plan: splitPlan(saved)[0] },
	],
})

export const uiLayer = (saved: SavedPlan = emptyPlan, url = '/', data = game) =>
	Layer.mergeAll(
		Layer.mergeAll(
			ComparePlans.layer,
			GetVisibleGraph.layer.pipe(Layer.provideMerge(GetPlanGraph.layer))
		).pipe(
			Layer.provideMerge(GetPlan.layer),
			Layer.provideMerge(GetGame.toLayer(() => Effect.succeed(data)))
		),
		LayoutGraph.toLayer(({ graph, order, reference }) =>
			Effect.promise(() => layoutGraph(new ELK(), graph, order, reference))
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
				[localPlans(game.id), splitPlan(saved)[1]],
				[PlanTabs.family(game.id), singleTab(saved)],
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
						JSON.stringify(splitPlan(saved)[1])
					)
					localStorage.setItem(
						`craft-planner:2:${game.id}:tabs`,
						JSON.stringify(singleTab(saved))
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
