import { emptyInventorySync } from '#domain/inventory'
import { type GameData, GameNotFound } from '#domain/Recipe'
import { emptyRoom, Rooms, roomState, roomWriter } from '#state/Rooms'
import { localPlans, type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Settings } from '#state/Settings'
import { afterEach, expect, it, layer, vi } from '@effect/vitest'
import { Effect, Result } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { TestClock } from 'effect/testing'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { App } from '../../src/App.ts'
import { Planner } from '../../src/components/Planner.ts'
import { catalogFor } from '../../src/components/plans.ts'
import { TrackViewport } from '../../src/components/TrackViewport.ts'
import { planCrafting } from '../../src/domain/plan.ts'
import { planOptions } from '../../src/domain/planning/request.ts'
import { AppRoute } from '../../src/routes.ts'
import { emptyPlan, follow, game, helmetPlan, uiLayer } from '../fixtures.ts'
import {
	asRoomId,
	containerId,
	engineRecipeId,
	exportItemId,
	itemId,
	recipeId,
} from '../ids.ts'

afterEach(() => vi.restoreAllMocks())

layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [{ item: itemId('Bars'), qty: 50 }],
			inventory: { [itemId('Bars')]: 1, [itemId('Ore')]: 340 },
		},
		'/',
		{
			...game,
			recipes: [
				{
					id: recipeId('bars'),
					output: { item: itemId('Bars'), qty: 1 },
					inputs: [{ item: itemId('Ore'), qty: 7 }],
					stations: ['Smelter'],
				},
				{
					id: recipeId('ore'),
					output: { item: itemId('Ore'), qty: 5 },
					inputs: [{ item: itemId('Coal'), qty: 1 }],
					stations: [],
				},
			],
		}
	),
	{ buildPerTest: true }
)('Active workstation batches', (it) => {
	it.effect(
		'keeps owned counts separate and drops active credit when sync is stale or disconnected',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const room = {
					...emptyRoom,
					id: asRoomId('active-batches'),
					status: 'connected' as const,
					liveSync: true,
					inventory: { [itemId('Bars')]: 1, [itemId('Ore')]: 340 },
					inventorySync: {
						...emptyInventorySync,
						stations: [
							{
								id: containerId('station'),
								name: 'Smelter',
								state: 'running' as const,
								recipeId: engineRecipeId('12345'),
								craftable: 48,
							},
						],
					},
				}
				registry.set(roomState(game.id), room)
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				const coveredOre = HtmlLocator.role('button', {
					name: /^Ore, 336 needed\. Done\. Covered by inventory/,
				})
				yield* p.expect(coveredOre).toExist()
				yield* p
					.expect(
						HtmlLocator.role('button', { name: /^Bars, 50 needed\. Craft 48×/ })
					)
					.toExist()
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p.expect(Locator.text('1 already in progress')).toExist()
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
					Bars: 1,
					Ore: 340,
				})
				yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
				registry.set(roomState(game.id), {
					...room,
					inventorySync: { ...room.inventorySync, paused: true },
				})
				yield* p
					.expect(
						HtmlLocator.role('button', { name: /^Ore, 343 needed\. Craft 1×/ })
					)
					.toExist()
				registry.set(roomState(game.id), {
					...room,
					inventorySync: {
						...room.inventorySync,
						stations: room.inventorySync.stations.map((station) => ({
							...station,
							state: 'paused' as const,
						})),
					},
				})
				yield* p.expect(coveredOre).toExist()
				registry.set(roomState(game.id), {
					...room,
					inventory: { [itemId('Bars')]: 2, [itemId('Ore')]: 340 },
					inventorySync: { ...room.inventorySync, stations: [] },
				})
				yield* p.expect(coveredOre).toExist()
				yield* p.click(HtmlLocator.role('button', { name: /^Bars, 50 needed/ }))
				yield* p.expect(Locator.text('already in progress')).toBeAbsent()
				yield* p.click(HtmlLocator.role('button', { name: /^Close$/ }))
				registry.set(roomState(game.id), { ...room, status: 'disconnected' })
				yield* p
					.expect(
						HtmlLocator.role('button', { name: /^Ore, 343 needed\. Craft 1×/ })
					)
					.toExist()
				registry.set(roomState(game.id), emptyRoom)
				yield* p
					.expect(
						HtmlLocator.role('button', { name: /^Ore, 343 needed\. Craft 1×/ })
					)
					.toExist()
				expect(registry.get(localPlans(game.id)).inventory).toEqual({
					Bars: 1,
					Ore: 340,
				})
			})
	)
})

it('gathers completed flame intermediates without expanding their recipes', () => {
	const index = catalogFor({
		...game,
		recipes: [
			{
				id: recipeId('flame-2'),
				output: { item: itemId('progress:flame:2'), qty: 1 },
				inputs: [{ item: itemId('Coal'), qty: 5 }],
				stations: [],
			},
			{
				id: recipeId('flame-3'),
				output: { item: itemId('progress:flame:3'), qty: 1 },
				inputs: [
					{ item: itemId('progress:flame:2'), qty: 1 },
					{ item: itemId('Wood'), qty: 3 },
				],
				stations: [],
			},
		],
	})
	const saved: SavedPlan = {
		...emptyPlan,
		targets: [{ item: itemId('progress:flame:3'), qty: 1 }],
		inventory: { [itemId('progress:flame:2')]: 1 },
	}
	const planFor = (plan: SavedPlan) =>
		Result.getOrThrow(planCrafting(index, plan.targets, planOptions(plan)))
	const completed = planFor(saved)
	expect(completed.nodes.map((node) => node.item).sort()).toEqual([
		'Wood',
		'progress:flame:2',
		'progress:flame:3',
	])
	expect(
		completed.nodes.find((node) => node.item === 'progress:flame:2')
	).toMatchObject({ kind: 'gather', fromInventory: 1, gather: 0 })
	expect(completed.raw).toEqual([{ item: 'Wood', qty: 3 }])
	expect(saved.gather).toEqual([])
	const unfinished = planFor({ ...saved, inventory: {} })
	expect(
		unfinished.nodes.find((node) => node.item === 'progress:flame:2')?.kind
	).toBe('craft')
	expect(unfinished.raw).toContainEqual({ item: 'Coal', qty: 5 })
	const target = planFor({
		...saved,
		targets: [{ item: itemId('progress:flame:2'), qty: 1 }],
	})
	expect(
		target.nodes.find((node) => node.item === 'progress:flame:2')?.kind
	).toBe('craft')
})

const groupedGame: GameData = {
	...game,
	items: {
		...game.items,
		[itemId('Parts')]: { name: 'Any Fish Parts' },
		[itemId('Bones')]: { name: 'Fish Bones' },
		[itemId('Teeth')]: { name: 'Fish Teeth' },
		[itemId('Scales')]: { name: 'Fish Scales' },
		[itemId('Dust')]: { name: 'Dust' },
		[itemId('Tool')]: { name: 'Tool' },
	},
	ingredientGroups: {
		[itemId('Parts')]: {
			mode: 'oneKind' as const,
			members: [itemId('Bones'), itemId('Teeth'), itemId('Scales')],
		},
	},
	recipes: [
		{
			id: recipeId('dust'),
			output: { item: itemId('Dust'), qty: 1 },
			inputs: [{ item: itemId('Parts'), qty: 2 }],
			stations: [],
		},
		{
			id: recipeId('tool'),
			output: { item: itemId('Tool'), qty: 1 },
			inputs: [{ item: itemId('Bones'), qty: 3 }],
			stations: [],
		},
	],
}
const groupedPlan: SavedPlan = {
	...emptyPlan,
	targets: [
		{ item: itemId('Dust'), qty: 3 },
		{ item: itemId('Tool'), qty: 1 },
	],
	inventory: { [itemId('Bones')]: 5, [itemId('Teeth')]: 3 },
}

layer(
	uiLayer({ ...emptyPlan, targets: [{ item: itemId('Dust'), qty: 3 }] }, '/', {
		...groupedGame,
		recipes: [
			...groupedGame.recipes,
			{
				id: recipeId('bones'),
				output: { item: itemId('Bones'), qty: 1 },
				inputs: [{ item: itemId('Ore'), qty: 2 }],
				stations: [],
			},
			{
				id: recipeId('teeth'),
				output: { item: itemId('Teeth'), qty: 2 },
				inputs: [{ item: itemId('Wood'), qty: 3 }],
				stations: [],
			},
		],
	}),
	{ buildPerTest: true }
)('Craftable group selection', (it) => {
	it.effect(
		'switches alternatives from an unused item or the group, keeping stock first',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				const teeth = HtmlLocator.role('button', {
					name: /^Fish Teeth, 6 needed\. Alternative · Craft 3×/,
				})
				yield* p.expect(teeth).toExist()
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fish Bones, 6 needed\. Craft 6×/,
						})
					)
					.toExist()
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Wood, 9 needed\. Alternative · Gather 9$/,
						})
					)
					.toExist()
				yield* p.keydown(teeth, 'Enter')
				yield* p.click(
					HtmlLocator.role('button', { name: 'Use for Any Fish Parts' })
				)
				expect(
					registry.get(SavedPlans.family(game.id)).ingredientChoice
				).toEqual({
					Parts: 'Teeth',
				})
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fish Teeth, 6 needed\. Craft 3×/,
						})
					)
					.toExist()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Show Wood in graph' }))
					.toExist()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Show Ore in graph' }))
					.toBeAbsent()
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fish Bones, 6 needed\. Alternative · Craft 6×/,
						})
					)
					.toExist()
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Ore, 12 needed\. Alternative · Gather 12$/,
						})
					)
					.toExist()
				const group = HtmlLocator.role('button', {
					name: /^Any Fish Parts for Dust,/,
				})
				yield* p.keydown(group, 'Enter')
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Fish Scales owned' }),
					'2'
				)
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fish Teeth, 4 needed\. Craft 2×/,
						})
					)
					.toExist()
				yield* p.click(
					HtmlLocator.role('combobox', {
						name: 'Ingredient to craft for Any Fish Parts',
					})
				)
				yield* p.click(HtmlLocator.role('option', { name: /^Fish Bones$/ }))
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fish Bones, 4 needed\. Craft 4×/,
						})
					)
					.toExist()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Show Ore in graph' }))
					.toExist()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Show Wood in graph' }))
					.toBeAbsent()
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fish Teeth, 4 needed\. Alternative · Craft 2×/,
						})
					)
					.toExist()
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
					Scales: 2,
				})
			})
	)
})

layer(uiLayer(groupedPlan, '/enshrouded', groupedGame), { buildPerTest: true })(
	'Ingredient groups',
	(it) => {
		it.effect(
			'shows every option until allocation, then only allocated group inputs',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const saved = registry.get(SavedPlans.family(game.id))
					registry.set(SavedPlans.family(game.id), { ...saved, inventory: {} })
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					const scales = HtmlLocator.role('button', { name: /^Fish Scales,/ })
					const teeth = HtmlLocator.role('button', { name: /^Fish Teeth,/ })
					const bones = HtmlLocator.role('button', {
						name: /^Fish Bones, 3 needed/,
					})
					yield* p.expect(scales).toHaveAccessibleName(/Not owned$/)
					yield* p.expect(teeth).toHaveAccessibleName(/Not owned$/)
					yield* p.expect(bones).toExist()
					for (const inventory of [
						{ Bones: 3, Teeth: 2, Scales: 0 },
						{ Bones: 3, Teeth: 10, Scales: 9 },
					]) {
						registry.set(SavedPlans.family(game.id), { ...saved, inventory })
						yield* p.expect(scales).toBeAbsent()
						yield* p.expect(teeth).toExist()
						// Bones are reserved for Tool, not a group input to Dust.
						yield* p.expect(bones).toHaveAccessibleName(/Covered by inventory$/)
						expect(
							p.root.all(Locator.attr('marker-end', 'url(#arrow)'))
						).toHaveLength(3)
					}
					registry.set(SavedPlans.family(game.id), {
						...saved,
						inventory: { Bones: 3, Teeth: 0, Scales: 0 },
					})
					yield* p.expect(scales).toHaveAccessibleName(/Not owned$/)
					yield* p.expect(teeth).toHaveAccessibleName(/Not owned$/)
					yield* p.expect(bones).toExist()
				})
		)

		it.effect(
			'edits actual stock, shows group coverage, and records only unreserved members with undo',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					// Each recipe's group requirement is its own junction, fed by
					// native item nodes; the shared group node is not drawn.
					yield* p
						.expect(
							HtmlLocator.role('button', { name: /^Any Fish Parts, 6 needed/ })
						)
						.toBeAbsent()
					yield* p
						.expect(
							HtmlLocator.role('button', { name: /^Fish Teeth, 2 needed/ })
						)
						.toExist()
					// Once stock is allocated, unused alternatives stay in the panel.
					const scales = HtmlLocator.role('button', {
						name: /^Fish Scales, 0 owned\. Not owned/,
					})
					yield* p.expect(scales).toBeAbsent()
					const group = HtmlLocator.role('button', {
						name: /^Any Fish Parts for Dust, 6 needed/,
					})
					yield* p.keydown(group, 'Enter')
					yield* p
						.expect(Locator.text('Covered by: '))
						.toHaveText(/2 Fish Bones, 2 Fish Teeth/)
					yield* p.type(
						HtmlLocator.role('spinbutton', { name: 'Fish Teeth owned' }),
						'4'
					)
					yield* p.expect(group).toHaveAccessibleName(/Done/)
					yield* p.expect(scales).toBeAbsent()
					yield* p.click(HtmlLocator.role('button', { name: 'Close' }))
					yield* follow(p, HtmlLocator.role('link', { name: 'Inventory' }))
					yield* p.click(HtmlLocator.role('button', { name: 'In this plan' }))
					yield* p
						.expect(
							HtmlLocator.role('spinbutton', { name: 'Fish Teeth inventory' })
						)
						.toHaveValue('4')
					yield* p
						.expect(
							HtmlLocator.role('spinbutton', {
								name: 'Any Fish Parts inventory',
							})
						)
						.toBeAbsent()
					yield* follow(p, HtmlLocator.role('link', { name: 'Planner' }))
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p.click(HtmlLocator.role('button', { name: 'Record Dust' }))
					yield* p
						.expect(Locator.text('Takes from inventory: '))
						.toHaveText('Takes from inventory: 2 Fish Bones, 4 Fish Teeth')
					yield* p.click(HtmlLocator.role('button', { name: 'Record' }))
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Bones: 3,
						Teeth: 0,
						Dust: 3,
					})
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p.expect(group).toBeAbsent()
					yield* p.expect(scales).toBeAbsent()
					yield* p
						.expect(HtmlLocator.role('button', { name: /^Fish Teeth,/ }))
						.toBeAbsent()
					yield* p
						.expect(
							HtmlLocator.role('button', { name: /^Fish Bones, 3 needed/ })
						)
						.toExist()
					yield* p.click(HtmlLocator.role('button', { name: 'Undo' }))
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Bones: 5,
						Teeth: 4,
						Dust: 0,
					})
					yield* p.expect(group).toHaveAccessibleName(/Covered by inventory$/)
					yield* p.expect(scales).toBeAbsent()
				})
		)
	}
)

const weightedGame: GameData = {
	...groupedGame,
	ingredientGroups: {
		[itemId('Parts')]: {
			mode: 'batches' as const,
			costs: {
				'1': [
					{ item: itemId('Bones'), qty: 5 },
					{ item: itemId('Teeth'), qty: 1 },
				],
				'2': [
					{ item: itemId('Bones'), qty: 9 },
					{ item: itemId('Teeth'), qty: 2 },
				],
			},
		},
	},
	recipes: [
		{
			id: recipeId('dust'),
			output: { item: itemId('Dust'), qty: 1 },
			stations: [],
			inputs: [{ item: itemId('Parts'), qty: 1 }],
		},
		{
			id: recipeId('tool'),
			output: { item: itemId('Tool'), qty: 1 },
			stations: [],
			inputs: [{ item: itemId('Parts'), qty: 2 }],
		},
	],
}
layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [
				{ item: itemId('Dust'), qty: 1 },
				{ item: itemId('Tool'), qty: 1 },
			],
			inventory: { [itemId('Bones')]: 9, [itemId('Teeth')]: 1 },
		},
		'/',
		weightedGame
	),
	{ buildPerTest: true }
)('Weighted ingredient groups', (it) => {
	it.effect(
		'keeps unused alternatives valid and marks short and covered choices',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const saved = registry.get(SavedPlans.family(game.id))
				registry.set(SavedPlans.family(game.id), {
					...saved,
					inventory: { Bones: 4, Teeth: 1 },
				})
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: 'Fish Bones, 4 owned. Owned, not used',
						})
					)
					.toExist()
				yield* p.expect(Locator.attr('width', 'Infinity')).toBeAbsent()
				const tool = HtmlLocator.role('button', {
					name: /^Any Fish Parts for Tool,/,
				})
				yield* p
					.expect(
						Locator.attr('stroke', 'var(--color-ember)').pipe(
							Locator.inside(tool)
						)
					)
					.toExist()
				registry.set(SavedPlans.family(game.id), {
					...saved,
					inventory: { Bones: 0, Teeth: 3 },
				})
				yield* p
					.expect(tool)
					.toHaveAccessibleName(/Done\. Covered by inventory$/)
				const dustPlan = {
					...saved,
					targets: [{ item: itemId('Dust'), qty: 3 }],
				}
				const teeth = HtmlLocator.role('button', { name: /^Fish Teeth,/ })
				registry.set(SavedPlans.family(game.id), {
					...dustPlan,
					inventory: { [itemId('Bones')]: 5, [itemId('Teeth')]: 0 },
				})
				yield* p.expect(teeth).toBeAbsent()
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Any Fish Parts for Dust, 3 needed\. 2 of 3 batches short/,
						})
					)
					.toExist()
				registry.set(SavedPlans.family(game.id), {
					...dustPlan,
					inventory: { [itemId('Bones')]: 4, [itemId('Teeth')]: 0 },
				})
				// Owned stock that cannot pay for a batch is not an allocation.
				yield* p.expect(teeth).toHaveAccessibleName(/Not owned$/)
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: 'Fish Bones, 4 owned. Owned, not used',
						})
					)
					.toExist()
			})
	)

	it.effect(
		'shows recipe-specific costs and preserves another recipe’s allocation when recording',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				// Costs and coverage belong to each recipe's own junction.
				yield* p.keydown(
					HtmlLocator.role('button', {
						name: /^Any Fish Parts for Dust, 1 needed/,
					}),
					'Enter'
				)
				yield* p.expect(Locator.text('5 per craft')).toExist()
				yield* p
					.expect(Locator.text('Covered by: '))
					.toHaveText(/^Covered by: 1 Fish Teeth\./)
				yield* p.keydown(
					HtmlLocator.role('button', {
						name: /^Any Fish Parts for Tool, 2 needed/,
					}),
					'Enter'
				)
				yield* p.expect(Locator.text('9 per craft')).toExist()
				yield* p
					.expect(Locator.text('Covered by: '))
					.toHaveText(/^Covered by: 9 Fish Bones\./)
				yield* p.click(HtmlLocator.role('button', { name: 'Close' }))
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p.click(HtmlLocator.role('button', { name: 'Record Tool' }))
				yield* p
					.expect(Locator.text('Takes from inventory: '))
					.toHaveText('Takes from inventory: 9 Fish Bones')
				yield* p.click(HtmlLocator.role('button', { name: 'Record' }))
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
					Bones: 0,
					Teeth: 1,
					Tool: 1,
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Undo' }))
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
					Bones: 9,
					Teeth: 1,
					Tool: 0,
				})
				yield* p.click(HtmlLocator.role('tab', { name: 'Uses' }))
				yield* p.type(
					HtmlLocator.role('combobox', {
						name: 'Search any item to see what it makes',
					}),
					'Fish Bones'
				)
				yield* p.click(HtmlLocator.role('option', { name: 'Fish Bones' }))
				yield* p.expect(Locator.text('5 Fish Bones → 1 Dust')).toExist()
				yield* p.expect(Locator.text('9 Fish Bones → 1 Tool')).toExist()
			})
	)
})

it.effect('Planner shows loading and recipe failures', () =>
	Effect.gen(function* () {
		const s = yield* HtmlScene.make(Planner, { gameId: game.id })
		s.shared(SavedPlans, emptyPlan)
			.shared(Rooms, emptyRoom)
			.shared(Settings, { productionSpeed: 100 })
			.expect(Locator.text('Loading recipes…'))
			.toExist()
			.loadFailed('game', new GameNotFound({ id: game.id }))
			.expect(HtmlLocator.role('alert'))
			.toHaveText('Could not load the enshrouded recipes.')
	})
)

layer(uiLayer(), { buildPerTest: true })('Planner targets', (it) => {
	it.effect(
		'adds, merges, edits, and removes targets through the item picker',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				const search = HtmlLocator.role('combobox', {
					name: 'Search an item to craft',
				})
				for (let i = 0; i < 2; i++) {
					yield* p.type(search, 'helmet')
					yield* p.click(HtmlLocator.role('option', { name: 'Helmet' }))
					yield* p.type(search, 'barstool')
					yield* p.click(HtmlLocator.role('option', { name: 'Barstool' }))
					expect(registry.get(SavedPlans.family(game.id)).targets).toEqual(
						i === 0
							? []
							: [
									{ item: 'Helmet', qty: 1 },
									{ item: 'Barstool', qty: 1 },
								]
					)
					yield* p.click(HtmlLocator.role('button', { name: 'Add' }))
				}
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
					{ item: 'Helmet', qty: 2 },
					{ item: 'Barstool', qty: 2 },
				])
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }),
					'3'
				)
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
					{ item: 'Helmet', qty: 3 },
					{ item: 'Barstool', qty: 2 },
				])
				yield* p.click(HtmlLocator.role('button', { name: 'Increase Helmet' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Decrease Barstool' })
				)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Decrease Barstool' })
				)
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
					{ item: 'Helmet', qty: 4 },
					{ item: 'Barstool', qty: 0 },
				])
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Decrease Barstool' }))
					.toBeDisabled()
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
				yield* p.click(HtmlLocator.role('button', { name: 'Remove Barstool' }))
				yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([])
			})
	)
})

layer(uiLayer(helmetPlan, '/enshrouded'), { buildPerTest: true })(
	'Planner plan',
	(it) => {
		it.effect(
			'remembers nested collapsed branches across Graph and Steps switches',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					const saved = registry.get(SavedPlans.family(game.id))
					const ore = HtmlLocator.role('button', { name: /^Ore, 6 needed/ })
					const expandBars = HtmlLocator.role('button', {
						name: 'Expand ingredients for Bars',
					})
					for (const item of ['Bars', 'Helmet'])
						yield* p.click(
							HtmlLocator.role('button', {
								name: `Collapse ingredients for ${item}`,
							})
						)
					yield* p.click(HtmlLocator.role('tab', { name: 'Steps (2)' }))
					yield* p.expect(Locator.tag('ol')).toHaveText(/Craft 2× Bars/)
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p.expect(ore).toBeAbsent()
					yield* p.click(
						HtmlLocator.role('button', {
							name: 'Expand ingredients for Helmet',
						})
					)
					yield* p.expect(expandBars).toExist()
					yield* p.expect(ore).toBeAbsent()
					yield* p.click(HtmlLocator.role('tab', { name: 'Steps (2)' }))
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p.expect(expandBars).toExist()
					yield* p.click(HtmlLocator.role('button', { name: 'Expand all' }))
					yield* p.click(HtmlLocator.role('tab', { name: 'Steps (2)' }))
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p.expect(ore).toExist()
					yield* p.click(
						HtmlLocator.role('button', {
							name: 'Collapse ingredients for Bars',
						})
					)
					yield* p.click(
						HtmlLocator.role('button', { name: 'Show Ore in graph' })
					)
					yield* p.click(HtmlLocator.role('tab', { name: 'Steps (2)' }))
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p.expect(ore).toExist()
					expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				})
		)

		it.effect('edits shared stock and locks it on disconnect', () =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const solo = registry.get(localPlans(game.id))
				registry.set(roomState(game.id), {
					...emptyRoom,
					id: asRoomId('a'.repeat(32)),
					status: 'connected',
					inventory: { [itemId('Wood')]: 23 },
				})
				registry.set(roomWriter(game.id), (changes) => {
					const room = registry.get(roomState(game.id))
					registry.set(roomState(game.id), {
						...room,
						inventory: { ...room.inventory, ...changes },
					})
				})
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* follow(p, HtmlLocator.role('link', { name: 'Inventory' }))
				const wood = HtmlLocator.role('spinbutton', { name: 'Wood inventory' })
				yield* p.type(wood, '47')
				expect(registry.get(roomState(game.id)).inventory[itemId('Wood')]).toBe(
					47
				)
				expect(registry.get(localPlans(game.id))).toEqual(solo)
				registry.set(roomState(game.id), {
					...registry.get(roomState(game.id)),
					status: 'disconnected',
				})
				yield* p.expect(wood).toHaveAttribute('readonly', '')
				yield* p.expect(wood).toHaveValue('47')
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Clear inventory' }))
					.toBeDisabled()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Import inventory' }))
					.toBeDisabled()
				yield* p
					.expect(
						HtmlLocator.role('combobox', { name: 'Add an inventory item' })
					)
					.toBeAbsent()
			})
		)

		it.effect(
			'keeps automatic positions and saved plan data unchanged when panning from a node',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					const graph = HtmlLocator.role('img', { name: /^Crafting graph/ })
					const bars = HtmlLocator.role('button', { name: /^Bars,/ })
					const position = () =>
						p.root
							.get(bars)
							.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
							.map(Number)
					const original = position()
					yield* p.mounted(TrackViewport, {
						_tag: 'Resized',
						left: 0,
						top: 0,
						width: 1000,
						height: 600,
					})
					yield* p.fire(bars, 'pointerdown', {
						pointerId: 1,
						x: 100,
						y: 100,
						button: 0,
						pointerType: 'mouse',
					})
					yield* p.fire(graph, 'pointermove', { pointerId: 1, x: -350, y: 40 })
					expect(registry.get(SavedPlans.family(game.id))).toEqual(helmetPlan)
					yield* p.fire(graph, 'pointerup', { pointerId: 1 })
					expect(registry.get(SavedPlans.family(game.id))).toEqual(helmetPlan)
					expect(position()).toEqual(original)
					yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
					yield* p.click(HtmlLocator.role('button', { name: 'Fit to view' }))
					expect(position()).toEqual(original)
					const remounted = yield* HtmlPlay.make(Planner, { gameId: game.id })
					expect(remounted.root.get(bars).attrs!.style).toBe(
						p.root.get(bars).attrs!.style
					)
					yield* p.keydown(bars, 'ArrowDown')
					yield* p.expectIgnored()
					expect(position()).toEqual(original)
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Reset layout' }))
						.toBeAbsent()
				})
		)

		it.effect(
			'keeps completed materials in the sidebar and crafted intermediates in the graph',
			() =>
				Effect.gen(function* () {
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					const sidebar = Locator.tag('aside')
					const ore = HtmlLocator.role('spinbutton', {
						name: 'Ore owned',
					}).pipe(Locator.inside(sidebar))
					const oreRow = Locator.make('Ore inventory row', (root) =>
						Locator.tag('li')
							.pipe(Locator.inside(sidebar))
							.all(root)
							.filter(
								(node) =>
									HtmlLocator.role('spinbutton', { name: 'Ore owned' }).all(
										node
									).length > 0
							)
					)
					for (const [owned, missing] of [
						['2', '4'],
						['6', '0'],
						['9', '0'],
						['1', '5'],
					] as const) {
						yield* p.type(ore, owned)
						yield* p.expect(ore).toHaveValue(owned)
						const doneMark = p.expect(
							HtmlLocator.role('img', { name: 'Done' }).pipe(
								Locator.inside(oreRow)
							)
						)
						yield* Number(owned) >= 6
							? doneMark.toExist()
							: doneMark.toBeAbsent()
						yield* p
							.expect(oreRow)
							.toHaveAttributes({ title: `${missing} left to gather` })
					}
					const hideDone = HtmlLocator.role('button', { name: 'Hide done' })
					yield* p.type(ore, '6')
					yield* p.click(hideDone)
					yield* p.expect(hideDone).toHaveAttributes({ 'aria-pressed': 'true' })
					yield* p.expect(ore).toBeAbsent()
					yield* p.expect(Locator.text('1 done hidden')).toExist()
					yield* p.click(hideDone)
					yield* p.expect(ore).toHaveValue('6')
					yield* p.type(ore, '1')
					yield* p.keydown(
						HtmlLocator.role('button', { name: /^Bars, 8 needed/ }),
						'Enter'
					)
					yield* p.type(
						HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
						'8'
					)
					const bars = HtmlLocator.role('spinbutton', {
						name: 'Bars owned',
					}).pipe(Locator.inside(HtmlLocator.role('dialog')))
					yield* p
						.expect(
							HtmlLocator.role('spinbutton', { name: 'Bars owned' }).pipe(
								Locator.inside(sidebar)
							)
						)
						.toBeAbsent()
					yield* p.expect(bars).toHaveValue('8')
					yield* p.expect(ore).toHaveValue('1')
					yield* p
						.expect(Locator.text('No more needed').pipe(Locator.inside(oreRow)))
						.toExist()
					yield* p
						.expect(oreRow)
						.toHaveAttributes({ title: '0 left to gather' })
					yield* p.type(bars, '')
					yield* p.expect(bars).toHaveValue('')
					yield* p.type(bars, '3')
					yield* p.expect(bars).toHaveValue('3')
					yield* p
						.expect(oreRow)
						.toHaveAttributes({ title: '2 left to gather' })
				})
		)

		it.effect(
			'edits and pages full inventory separately, then uses it when a target is added',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const stock = {
						Wood: 41,
						...Object.fromEntries(
							Array.from({ length: 55 }, (_, i) => [
								`Stored item ${String(i).padStart(2, '0')}`,
								i + 1,
							])
						),
					}
					registry.set(SavedPlans.family(game.id), {
						...helmetPlan,
						inventory: stock,
					})
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					const sidebar = Locator.tag('aside')
					const modal = HtmlLocator.role('heading', { name: 'Inventory' })
					const wood = HtmlLocator.role('spinbutton', {
						name: 'Wood owned',
					}).pipe(Locator.inside(sidebar))
					yield* p.expect(wood).toBeAbsent()
					yield* follow(p, HtmlLocator.role('link', { name: 'Inventory' }))
					yield* p.expect(modal).toExist()
					yield* p
						.expect(HtmlLocator.role('button', { name: /^All$/ }))
						.toHaveAttribute('aria-pressed', 'true')
					yield* p
						.expect(
							HtmlLocator.role('spinbutton', {
								name: 'Stored item 54 inventory',
							})
						)
						.toBeAbsent()
					yield* p.click(HtmlLocator.role('button', { name: /^Next$/ }))
					yield* p
						.expect(
							HtmlLocator.role('spinbutton', {
								name: 'Stored item 54 inventory',
							})
						)
						.toHaveValue('55')
					yield* p.click(HtmlLocator.role('button', { name: /^In this plan$/ }))
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Wood inventory' }))
						.toBeAbsent()
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Bars inventory' }))
						.toExist()
					yield* p.click(HtmlLocator.role('button', { name: /^All$/ }))
					yield* p.type(
						HtmlLocator.role('searchbox', { name: 'Search inventory' }),
						'wood'
					)
					yield* p.type(
						HtmlLocator.role('spinbutton', { name: 'Wood inventory' }),
						'47'
					)
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Wood')]
					).toBe(47)
					yield* follow(p, HtmlLocator.role('link', { name: 'Planner' }))
					yield* p.expect(modal).toBeAbsent()
					yield* p.expect(wood).toBeAbsent()
					yield* p.type(
						HtmlLocator.role('combobox', { name: 'Search an item to craft' }),
						'barstool'
					)
					yield* p.click(HtmlLocator.role('option', { name: /^Barstool$/ }))
					yield* p.click(HtmlLocator.role('button', { name: /^Add$/ }))
					yield* p.expect(wood).toHaveValue('47')
					yield* p.click(HtmlLocator.role('button', { name: 'Remove Helmet' }))
					yield* p.click(
						HtmlLocator.role('button', { name: 'Remove Barstool' })
					)
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						...stock,
						Wood: 47,
					})
					yield* p
						.expect(HtmlLocator.role('link', { name: 'Inventory, 56 items' }))
						.toExist()
				})
		)

		it.effect(
			'confirms clearing stock and flame progress, preserves the plan and altar progress, and discards stale craft undo',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					registry.set(SavedPlans.family(game.id), {
						...helmetPlan,
						recipeChoice: { [itemId('Bars')]: recipeId('bars') },
						gather: [itemId('Wood')],
						inventory: {
							[itemId('Ore')]: 31,
							[itemId('Wood')]: 8,
							[itemId('Coal')]: 0,
							[itemId('progress:flame:3')]: 1,
							[itemId('progress:altar:2')]: 1,
						},
					})
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p.click(HtmlLocator.role('button', { name: 'Record Bars' }))
					yield* p.click(HtmlLocator.role('button', { name: /^Record$/ }))
					const before = registry.get(SavedPlans.family(game.id))
					const open = HtmlLocator.role('link', { name: 'Inventory' })
					const clear = HtmlLocator.role('button', { name: 'Clear inventory' })
					const confirm = HtmlLocator.role('button', {
						name: 'Clear all items',
					})
					yield* follow(p, open)
					yield* p.click(clear)
					expect(registry.get(SavedPlans.family(game.id))).toEqual(before)
					yield* p.click(HtmlLocator.role('button', { name: 'Keep inventory' }))
					expect(registry.get(SavedPlans.family(game.id))).toEqual(before)
					yield* p.expect(confirm).toBeAbsent()
					yield* p.click(clear)
					yield* follow(p, HtmlLocator.role('link', { name: 'Planner' }))
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Undo' }))
						.toExist()
					yield* follow(p, open)
					yield* p.expect(confirm).toBeAbsent()
					yield* p.click(HtmlLocator.role('button', { name: /^In this plan$/ }))
					yield* p.type(
						HtmlLocator.role('searchbox', { name: 'Search inventory' }),
						'Bars'
					)
					yield* p.click(clear)
					yield* p.click(confirm)
					expect(registry.get(SavedPlans.family(game.id))).toEqual({
						...before,
						inventory: { 'progress:altar:2': 1 },
					})
					yield* p
						.expect(HtmlLocator.role('heading', { name: /^Inventory$/ }))
						.toBeFocused()
					yield* p
						.expect(HtmlLocator.role('searchbox', { name: 'Search inventory' }))
						.toHaveValue('')
					yield* p.expect(clear).toBeDisabled()
					yield* p
						.expect(
							Locator.text(
								'Inventory cleared. Your crafting targets are unchanged.'
							)
						)
						.toExist()
					yield* follow(p, HtmlLocator.role('link', { name: 'Planner' }))
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Undo' }))
						.toBeAbsent()
					registry.set(SavedPlans.family(game.id), {
						...before,
						inventory: { 'progress:flame:2': 1, 'progress:flame:3': 1 },
					})
					yield* follow(p, open)
					yield* p.expect(clear).toBeDisabled(false)
					yield* p.click(clear)
					yield* p.click(confirm)
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({})
					yield* p.expect(clear).toBeDisabled()
				})
		)

		it.effect(
			'keeps craft undo on import cancellation but clears it on replacement',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p.click(HtmlLocator.role('button', { name: 'Record Bars' }))
					yield* p.click(HtmlLocator.role('button', { name: /^Record$/ }))
					const recorded = registry.get(SavedPlans.family(game.id))
					const undo = HtmlLocator.role('button', { name: 'Undo' })
					yield* p.expect(undo).toExist()
					yield* follow(p, HtmlLocator.role('link', { name: 'Inventory' }))
					const snapshot = new File(
						[
							JSON.stringify({
								version: 1,
								game: game.id,
								exportedAt: '2026-12-07T12:00:00Z',
								language: 'en_us',
								radius: 50,
								containers: [
									{
										id: containerId('player'),
										name: 'Backpack',
										kind: 'backpack',
										items: [
											{ id: exportItemId('Ore'), name: 'Minerai', qty: 17 },
										],
									},
								],
							}),
						],
						'inventory.json',
						{ type: 'application/json' }
					)
					for (const replace of [false, true]) {
						yield* p.click(
							HtmlLocator.role('button', { name: 'Import inventory' })
						)
						yield* p.change(HtmlLocator.label('Inventory export file'), {
							files: [snapshot],
						})
						yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
						yield* p.click(
							HtmlLocator.role('button', { name: 'Review replacement' })
						)
						expect(registry.get(SavedPlans.family(game.id))).toEqual(recorded)
						yield* p.click(
							HtmlLocator.role('button', {
								name: replace ? /^Replace inventory$/ : 'Cancel import',
							})
						)
						if (!replace) {
							expect(registry.get(SavedPlans.family(game.id))).toEqual(recorded)
							yield* follow(p, HtmlLocator.role('link', { name: 'Planner' }))
							yield* p.expect(undo).toExist()
							yield* follow(p, HtmlLocator.role('link', { name: 'Inventory' }))
						}
					}
					yield* p
						.expect(
							Locator.text(
								'Inventory replaced. Your crafting targets are unchanged.'
							)
						)
						.toExist()
					yield* follow(p, HtmlLocator.role('link', { name: 'Planner' }))
					yield* p.expect(undo).toBeAbsent()
					expect(registry.get(SavedPlans.family(game.id))).toEqual({
						...recorded,
						inventory: { Ore: 17 },
					})
				})
		)

		it.effect(
			'clears completed targets without clearing stock or recipe choices',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const saved: SavedPlan = {
						...helmetPlan,
						inventory: {
							[itemId('Helmet')]: 2,
							[itemId('Ore')]: 9,
							[itemId('Wood')]: 13,
						},
						recipeChoice: { [itemId('Bars')]: recipeId('bars') },
						ingredientChoice: { [itemId('Parts')]: itemId('Bones') },
						gather: [itemId('Wood')],
					}
					registry.set(SavedPlans.family(game.id), saved)
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					yield* p.expect(Locator.text('Plan complete')).toExist()
					yield* p.click(HtmlLocator.role('button', { name: 'Clear targets' }))
					expect(registry.get(SavedPlans.family(game.id))).toEqual({
						...saved,
						targets: [],
						ingredientChoice: {},
						gather: [],
					})
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Clear targets' }))
						.toBeAbsent()
					yield* p
						.expect(HtmlLocator.role('link', { name: 'Inventory, 3 items' }))
						.toExist()
				})
		)

		it.effect(
			'records crafts from steps and the graph and undoes them newest first',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const inventory = () =>
						registry.get(SavedPlans.family(game.id)).inventory
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					const ore = HtmlLocator.role('spinbutton', {
						name: 'Ore owned',
					}).pipe(Locator.inside(Locator.tag('aside')))
					const record = HtmlLocator.role('button', { name: 'Record' })
					const undo = HtmlLocator.role('button', { name: 'Undo' })
					yield* p.type(ore, '9')

					// 7 Bars from a recipe that makes 5 is two crafts, so 6 Ore.
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p.click(HtmlLocator.role('button', { name: 'Record Bars' }))
					yield* p.click(HtmlLocator.role('button', { name: 'Items' }))
					yield* p.type(
						HtmlLocator.role('spinbutton', { name: 'Bars items to record' }),
						'7'
					)
					yield* p
						.expect(Locator.text('Adds '))
						.toHaveText('Adds 7 Bars · Uses 6 Ore')
					yield* p.click(record)
					expect(inventory()).toEqual({ Ore: 3, Bars: 7 })
					yield* p.expect(Locator.tag('ol')).toHaveText(/7 \/ 8/)

					// Two Helmets need 8 Bars; only the 7 owned are taken.
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p.mounted(TrackViewport, {
						_tag: 'Resized',
						left: 0,
						top: 0,
						width: 1000,
						height: 600,
					})
					const helmet = HtmlLocator.role('button', { name: /^Helmet,/ })
					const position = () => {
						const [x, y] = p.root
							.get(helmet)
							.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
							.map(Number)
						const [cx, cy, scale] = p.root
							.get(Locator.attr('transform', /^translate\(.+ scale\(/))
							.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
							.map(Number)
						return { x: cx! + x! * scale!, y: cy! + y! * scale!, scale }
					}
					const expectAnchored = () => {
						const after = position()
						expect(after.x).toBeCloseTo(beforeRecord.x)
						expect(after.y).toBeCloseTo(beforeRecord.y)
						expect(after.scale).toBe(beforeRecord.scale)
					}
					yield* p.keydown(
						HtmlLocator.role('button', { name: /^Helmet, 2 needed/ }),
						'Enter'
					)
					const beforeRecord = position()
					yield* p.click(
						record.pipe(Locator.inside(HtmlLocator.role('dialog')))
					)
					expect(inventory()).toEqual({ Ore: 3, Bars: 0, Helmet: 2 })
					expectAnchored()
					// The Bars and Ore the Helmets used up fold away until asked for.
					const usedBars = HtmlLocator.role('button', { name: /^Bars, / })
					yield* p.expect(usedBars).toBeAbsent()
					yield* p
						.expect(HtmlLocator.role('button', { name: /^Ore, / }))
						.toBeAbsent()
					yield* p
						.expect(
							Locator.text('Plan complete').pipe(
								Locator.inside(HtmlLocator.role('status'))
							)
						)
						.toExist()
					yield* p.click(
						HtmlLocator.role('button', { name: 'Show finished (2)' })
					)
					yield* p
						.expect(usedBars)
						.toHaveAccessibleName('Bars, 0 needed. Done. No more needed')
					expectAnchored()
					yield* p.click(HtmlLocator.role('tab', { name: 'Steps (0)' }))
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Done (2)' }))
						.toHaveAttribute('aria-expanded', 'true')
					yield* p.expect(Locator.tag('ol')).toHaveText(/Bars: no more needed/)
					yield* p
						.expect(Locator.text('Recorded '))
						.toHaveText('Recorded 2 Helmet, used 7 Bars')

					yield* p.click(undo)
					expect(inventory()).toEqual({ Ore: 3, Bars: 7, Helmet: 0 })
					// A Have edit is not undone; the craft before it still gives
					// back exactly what it took.
					yield* p.type(ore, '5')
					yield* p.click(undo)
					expect(inventory()).toEqual({ Ore: 11, Bars: 0, Helmet: 0 })
					yield* p.expect(undo).toBeAbsent()
				})
		)

		it.effect('shows a sidebar item in the graph or in steps', () =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				const saved = registry.get(SavedPlans.family(game.id))
				const focused = Locator.attr('aria-current', 'true')
				yield* p.click(
					HtmlLocator.role('button', {
						name: 'Collapse ingredients for Helmet',
					})
				)
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Ore, 6 needed/ }))
					.toBeAbsent()
				yield* p
					.expect(HtmlLocator.role('spinbutton', { name: 'Ore owned' }))
					.toExist()
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Steps (2)' }))
					.toExist()
				yield* p
					.expect(Locator.text('Total crafting time '))
					.toHaveText(
						'Total crafting time 2m, if every timed step runs one after another'
					)
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Show Ore in graph' })
				)
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Ore, 6 needed/ }))
					.toExist()
				yield* p.expect(HtmlLocator.role('dialog', { name: 'Ore' })).toExist()

				// A gathered item points at the steps that use it.
				yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Show Ore in steps' })
				)
				yield* p.expect(focused).toHaveText(/Craft 2× Bars/)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Show Helmet in steps' })
				)
				yield* p.expect(focused).toHaveText(/Craft 2× Helmet/)

				// From Uses, it opens the graph.
				yield* p.click(HtmlLocator.role('tab', { name: 'Uses' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Show Ore in graph' })
				)
				yield* p
					.expect(HtmlLocator.role('tab', { name: 'Graph' }))
					.toHaveAttribute('aria-selected', 'true')
				yield* p.expect(HtmlLocator.role('dialog', { name: 'Ore' })).toExist()
			})
		)

		it.effect(
			'shows the rounded total on graph and steps and updates it with the plan',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					const total = Locator.text('Total crafting time ')
					yield* p
						.expect(total)
						.toHaveText(
							'Total crafting time 2m, if every timed step runs one after another'
						)
					registry.set(Settings.family(game.id), { productionSpeed: 175 })
					yield* p
						.expect(total)
						.toHaveText(
							'Total crafting time 1m 9s, if every timed step runs one after another'
						)
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p
						.expect(total)
						.toHaveText(
							'Total crafting time 1m 9s, if every timed step runs one after another'
						)
					yield* p.click(HtmlLocator.role('button', { name: 'More for Bars' }))
					yield* p.type(
						HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
						'5'
					)
					yield* p
						.expect(total)
						.toHaveText(
							'Total crafting time 34s, if every timed step runs one after another'
						)
					yield* p.click(HtmlLocator.role('tab', { name: 'Graph' }))
					yield* p
						.expect(total)
						.toHaveText(
							'Total crafting time 34s, if every timed step runs one after another'
						)
					yield* p.click(HtmlLocator.role('tab', { name: 'Uses' }))
					yield* p.expect(total).toBeAbsent()
				})
		)

		it.effect.each([true, false])(
			'reports clipboard success %s and resets its label after two seconds',
			(ok) =>
				Effect.gen(function* () {
					const clipboard = vi.spyOn(navigator.clipboard, 'writeText')
					if (ok) clipboard.mockResolvedValue(undefined)
					else clipboard.mockRejectedValue(new Error('Clipboard refused'))
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					yield* p.click(HtmlLocator.role('button', { name: 'Copy link' }))
					expect(clipboard).toHaveBeenCalledWith(
						new URL(
							AppRoute.Planner.href({
								params: { gameId: game.id },
								search: {
									plan: { ...helmetPlan, settings: { productionSpeed: 100 } },
								},
							}),
							location.origin
						).href
					)
					yield* p
						.expect(
							HtmlLocator.role('button', {
								name: ok ? 'Link copied' : 'Copy the address bar instead',
							})
						)
						.toExist()
					yield* TestClock.adjust('2 seconds')
					yield* p
						.expect(HtmlLocator.role('button', { name: 'Copy link' }))
						.toExist()
				})
		)

		it.effect(
			'recomputes steps for owned counts, recipe choices, and gather overrides',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p
						.expect(Locator.tag('ol'))
						.toHaveText(/Craft 2× Bars → 10, 2 spare/)
					yield* p.expect(Locator.text('2m')).toExist()
					registry.set(Settings.family(game.id), { productionSpeed: 200 })
					yield* p.expect(Locator.text('1m')).toExist()
					yield* p.click(HtmlLocator.role('button', { name: 'More for Bars' }))
					yield* p.type(
						HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
						'5'
					)
					yield* p
						.expect(Locator.tag('ol'))
						.toHaveText(/Craft 1× Bars → 5, 2 spare/)
					yield* p.click(
						HtmlLocator.role('combobox', { name: 'Recipe for Bars' })
					)
					yield* p.click(
						HtmlLocator.role('option', { name: 'Furnace (makes 10)' })
					)
					expect(registry.get(SavedPlans.family(game.id)).recipeChoice).toEqual(
						{
							Bars: 'bars-furnace',
						}
					)
					yield* p.expect(Locator.tag('ol')).toHaveText(/2 Coal/)
					const barsStep = Locator.make('Bars crafting step', (root) =>
						Locator.tag('li')
							.all(root)
							.filter((node) => Locator.textOf(node).includes('Craft 1× Bars'))
					)
					yield* p.click(
						HtmlLocator.role('button', { name: 'Gather instead' }).pipe(
							Locator.inside(barsStep)
						)
					)
					expect(registry.get(SavedPlans.family(game.id)).gather).toEqual([
						'Bars',
					])
					yield* p.expect(Locator.tag('ol')).toHaveText(/Helmet/)
					yield* p.click(HtmlLocator.role('button', { name: 'Craft' }))
					expect(registry.get(SavedPlans.family(game.id)).gather).toEqual([])
				})
		)

		it.effect('browses uses and adds a target from a direct recipe', () =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(Planner, { gameId: game.id })
				yield* p.click(HtmlLocator.role('tab', { name: 'Uses' }))
				const search = HtmlLocator.role('combobox', {
					name: 'Search any item to see what it makes',
				})
				yield* p.type(search, 'bars')
				yield* p.click(HtmlLocator.role('option', { name: 'Bars' }))
				yield* p.expect(HtmlLocator.role('heading', { name: 'Bars' })).toExist()
				yield* p.click(HtmlLocator.role('button', { name: 'Plan 1' }))
				expect(registry.get(SavedPlans.family(game.id)).targets).toEqual([
					{ item: 'Helmet', qty: 3 },
				])
			})
		)
	}
)
