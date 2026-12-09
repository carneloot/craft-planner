import { Record as Rec, Schema } from 'effect'

import type { PlanOptions } from '../plan.ts'
import { ItemId, Stack } from '../Recipe.ts'
import { PlanChoices } from './policy.ts'

/** What a saved plan asks the planner for. */
export const PlanRequest = Schema.Struct({
	...PlanChoices.fields,
	targets: Schema.Array(Stack),
	inventory: Schema.Record(ItemId, Schema.Number),
})
export type PlanRequest = typeof PlanRequest.Type

/**
 * Planner options for a saved plan. Flame levels already reached are gathered
 * instead of crafted again, unless the plan targets them. Active batches
 * affect planning, but never enter the plan's owned inventory.
 */
export function planOptions(
	request: PlanRequest,
	inProgress?: Readonly<Record<ItemId, number>>
): PlanOptions {
	const targets = new Set(request.targets.map((target) => target.item))
	const completedFlames = Rec.keys(request.inventory).filter(
		(item) =>
			/^progress:flame:\d+$/.test(item) &&
			request.inventory[item]! >= 1 &&
			!targets.has(item)
	)
	return {
		...request,
		inProgress,
		gather: [...request.gather, ...completedFlames],
	}
}
