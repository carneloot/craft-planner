import type { CraftNode } from '#domain/plan'
import { Recipe } from '#domain/Recipe'
import { stepDuration } from '#domain/time'
import { Duration, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { itemId, recipeId } from '../ids.ts'

const step = (crafts: number, time?: Duration.Duration): CraftNode => ({
	kind: 'craft',
	item: itemId('Bars'),
	needed: crafts * 10,
	fromInventory: 0,
	recipe: {
		id: recipeId('bars'),
		output: { item: itemId('Bars'), qty: 10 },
		inputs: [],
		stations: ['Smelter'],
		...(time ? { time } : {}),
	},
	crafts,
	surplus: 0,
	groupInventory: [],
})

describe('craft times', () => {
	it('decodes ISO durations and encodes them back to strings', () => {
		const data = {
			id: 'bars',
			output: { item: 'Bars', qty: 10 },
			inputs: [],
			stations: ['Smelter'],
		}
		const decode = Schema.decodeUnknownSync(Recipe)
		for (const [time, seconds] of [
			['PT0S', 0],
			['PT3M30S', 210],
			['PT1H', 3600],
			['PT1.25S', 1.25],
		] as const) {
			const recipe = decode({ ...data, time })
			expect(Duration.isDuration(recipe.time)).toBe(true)
			expect(Duration.toSeconds(recipe.time ?? Duration.zero)).toBe(seconds)
			expect(Schema.encodeSync(Recipe)(recipe)).toEqual({
				...data,
				time,
			})
		}
		expect(decode(data)).not.toHaveProperty('time')
		expect(() => decode({ ...data, time: '3:30' })).toThrow()
		expect(() => decode({ ...data, time: 210_000 })).toThrow()
	})

	it('multiplies by crafts and divides by the production speed', () => {
		// 3 batches of 3:30 at 100% is 10:30; 200% halves it, 50% doubles it.
		expect(stepDuration(step(3, Duration.seconds(210)), 100)).toEqual(
			Duration.seconds(630)
		)
		expect(stepDuration(step(3, Duration.seconds(210)), 200)).toEqual(
			Duration.seconds(315)
		)
		expect(stepDuration(step(3, Duration.seconds(210)), 50)).toEqual(
			Duration.seconds(1260)
		)
		expect(stepDuration(step(3, Duration.millis(1250)), 75)).toEqual(
			Duration.seconds(5)
		)
		expect(stepDuration(step(0, Duration.seconds(210)), 100)).toEqual(
			Duration.zero
		)
		expect(stepDuration(step(3, Duration.zero), 100)).toEqual(Duration.zero)
		expect(stepDuration(step(3), 100)).toEqual(Duration.zero)
		const gathered = { crafts: 0 }
		expect(stepDuration(gathered, 100)).toEqual(Duration.zero)
	})
})
