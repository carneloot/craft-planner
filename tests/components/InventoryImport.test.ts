import type { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { emptyRoom, roomState } from '#state/Rooms'
import { SavedPlans } from '#state/SavedPlans'
import { expect, it, layer } from '@effect/vitest'
import { Effect, Result } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { collectionNotices } from '../../src/components/CollectionNotice.ts'
import { craftingActivities } from '../../src/components/CraftingActivity.ts'
import { InventoryImport } from '../../src/components/InventoryImport.ts'
import {
	type InventorySnapshot,
	inventoryPreview,
	readInventorySnapshot,
	replaceInventory,
	workstationInProgress,
} from '../../src/domain/inventory.ts'
import { planCrafting as planCraftingResult } from '../../src/domain/plan.ts'
import { catalogOf } from '../../src/domain/planning/catalog.ts'
import { game, helmetPlan, uiLayer } from '../fixtures.ts'
import {
	asRoomId,
	containerId,
	engineRecipeId,
	exportItemId,
	itemId,
	recipeId,
} from '../ids.ts'

const planCrafting = (...args: Parameters<typeof planCraftingResult>) =>
	Result.getOrThrow(planCraftingResult(...args))

const snapshot: InventorySnapshot = {
	version: 1,
	game: game.id,
	exportedAt: '2026-12-07T12:00:00Z',
	language: 'en_us',
	radius: 50,
	containers: [
		{
			id: containerId('player'),
			name: 'Your backpack',
			kind: 'backpack',
			items: [{ id: exportItemId('Ore'), name: 'Minerai', qty: 7 }],
		},
		{
			id: containerId('chest-1'),
			name: 'Chest 1',
			kind: 'chest',
			items: [
				{ id: exportItemId('Ore'), name: 'Material_T1_Ore', qty: 11 },
				{ id: exportItemId('Bars'), name: 'Bars', qty: 3 },
				{ id: exportItemId('localized'), name: 'Carvão', qty: 5 },
			],
		},
		{
			id: containerId('chest-2'),
			name: 'Chest 2',
			kind: 'chest',
			items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 100 }],
		},
	],
}

const file = (value: unknown) =>
	new File([JSON.stringify(value)], 'inventory.json', {
		type: 'application/json',
	})
const input = HtmlLocator.label('Inventory export file')
const saved = {
	...helmetPlan,
	inventory: { Wood: 91, Ore: 2, 'progress:flame:3': 1, 'progress:altar:2': 1 },
}

it('estimates whole output batches per workstation without pooling ingredients or owning output', () => {
	const data: GameData = {
		...game,
		recipes: [
			{
				id: recipeId('smelt'),
				stations: ['Smelter'],
				output: { item: itemId('Bars'), qty: 5 },
				inputs: [
					{ item: itemId('Ore'), qty: 3 },
					{ item: itemId('Coal'), qty: 2 },
				],
			},
		],
	}
	const exported: InventorySnapshot = {
		...snapshot,
		containers: [
			...snapshot.containers,
			...(
				[
					{
						id: 'first',
						state: 'running',
						stock: [
							['native-ore', 2],
							['native-ore', 6],
							['Coal', 5],
							['Bars', 9],
						],
					},
					{
						id: 'second',
						state: 'running',
						stock: [
							['Ore', 1],
							['Coal', 100],
						],
					},
					{
						id: 'third',
						state: 'running',
						stock: [
							['Ore', 5],
							['Coal', 8],
						],
					},
					{
						id: 'paused',
						state: 'paused',
						stock: [
							['Ore', 12],
							['Coal', 9],
						],
					},
					{
						id: 'excluded',
						state: 'running',
						stock: [
							['Ore', 300],
							['Coal', 200],
						],
					},
				] as const
			).map(({ id, state, stock }) => ({
				id: containerId(id),
				name: id,
				kind: 'workstation' as const,
				workstation: { state, recipeId: engineRecipeId('12345') },
				items: stock.map(([id, qty]) => ({
					id: exportItemId(id),
					name: id,
					qty,
				})),
			})),
		],
	}
	const preview = inventoryPreview(
		exported,
		[
			containerId('player'),
			containerId('first'),
			containerId('second'),
			containerId('third'),
			containerId('paused'),
		],
		{ [itemId('native-ore')]: itemId('Ore') },
		data
	)
	expect(preview.stations.map((station) => station.craftable)).toEqual([
		10, 0, 5, 20,
	])
	expect(workstationInProgress(preview.stations, data)).toEqual({ Bars: 20 })
	expect(
		workstationInProgress(
			preview.stations.map((station) => ({ ...station, state: 'idle' })),
			data
		)
	).toEqual({})
	expect(preview.inventory[itemId('Bars')]).toBe(9)
	expect(
		craftingActivities(preview.stations, data, false)[itemId('Bars')]
	).toMatchObject({
		label: 'Crafting ≈15',
		running: true,
	})
	expect(
		craftingActivities(preview.stations, data, false)[itemId('Bars')]?.detail
	).toContain('Paused at paused · ≈20 output from loaded ingredients')
	expect(
		craftingActivities(preview.stations, data, true)[itemId('Bars')]
	).toMatchObject({
		label: 'Sync paused · Last known craft',
		running: false,
	})
	expect(
		craftingActivities(
			preview.stations.map((station) => ({ ...station, state: 'paused' })),
			data,
			false
		)[itemId('Bars')]?.label
	).toBe('Paused ≈35')
	const ambiguous = inventoryPreview(
		exported,
		[containerId('first')],
		{ [itemId('native-ore')]: itemId('Ore') },
		game
	)
	expect(ambiguous.stations[0]?.craftable).toBeUndefined()
	expect(workstationInProgress(ambiguous.stations, game)).toEqual({})
	expect(
		craftingActivities(ambiguous.stations, game, false)[itemId('Bars')]?.label
	).toBe('Crafting')
	expect(
		craftingActivities(
			[...preview.stations, ...ambiguous.stations],
			data,
			false
		)[itemId('Bars')]?.label
	).toBe('Crafting')
})

it('does not double spend shared stock between weighted alternatives and exact ingredients', () => {
	const data: GameData = {
		...game,
		ingredientGroups: {
			[itemId('Fuel')]: {
				mode: 'batches' as const,
				costs: {
					'2': [
						{ item: itemId('Coal'), qty: 3 },
						{ item: itemId('Ore'), qty: 4 },
					],
				},
			},
		},
		recipes: [
			{
				id: recipeId('smelt'),
				stations: ['Smelter'],
				output: { item: itemId('Bars'), qty: 5 },
				inputs: [
					{ item: itemId('Fuel'), qty: 2 },
					{ item: itemId('Coal'), qty: 1 },
				],
			},
		],
	}
	const exported: InventorySnapshot = {
		...snapshot,
		containers: [
			{
				id: containerId('station'),
				name: 'Smelter',
				kind: 'workstation',
				workstation: { state: 'running', recipeId: engineRecipeId('12345') },
				items: [
					{ id: exportItemId('Coal'), name: 'Coal', qty: 10 },
					{ id: exportItemId('Ore'), name: 'Ore', qty: 4 },
				],
			},
		],
	}
	const preview = inventoryPreview(exported, [containerId('station')], {}, data)
	expect(
		craftingActivities(preview.stations, data, false)[itemId('Bars')]?.label
	).toBe('Crafting ≈15')
})

it.each([
	['running', '12345', 4, false, 'In workstation'],
	['paused', '12345', 4, false, 'In workstation'],
	['running', '12345', 4, true, 'Last known · In workstation'],
	['running', '12345', 3, false, 'Collect from storage'],
	['running', '98765', 4, false, 'Collect from storage'],
	['running', 'unknown', 4, false, 'Collect from storage'],
	['idle', '12345', 4, false, 'Collect from storage'],
] as const)(
	'distinguishes queued ingredients from stored output: %s %s %i stale=%s',
	(state, recipeId, qty, stale, label) => {
		const exported: InventorySnapshot = {
			...snapshot,
			containers: [
				{
					id: containerId('bag'),
					name: 'Bag',
					kind: 'backpack',
					items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 2 }],
				},
				{
					id: containerId('chest'),
					name: 'Chest',
					kind: 'chest',
					items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 1 }],
				},
				{
					id: containerId('station'),
					name: 'Smelter',
					kind: 'workstation',
					workstation: { state, recipeId: engineRecipeId(recipeId) },
					items: [
						{ id: exportItemId('Ore'), name: 'Ore', qty },
						{ id: exportItemId('Bars'), name: 'Bars', qty: 1 },
					],
				},
			],
		}
		const preview = inventoryPreview(
			exported,
			[containerId('bag'), containerId('chest'), containerId('station')],
			{},
			game
		)
		const plan = planCrafting(catalogOf(game.recipes), helmetPlan.targets, {
			...helmetPlan,
			inventory: preview.inventory,
		})
		const notices = collectionNotices(
			plan,
			preview.inventory,
			preview.access,
			stale,
			game
		)
		expect(notices[itemId('Bars')]?.label).toBe(label)
		expect(notices[itemId('Ore')]?.label).toBe(label)
		expect(notices[itemId('Helmet')]).toBeUndefined()
		if (state === 'running' && recipeId === '12345' && qty === 3) {
			expect(notices[itemId('Bars')]?.detail).toContain('1 Ore from Chest (1)')
			expect(notices[itemId('Bars')]?.detail).not.toContain('Smelter')
		}
	}
)

it('matches native IDs independently of names, with explicit manual overrides', () => {
	const exported: InventorySnapshot = {
		...snapshot,
		containers: [
			{
				id: containerId('player'),
				name: 'Your backpack',
				kind: 'backpack',
				items: [
					{ id: exportItemId('123'), name: 'Minerai', qty: 7 },
					{ id: exportItemId('123'), name: 'Material_T1_Ore', qty: 11 },
					{ id: exportItemId('456'), name: 'Ore', qty: 3 },
					{ id: exportItemId('789'), name: 'Ore', qty: 5 },
				],
			},
		],
	}
	const data: GameData = {
		...game,
		items: {
			[itemId('123')]: { name: 'Ore' },
			[itemId('456')]: { name: 'Ore' },
		},
		recipes: [
			{
				id: recipeId('smelt'),
				stations: [],
				output: { item: itemId('456'), qty: 1 },
				inputs: [{ item: itemId('123'), qty: 1 }],
			},
		],
	}
	const selected = exported.containers.map((container) => container.id)
	const preview = inventoryPreview(exported, selected, {}, data)
	expect(preview.inventory).toEqual({ '123': 18, '456': 3 })
	expect(preview.unknown).toEqual([
		{ id: exportItemId('789'), name: 'Ore', qty: 5, item: null },
	])
	expect(
		inventoryPreview(
			exported,
			selected,
			{ [itemId('123')]: itemId('456'), [itemId('789')]: itemId('123') },
			data
		).inventory
	).toEqual({ '123': 5, '456': 21 })
	expect(inventoryPreview(exported, [], {}, data).inventory).toEqual({})
})

it('imports group-only members under their own IDs, without a duplicate group count', () => {
	const data: GameData = {
		...game,
		ingredientGroups: {
			[itemId('Parts')]: {
				mode: 'oneKind' as const,
				members: [itemId('Ore'), itemId('Bars')],
			},
		},
		recipes: [
			{
				id: recipeId('dust'),
				output: { item: itemId('Dust'), qty: 1 },
				inputs: [{ item: itemId('Parts'), qty: 1 }],
				stations: [],
			},
		],
	}
	const preview = inventoryPreview(
		snapshot,
		[containerId('player'), containerId('chest-1')],
		{},
		data
	)
	expect(preview.inventory).toEqual({ Ore: 18, Bars: 3 })
	expect(preview.access[itemId('Ore')]).toEqual({
		accessible: 7,
		stored: [{ name: 'Chest 1', qty: 11 }],
	})
	expect(preview.unknown.map((item) => item.id)).toEqual(['localized'])
})

it.effect(
	'uses world flame strength without confusing altar upgrades or losing older progress',
	() =>
		Effect.gen(function* () {
			const data: GameData = {
				...game,
				recipes: [
					...game.recipes,
					...[2, 3, 8, 9, 10].map((level) => ({
						id: recipeId(`flame-${level}`),
						output: { item: itemId(`progress:flame:${level}`), qty: 1 },
						inputs: [],
						stations: [],
					})),
				],
			}
			const current = {
				Ore: 91,
				'progress:flame:3': 1,
				'progress:flame:10': 1,
				'progress:altar:2': 1,
			}
			for (const [serverProgress, expected] of [
				[
					{
						'1024': {
							level: 9,
							currentAltarCount: 14,
							currentHighestAltarLevel: 4,
						},
					},
					{
						Ore: 7,
						'progress:flame:2': 1,
						'progress:flame:3': 1,
						'progress:flame:8': 1,
						'progress:flame:9': 1,
						'progress:altar:2': 1,
					},
				],
				[
					{},
					{
						Ore: 7,
						'progress:flame:3': 1,
						'progress:flame:10': 1,
						'progress:altar:2': 1,
					},
				],
				[
					{ '1024': { level: 0 } },
					{
						Ore: 7,
						'progress:flame:3': 1,
						'progress:flame:10': 1,
						'progress:altar:2': 1,
					},
				],
				[
					{ a: { level: 8 }, b: { level: 9 } },
					{
						Ore: 7,
						'progress:flame:3': 1,
						'progress:flame:10': 1,
						'progress:altar:2': 1,
					},
				],
			] as const) {
				const decoded = yield* readInventorySnapshot(
					JSON.stringify({ ...snapshot, diagnostics: { serverProgress } }),
					game.id
				)
				const preview = inventoryPreview(
					decoded,
					[containerId('player')],
					{},
					data
				)
				expect(
					replaceInventory(current, preview.inventory, game.id, preview.flame)
				).toEqual(expected)
				// Clearing stock without a new world reading preserves progression.
				expect(replaceInventory(current, preview.inventory, game.id)).toEqual({
					...current,
					Ore: 7,
				})
			}
		})
)

layer(uiLayer(saved), { buildPerTest: true })('Inventory import', (it) => {
	it.effect(
		'previews flame strength and applies it only after confirming a manual import',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(InventoryImport, {
					gameId: game.id,
				}).pipe(
					Effect.provide(
						GetGame.toLayer(() =>
							Effect.succeed<GameData>({
								...game,
								items: {
									...game.items,
									...Object.fromEntries(
										[3, 9, 10].map((level) => [
											`progress:flame:${level}`,
											{ name: `Flame Level ${level}` },
										])
									),
								},
								recipes: [
									...game.recipes,
									...[3, 9, 10].map((level) => ({
										id: recipeId(`flame-${level}`),
										output: { item: itemId(`progress:flame:${level}`), qty: 1 },
										inputs: [],
										stations: [],
									})),
								],
							})
						)
					)
				)
				yield* p.change(input, {
					files: [
						file({
							...snapshot,
							containers: snapshot.containers.slice(0, 1),
							diagnostics: {
								serverProgress: {
									'1024': { level: 9, currentHighestAltarLevel: 4 },
								},
							},
						}),
					],
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				yield* p.expect(Locator.text('Flame Level 9')).toExist()
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				yield* p.click(
					HtmlLocator.role('button', { name: /^Replace inventory$/ })
				)
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...saved,
					inventory: {
						Ore: 7,
						'progress:flame:3': 1,
						'progress:flame:9': 1,
						'progress:altar:2': 1,
					},
				})
			})
	)

	it.effect(
		'keeps a prepared import unapplied while its room is disconnected',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				registry.set(roomState(game.id), {
					...emptyRoom,
					id: asRoomId('a'.repeat(32)),
					status: 'connected',
					inventory: saved.inventory,
				})
				const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
				yield* p.change(input, { files: [file(snapshot)] })
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				const replace = HtmlLocator.role('button', {
					name: /^Replace inventory/,
				})
				yield* p.expect(replace).toBeDisabled(false)
				registry.set(roomState(game.id), {
					...registry.get(roomState(game.id)),
					status: 'disconnected',
				})
				yield* p.expect(replace).toBeDisabled()
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual(
					saved.inventory
				)
				expect(p.root.emitted).toEqual([])
			})
	)

	it.effect(
		'previews selected containers, maps names, replaces counts, and never adds on reimport',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Import inventory' }))
					.toBeAbsent()
				yield* p.change(input, { files: [file(snapshot)] })
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				yield* p.change(
					HtmlLocator.role('checkbox', { name: 'Include Chest 2' }),
					{ checked: false }
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.expect(Locator.text('2 matched item types')).toExist()
				yield* p.type(
					HtmlLocator.role('combobox', { name: 'Match Carvão' }),
					'Coal'
				)
				yield* p.click(HtmlLocator.role('option', { name: /^Coal$/ }))
				yield* p.expect(Locator.text('3 matched item types')).toExist()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Adjust item matches' })
				)
				yield* p.type(
					HtmlLocator.role('combobox', { name: 'Match Bars' }),
					'Wood'
				)
				yield* p.click(HtmlLocator.role('option', { name: /^Wood$/ }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				expect(p.root.emitted).toEqual([])
				yield* p.click(
					HtmlLocator.role('button', { name: /^Replace inventory$/ })
				)
				const expected = {
					...saved,
					inventory: {
						Ore: 18,
						Wood: 3,
						Coal: 5,
						'progress:flame:3': 1,
						'progress:altar:2': 1,
					},
				}
				expect(registry.get(SavedPlans.family(game.id))).toEqual(expected)
				expect(p.root.emitted).toEqual([{ _tag: 'Replaced' }])
				yield* p.change(input, { files: [file(snapshot)] })
				yield* p.change(
					HtmlLocator.role('checkbox', { name: 'Include Chest 2' }),
					{ checked: false }
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				yield* p
					.expect(
						Locator.text(
							'0 changed plan items · 0 added items · 0 removed items'
						)
					)
					.toExist()
				yield* p.click(
					HtmlLocator.role('button', { name: /^Replace inventory$/ })
				)
				expect(registry.get(SavedPlans.family(game.id))).toEqual(expected)
			})
	)

	it.effect(
		'rejects malformed files and cancels previews without changing inventory',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
				yield* p.change(input, { files: [file({ ...snapshot, version: 9 })] })
				yield* p.expect(HtmlLocator.role('alert')).toExist()
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				yield* p.change(input, { files: [file(snapshot)] })
				yield* p.click(HtmlLocator.role('button', { name: 'Cancel import' }))
				yield* p.expect(Locator.text('2 matched item types')).toBeAbsent()
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				expect(p.root.emitted).toEqual([{ _tag: 'Cancelled' }])
				yield* p.change(input, {
					files: [
						file({
							...snapshot,
							containers: [
								{
									id: containerId('unknown'),
									name: 'Unknown chest',
									kind: 'chest',
									items: [
										{
											id: exportItemId('toString'),
											name: 'Unknown resource',
											qty: 4,
										},
									],
								},
							],
						}),
					],
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: 'Review replacement',
						})
					)
					.toBeDisabled()
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
			})
	)

	it.effect(
		'reviews plan changes first, with actual additions and removals, before writing',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
				yield* p.change(input, { files: [file(snapshot)] })
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Replace inventory/ }))
					.toBeAbsent()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				yield* p
					.expect(
						Locator.text('2 changed plan items · 1 added item · 1 removed item')
					)
					.toExist()
				const rows = p.root
					.all(HtmlLocator.role('listitem'))
					.map(Locator.textOf)
				expect(rows).toHaveLength(3)
				expect(rows[0]).toContain('Bars')
				expect(rows[0]).toContain('0 → 3')
				expect(rows[1]).toContain('Ore')
				expect(rows[1]).toContain('2 → 118')
				expect(rows[2]).toContain('Wood')
				expect(rows[2]).toContain('91 → 0')
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				expect(p.root.emitted).toEqual([])
				yield* p.click(
					HtmlLocator.role('button', {
						name: 'Replace inventory, skip 1 unmapped',
					})
				)
				expect(registry.get(SavedPlans.family(game.id))).toEqual({
					...saved,
					inventory: {
						Ore: 118,
						Bars: 3,
						'progress:flame:3': 1,
						'progress:altar:2': 1,
					},
				})
				expect(p.root.emitted).toEqual([{ _tag: 'Replaced' }])
			})
	)

	it.effect(
		'keeps the file and aliases when going back, and cancels review without writes',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const originalStorage = localStorage.getItem(
					`craft-planner:2:${game.id}`
				)
				const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
				yield* p.change(input, { files: [file(snapshot)] })
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.type(
					HtmlLocator.role('combobox', { name: 'Match Carvão' }),
					'Coal'
				)
				yield* p.click(HtmlLocator.role('option', { name: /^Coal$/ }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Back to matches' }))
				yield* p.expect(Locator.text('3 matched item types')).toExist()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Back to containers' })
				)
				yield* p.expect(Locator.text('Selected file: inventory.json')).toExist()
				yield* p.change(
					HtmlLocator.role('checkbox', { name: 'Include Chest 2' }),
					{ checked: false }
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.expect(Locator.text('3 matched item types')).toExist()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Adjust item matches' })
				)
				yield* p.expect(Locator.text('Carvão × 5 → Coal')).toExist()
				yield* p.type(
					HtmlLocator.role('combobox', { name: 'Match Ore' }),
					'Wood'
				)
				yield* p.click(HtmlLocator.role('option', { name: /^Wood$/ }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				yield* p.expect(Locator.text('2 → 0')).toExist()
				yield* p.expect(Locator.text('91 → 18')).toExist()
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				expect(p.root.emitted).toEqual([])
				yield* p.click(HtmlLocator.role('button', { name: 'Cancel import' }))
				expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				expect(localStorage.getItem(`craft-planner:2:${game.id}`)).toBe(
					originalStorage
				)
				expect(p.root.emitted).toEqual([{ _tag: 'Cancelled' }])
			})
	)

	it.effect('pages a 499-type matching list without losing mappings', () =>
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
			yield* p.change(input, {
				files: [
					file({
						...snapshot,
						containers: [
							{
								...snapshot.containers[0],
								items: Array.from({ length: 499 }, (_, i) => ({
									id: exportItemId(`id-${i}`),
									name: `Unknown ${i}`,
									qty: 1,
								})),
							},
						],
					}),
				],
			})
			yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
			yield* p.click(
				HtmlLocator.role('button', { name: 'Adjust item matches' })
			)
			expect(p.root.all(HtmlLocator.role('combobox'))).toHaveLength(20)
			yield* p.expect(Locator.text('Page 1 of 25')).toExist()
			yield* p.type(
				HtmlLocator.role('combobox', { name: 'Match Unknown 0' }),
				'Ore'
			)
			yield* p.click(HtmlLocator.role('option', { name: /^Ore$/ }))
			yield* p.click(HtmlLocator.role('button', { name: 'Next matches' }))
			yield* p.expect(Locator.text('Page 2 of 25')).toExist()
			yield* p
				.expect(HtmlLocator.role('combobox', { name: 'Match Unknown 20' }))
				.toExist()
			yield* p.click(HtmlLocator.role('button', { name: 'Previous matches' }))
			yield* p.expect(Locator.text('Unknown 0 × 1 → Ore')).toExist()
			expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
		})
	)
})

layer(
	uiLayer({
		...saved,
		inventory: { ...saved.inventory, [itemId('Helmet')]: 2 },
	}),
	{
		buildPerTest: true,
	}
)('Inventory review plan membership', (it) => {
	it.effect(
		'includes zero-demand plan nodes and follows the current saved targets',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(InventoryImport, { gameId: game.id })
				yield* p.change(input, { files: [file(snapshot)] })
				yield* p.click(HtmlLocator.role('button', { name: 'Match items' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				// Owning both Helmets makes Bars and Ore zero-demand nodes, not non-plan items.
				yield* p
					.expect(
						Locator.text(
							'3 changed plan items · 1 added item · 2 removed items'
						)
					)
					.toExist()
				const current = registry.get(SavedPlans.family(game.id))
				registry.set(SavedPlans.family(game.id), {
					...current,
					targets: [{ item: itemId('Barstool'), qty: 1 }],
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Back to matches' }))
				yield* p.click(
					HtmlLocator.role('button', { name: 'Review replacement' })
				)
				yield* p
					.expect(
						Locator.text('1 changed plan item · 1 added item · 2 removed items')
					)
					.toExist()
				const rows = p.root
					.all(HtmlLocator.role('listitem'))
					.map(Locator.textOf)
				expect(rows[0]).toContain('Wood')
				expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual(
					current.inventory
				)
			})
	)
})

it.effect(
	'rejects wrong games, invalid quantities, duplicate containers, and unsafe totals',
	() =>
		Effect.gen(function* () {
			for (const invalid of [
				{ ...snapshot, game: 'another-game' },
				...[
					undefined,
					{},
					{ state: 'unknown' },
					{ state: 'running', recipeId: 12345 },
				].map((workstation) => ({
					...snapshot,
					containers: [
						{
							id: containerId('station'),
							name: 'Kiln',
							kind: 'workstation',
							items: [],
							workstation,
						},
					],
				})),
				{
					...snapshot,
					containers: [
						{
							id: containerId('chest'),
							name: 'Chest',
							kind: 'chest',
							items: [],
							workstation: { state: 'running' },
						},
					],
				},
				{
					...snapshot,
					containers: [snapshot.containers[0], snapshot.containers[0]],
				},
				...[-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '7'].map((qty) => ({
					...snapshot,
					containers: [
						{
							id: containerId('1'),
							name: 'Chest',
							kind: 'chest',
							items: [{ id: exportItemId('ore'), name: 'Ore', qty }],
						},
					],
				})),
				{
					...snapshot,
					containers: [
						{
							id: containerId('1'),
							name: 'Chest',
							kind: 'chest',
							items: [
								{
									id: exportItemId('ore'),
									name: 'Ore',
									qty: Number.MAX_SAFE_INTEGER,
								},
								{ id: exportItemId('ore'), name: 'Ore', qty: 1 },
							],
						},
					],
				},
			]) {
				const result = yield* readInventorySnapshot(
					JSON.stringify(invalid),
					game.id
				).pipe(Effect.result)
				expect(result._tag).toBe('Failure')
			}
		})
)

it("counts a friend's backpack as owned, but not as stock the host can craft from", () => {
	const exported: InventorySnapshot = {
		...snapshot,
		containers: [
			{
				id: containerId('backpack:7'),
				name: 'Host backpack and action bar',
				kind: 'backpack',
				items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 2 }],
			},
			{
				id: containerId('backpack:8'),
				name: "Ember's backpack and action bar",
				kind: 'backpack',
				friend: true,
				craftingAccessible: false,
				items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 5 }],
			},
		],
	}
	const preview = inventoryPreview(
		exported,
		exported.containers.map((container) => container.id),
		{},
		game
	)
	expect(preview.inventory[itemId('Ore')]).toBe(7)
	expect(preview.access[itemId('Ore')]).toEqual({
		accessible: 2,
		stored: [{ name: "Ember's backpack and action bar", qty: 5 }],
	})
})
