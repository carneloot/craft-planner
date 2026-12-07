import { PlanCode } from '#state/planLink'
import type { SavedPlan } from '#state/SavedPlans'
import { Option, Schema } from 'effect'
import { deflateSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'

const encode = Schema.encodeSync(PlanCode)
const decode = Schema.decodeUnknownOption(PlanCode)

const plan: SavedPlan = {
	targets: [
		{ item: 'Flame Level 6', qty: 1 },
		{ item: 'Copper Bars', qty: 25 },
	],
	recipeChoice: { Linen: 'linen-hand-spindle' },
	gather: ['Charcoal'],
	inventory: { Coal: 15, Salt: 0 },
}

describe('PlanCode', () => {
	it('round-trips a plan and arranged nodes, dropping owned counts of 0', () => {
		const arranged = {
			...plan,
			nodePositions: { 'Copper Bars': { x: -120.5, y: 84 } },
		}
		const code = encode(arranged)
		expect(code).toMatch(/^1[A-Za-z0-9_-]+$/)
		expect(Option.getOrThrow(decode(code))).toEqual({
			...arranged,
			inventory: { Coal: 15 },
		})
	})

	it('keeps non-ASCII item names intact', () => {
		const accented = { ...plan, targets: [{ item: 'Café Chest ✦', qty: 2 }] }
		expect(Option.getOrThrow(decode(encode(accented)))).toEqual({
			...accented,
			inventory: { Coal: 15 },
		})
	})

	it('includes world settings in the plan code', () => {
		const shared = { ...plan, settings: { productionSpeed: 200 } }
		expect(Option.getOrThrow(decode(encode(shared)))).toEqual({
			...shared,
			inventory: { Coal: 15 },
		})
	})

	it('preserves completion quantities in links and accepts older plans', () => {
		const completed = { ...plan, inventory: { Coal: 15, 'Copper Bars': 25 } }
		expect(Option.getOrThrow(decode(encode(completed)))).toEqual({
			...completed,
		})
		const bytes = deflateSync(strToU8(JSON.stringify(plan)))
		const oldCode =
			'1' + Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(bytes)
		expect(Option.getOrThrow(decode(oldCode))).toEqual(plan)
	})

	it('rejects links it cannot read', () => {
		const code = encode(plan)
		expect(Option.isNone(decode('2' + code.slice(1)))).toBe(true)
		expect(Option.isNone(decode(code.slice(0, -6)))).toBe(true)
		expect(Option.isNone(decode('1!!!'))).toBe(true)
		expect(Option.isNone(decode(''))).toBe(true)
	})

	it('rejects well-formed data that is not a plan', () => {
		const bytes = deflateSync(
			strToU8(JSON.stringify({ ...plan, targets: 'nope' }))
		)
		const code = '1' + Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(bytes)
		expect(Option.isNone(decode(code))).toBe(true)
	})
})
