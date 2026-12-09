import ELK from 'elkjs/lib/elk.bundled.js'
import { expect, it } from 'vitest'

import {
	layoutGraph,
	type LayoutInput,
} from '../../src/components/LayoutGraph.ts'

it('keeps ELK routes and labels attached to their edges across branches and long connections', async () => {
	const graph: LayoutInput = {
		nodes: ['Ore', 'Bars', 'Helmet', 'Wood', 'Stool', 'Fiber\u0000Helmet'],
		edges: [
			{ from: 'Wood', to: 'Stool', label: '2' },
			{ from: 'Ore', to: 'Bars', label: '12/batch' },
			{ from: 'Bars', to: 'Helmet', label: '8' },
			{ from: 'Ore', to: 'Helmet', label: 'or' },
			{ from: 'Fiber\u0000Helmet', to: 'Helmet', label: '' },
		],
	}
	const elk = new ELK()
	const result = await layoutGraph(elk, graph)
	expect(await layoutGraph(elk, graph)).toEqual(result)
	expect(result.key).toBe(JSON.stringify(graph))
	expect(Object.keys(result.positions).sort()).toEqual([...graph.nodes].sort())
	expect(result.positions.Stool!.x).toBe(result.positions.Helmet!.x)
	expect(result.positions.Ore!.x).toBeLessThan(result.positions.Bars!.x)
	expect(result.positions.Bars!.x).toBeLessThan(result.positions.Helmet!.x)
	expect(result.edges).toHaveLength(graph.edges.length)
	for (const [i, edge] of result.edges.entries()) {
		const input = graph.edges[i]!
		const source = result.positions[input.from]!
		const target = result.positions[input.to]!
		expect(edge.points.length).toBeGreaterThanOrEqual(2)
		expect(edge.points[0]!.x).toBe(source.x + 220)
		expect(edge.points[0]!.y).toBeGreaterThan(source.y)
		expect(edge.points[0]!.y).toBeLessThan(source.y + 80)
		expect(edge.points.at(-1)!.x).toBe(target.x)
		expect(edge.points.at(-1)!.y).toBeGreaterThan(target.y)
		expect(edge.points.at(-1)!.y).toBeLessThan(target.y + 80)
		for (let j = 1; j < edge.points.length; j++) {
			const a = edge.points[j - 1]!,
				b = edge.points[j]!
			expect(a.x === b.x || a.y === b.y).toBe(true)
		}
		if (input.label === '') expect(edge.label).toBeNull()
		else {
			expect(edge.label).not.toBeNull()
			// A conservative label box must stay clear of every card, including
			// the direct Ore → Helmet route that skips the Bars layer.
			const { x, y } = edge.label!
			const halfWidth = input.label === '12/batch' ? 31 : 12
			for (const card of Object.values(result.positions))
				expect(
					x + halfWidth <= card.x ||
						x - halfWidth >= card.x + 220 ||
						y + 8 <= card.y ||
						y - 8 >= card.y + 80
				).toBe(true)
		}
	}
})

it('lays out an empty plan without invented nodes or connections', async () => {
	const result = await layoutGraph(new ELK(), { nodes: [], edges: [] })
	expect(result.positions).toEqual({})
	expect(result.edges).toEqual([])
})
