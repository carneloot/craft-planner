import { PlanCode } from '#state/planLink'
import type { SavedPlan } from '#state/SavedPlans'
import { Option, Schema } from 'effect'
import { deflateSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'

import { itemId, recipeId } from '../ids.ts'

const encode = Schema.encodeSync(PlanCode)
const decode = Schema.decodeUnknownOption(PlanCode)

const plan: SavedPlan = {
	targets: [
		{ item: itemId('progress:flame:6'), qty: 1 },
		{ item: itemId('170689373'), qty: 25 },
	],
	recipeChoice: { [itemId('4294967295')]: recipeId('linen-hand-spindle') },
	gather: [itemId('group:any-wood')],
	inventory: { [itemId('123')]: 15, [itemId('456')]: 0 },
}

describe('PlanCode', () => {
	it('round-trips a plan and ingredient choices, dropping owned counts of 0', () => {
		const selected = {
			...plan,
			ingredientChoice: { 'group:any-fish-parts': '2244383765' },
		}
		const code = encode(selected)
		expect(code).toMatch(/^2[A-Za-z0-9_-]+$/)
		expect(Option.getOrThrow(decode(code))).toEqual({
			...selected,
			inventory: { '123': 15 },
		})
	})

	it('reads old links with manual positions without losing plan data', () => {
		const bytes = deflateSync(
			strToU8(
				JSON.stringify({
					...plan,
					nodePositions: { '170689373': { x: -120.5, y: 84 } },
				})
			)
		)
		const code = '2' + Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(bytes)
		expect(Option.getOrThrow(decode(code))).toEqual(plan)
	})

	it('keeps opaque non-ASCII item IDs intact for other games', () => {
		const accented = {
			...plan,
			targets: [{ item: itemId('Café Chest ✦'), qty: 2 }],
		}
		expect(Option.getOrThrow(decode(encode(accented)))).toEqual({
			...accented,
			inventory: { '123': 15 },
		})
	})

	it('includes world settings in the plan code', () => {
		const shared = { ...plan, settings: { productionSpeed: 200 } }
		expect(Option.getOrThrow(decode(encode(shared)))).toEqual({
			...shared,
			inventory: { '123': 15 },
		})
	})

	it('preserves completion quantities and rejects name-based version 1 links', () => {
		const completed = { ...plan, inventory: { '123': 15, '170689373': 25 } }
		expect(Option.getOrThrow(decode(encode(completed)))).toEqual({
			...completed,
		})
		const bytes = deflateSync(strToU8(JSON.stringify(plan)))
		const oldCode =
			'1' + Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(bytes)
		expect(Option.isNone(decode(oldCode))).toBe(true)
	})

	it('rejects links it cannot read', () => {
		const code = encode(plan)
		expect(Option.isNone(decode('3' + code.slice(1)))).toBe(true)
		expect(Option.isNone(decode(code.slice(0, -6)))).toBe(true)
		expect(Option.isNone(decode('2!!!'))).toBe(true)
		expect(Option.isNone(decode(''))).toBe(true)
	})

	it('rejects well-formed data that is not a plan', () => {
		const bytes = deflateSync(
			strToU8(JSON.stringify({ ...plan, targets: 'nope' }))
		)
		const code = '2' + Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(bytes)
		expect(Option.isNone(decode(code))).toBe(true)
	})
})
