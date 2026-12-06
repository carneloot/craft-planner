import type { PlanNode } from './plan.ts'

/** Workshop Production Speed values the game offers, in percent. */
export const productionSpeeds = [25, 50, 75, 100, 125, 150, 175, 200] as const

/**
 * Seconds one batch takes, from the source's "M:SS" or "H:MM:SS". Instant
 * and unknown times are 0.
 */
export function batchSeconds(time: string | undefined): number {
	if (!time || !/^\d+(:\d{1,2})+$/.test(time.trim())) return 0
	return time
		.trim()
		.split(':')
		.reduce((total, part) => total * 60 + Number(part), 0)
}

/**
 * How long a step's crafts take one after another, in seconds. A speed of
 * 200% halves the time and 50% doubles it.
 */
export function stepSeconds(node: PlanNode, speedPercent: number): number {
	return (node.crafts * batchSeconds(node.recipe?.time)) / (speedPercent / 100)
}

/** "45s", "4:00", "1:12:30". */
export function formatDuration(seconds: number): string {
	const total = Math.round(seconds)
	if (total < 60) return `${total}s`
	const h = Math.floor(total / 3600)
	const m = Math.floor((total % 3600) / 60)
	const s = String(total % 60).padStart(2, '0')
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
