import { PlanTabs, SavedPlans } from '#state/SavedPlans'
import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'

import { emptyPlan } from '../fixtures.ts'
import { asGameId, itemId, planTabId, recipeId } from '../ids.ts'

it.effect('recipe choices are shared by every plan tab of a game', () =>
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
		})
		const second = planTabId('second')
		registry.set(tabs, {
			activeId: second,
			tabs: [
				...registry.get(tabs).tabs,
				{ id: second, name: 'Plan 2', plan: emptyPlan },
			],
		})
		expect(registry.get(saved).targets).toEqual([])
		expect(registry.get(saved).recipeChoice).toEqual({ Bars: 'bars' })

		registry.set(saved, {
			...registry.get(saved),
			recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') },
		})
		registry.set(tabs, {
			...registry.get(tabs),
			activeId: registry.get(tabs).tabs[0]!.id,
		})
		expect(registry.get(saved)).toEqual({
			...emptyPlan,
			targets: helmet,
			recipeChoice: { Bars: 'bars-furnace' },
		})
	}).pipe(Effect.provide(AtomRegistry.layer))
)
