import { describe, expect, it } from 'vitest'

import type { PlanNode } from './plan.ts'
import { batchSeconds, formatDuration, stepSeconds } from './time.ts'

const step = (crafts: number, time?: string): PlanNode => ({
	item: 'Bars',
	needed: crafts * 10,
	fromInventory: 0,
	recipe: {
		id: 'bars',
		output: { item: 'Bars', qty: 10 },
		inputs: [],
		stations: ['Smelter'],
		...(time ? { time } : {}),
	},
	crafts,
	surplus: 0,
	gather: 0,
})

describe('craft times', () => {
	it('reads the source times and treats anything else as instant', () => {
		expect(batchSeconds('3:30')).toBe(210)
		expect(batchSeconds('12:05')).toBe(725)
		expect(batchSeconds('1:00:00')).toBe(3600)
		expect(batchSeconds('Instant')).toBe(0)
		expect(batchSeconds(undefined)).toBe(0)
	})

	it('multiplies by crafts and divides by the production speed', () => {
		// 3 batches of 3:30 at 100% is 10:30; 200% halves it, 50% doubles it.
		expect(stepSeconds(step(3, '3:30'), 100)).toBe(630)
		expect(stepSeconds(step(3, '3:30'), 200)).toBe(315)
		expect(stepSeconds(step(3, '3:30'), 50)).toBe(1260)
		expect(stepSeconds(step(3), 100)).toBe(0)
	})

	it('formats seconds, minutes and hours', () => {
		expect(formatDuration(45)).toBe('45s')
		expect(formatDuration(630)).toBe('10:30')
		expect(formatDuration(4350)).toBe('1:12:30')
	})
})
