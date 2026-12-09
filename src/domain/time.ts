import { Duration } from 'effect'

import type { Recipe } from './Recipe.ts'

/** Workshop Production Speed values the game offers, in percent. */
export const productionSpeeds = [25, 50, 75, 100, 125, 150, 175, 200] as const

/**
 * How long a step's crafts take one after another. A speed of
 * 200% halves the time and 50% doubles it. Unknown times count as zero.
 */
export function stepDuration(
	node: { readonly recipe?: Recipe; readonly crafts: number },
	speedPercent: number
): Duration.Duration {
	return Duration.times(
		node.recipe?.time ?? Duration.zero,
		(node.crafts * 100) / speedPercent
	)
}
