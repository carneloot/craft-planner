import type { PlanOptions } from '../plan.ts'
import type { Stack } from '../Recipe.ts'
import type { PlanChoices } from './policy.ts'

/** What a saved plan asks the planner for. */
export interface PlanRequest extends PlanChoices {
	readonly targets: ReadonlyArray<Stack>
	readonly inventory: { readonly [item: string]: number }
}

/**
 * Planner options for a saved plan. Flame levels already reached are gathered
 * instead of crafted again, unless the plan targets them. Active batches
 * affect planning, but never enter the plan's owned inventory.
 */
export function planOptions(
	request: PlanRequest,
	inProgress?: Readonly<Record<string, number>>
): PlanOptions {
	const targets = new Set(request.targets.map((target) => target.item))
	const completedFlames = Object.keys(request.inventory).filter(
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
