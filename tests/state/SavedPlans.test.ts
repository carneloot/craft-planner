import { migrateLegacyPlans, PlanTabs, SavedPlans } from '#state/SavedPlans'
import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'

import { emptyPlan } from '../fixtures.ts'
import { asGameId, itemId, planTabId, recipeId } from '../ids.ts'

it.effect(
	'recipe choices, ingredient choices and the gather list are shared by every plan tab of a game',
	() =>
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const gameId = asGameId('tabs-game')
			const tabs = PlanTabs.family(gameId)
			const saved = SavedPlans.family(gameId)
			const helmet = [{ item: itemId('Helmet'), qty: 2 }]
			registry.set(saved, {
				...emptyPlan,
				targets: helmet,
				recipeChoice: { [itemId('Bars')]: recipeId('bars') },
				ingredientChoice: { [itemId('Parts')]: itemId('Bones') },
				gather: [itemId('Wood')],
			})
			const second = planTabId('second')
			registry.set(tabs, {
				activeId: second,
				tabs: [
					...registry.get(tabs).tabs,
					{ id: second, name: 'Plan 2', plan: { targets: [] } },
				],
			})
			expect(registry.get(saved).targets).toEqual([])
			expect(registry.get(saved).recipeChoice).toEqual({ Bars: 'bars' })
			expect(registry.get(saved).ingredientChoice).toEqual({ Parts: 'Bones' })
			expect(registry.get(saved).gather).toEqual(['Wood'])

			registry.set(saved, {
				...registry.get(saved),
				recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') },
				ingredientChoice: { [itemId('Parts')]: itemId('Ore') },
				gather: [itemId('Ore')],
			})
			registry.set(tabs, {
				...registry.get(tabs),
				activeId: registry.get(tabs).tabs[0]!.id,
			})
			expect(registry.get(saved)).toEqual({
				...emptyPlan,
				targets: helmet,
				recipeChoice: { Bars: 'bars-furnace' },
				ingredientChoice: { Parts: 'Ore' },
				gather: ['Ore'],
			})
		}).pipe(Effect.provide(AtomRegistry.layer))
)

it('moves Plan 1 out of the old plan key and leaves only shared data', () => {
	const storage = new Map<string, string>()
	const fake = {
		get length() {
			return storage.size
		},
		key: (i: number) => [...storage.keys()][i] ?? null,
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => void storage.set(key, value),
	} as Storage
	const plan2 = { targets: [{ item: 'Barstool', qty: 6 }] }
	storage.set(
		'craft-planner:2:enshrouded',
		JSON.stringify({
			targets: [{ item: 'Helmet', qty: 2 }],
			recipeChoice: { Bars: 'bars-furnace' },
			ingredientChoice: { Parts: 'Bones' },
			gather: ['Wood'],
			inventory: { Ore: 3 },
		})
	)
	storage.set(
		'craft-planner:2:enshrouded:tabs',
		JSON.stringify({
			activeId: 'second',
			tabs: [
				{
					id: 'second',
					name: 'Plan 2',
					plan: {
						...plan2,
						recipeChoice: {},
						ingredientChoice: { Parts: 'Ore' },
						gather: ['Ore'],
						inventory: {},
					},
				},
				{ id: 'default', name: 'Plan 1' },
			],
		})
	)
	storage.set(
		'craft-planner:2:dont-starve-together',
		JSON.stringify({ ...emptyPlan, targets: [{ item: 'axe', qty: 1 }] })
	)
	storage.set('craft-planner:enshrouded:settings', '{"productionSpeed":200}')

	migrateLegacyPlans(fake)
	const migrated = new Map(storage)
	migrateLegacyPlans(fake)

	expect(storage).toEqual(migrated)
	expect(JSON.parse(storage.get('craft-planner:2:enshrouded')!)).toEqual({
		recipeChoice: { Bars: 'bars-furnace' },
		ingredientChoice: { Parts: 'Bones' },
		gather: ['Wood'],
		inventory: { Ore: 3 },
	})
	expect(JSON.parse(storage.get('craft-planner:2:enshrouded:tabs')!)).toEqual({
		activeId: 'second',
		tabs: [
			{ id: 'second', name: 'Plan 2', plan: plan2 },
			{
				id: 'default',
				name: 'Plan 1',
				plan: { targets: [{ item: 'Helmet', qty: 2 }] },
			},
		],
	})
	expect(
		JSON.parse(storage.get('craft-planner:2:dont-starve-together:tabs')!)
	).toEqual({
		activeId: 'default',
		tabs: [
			{
				id: 'default',
				name: 'Plan 1',
				plan: { targets: [{ item: 'axe', qty: 1 }] },
			},
		],
	})
	expect(storage.get('craft-planner:enshrouded:settings')).toBe(
		'{"productionSpeed":200}'
	)
})
