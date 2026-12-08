import { AvoidLib } from 'libavoid-js'
// @vitest-environment node
import { beforeAll, expect, it } from 'vitest'

import {
	createGraphRouter,
	type Point,
} from '../../src/components/graphRouting.ts'

beforeAll(() => AvoidLib.load())

it('reroutes around a moved obstacle without changing the connected cards', () => {
	const router = createGraphRouter()
	const nodes = [
		{ item: 'ingredient', x: 0, y: 0 },
		{ item: 'obstacle', x: 310, y: 160 },
		{ item: 'craft', x: 650, y: 0 },
	]
	const edges = [{ from: 'ingredient', to: 'craft' }]
	try {
		const before = router.route({ nodes, edges })[0]!
		expect(before.every((p) => p.y === 40)).toBe(true)
		nodes[1]!.y = 0
		const after = router.route({ nodes, edges })[0]!
		expect(after).not.toEqual(before)
		expect(after[0]).toMatchObject({ x: 220, y: 40 })
		expect(after.at(-1)).toMatchObject({ x: 650, y: 40 })
		const inside = (p: Point, n: Point) =>
			p.x > n.x && p.x < n.x + 220 && p.y > n.y && p.y < n.y + 80
		for (let i = 1; i < after.length; i++) {
			const a = after[i - 1]!,
				b = after[i]!
			expect(a.x === b.x || a.y === b.y).toBe(true)
			const length = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y))
			for (let step = 0; step <= length; step++) {
				const t = length ? step / length : 0
				const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
				expect(nodes.some((node) => inside(p, node))).toBe(false)
			}
		}
	} finally {
		router.destroy()
	}
})
