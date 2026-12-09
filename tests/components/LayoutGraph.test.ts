import ELK from 'elkjs/lib/elk.bundled.js'
import { expect, it } from 'vitest'

import {
	type GraphLayout,
	layoutGraph,
	type LayoutInput,
} from '../../src/components/LayoutGraph.ts'

it('keeps ELK routes and labels attached to their edges across branches and long connections', async () => {
	const graph: LayoutInput = {
		nodes: ['Ore', 'Bars', 'Helmet', 'Wood', 'Stool', 'Fiber\u0000Helmet'],
		depths: {
			Ore: 2,
			Bars: 1,
			Helmet: 0,
			Wood: 1,
			Stool: 0,
			'Fiber\u0000Helmet': 1,
		},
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
	expect(result.graph).toEqual(graph)
	expect(Object.keys(result.positions).sort()).toEqual([...graph.nodes].sort())
	expect(result.positions.Wood!.x).toBe(result.positions.Bars!.x)
	expect(result.positions['Fiber\u0000Helmet']!.x).toBe(
		result.positions.Bars!.x
	)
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

it('compacts remaining branches without reversing their visual order and restores that order on undo', async () => {
	const graph: LayoutInput = {
		nodes: ['A', 'B', 'C', 'X', 'Y', 'Z'],
		depths: { A: 1, B: 1, C: 1, X: 0, Y: 0, Z: 0 },
		edges: [
			{ from: 'A', to: 'Z', label: '4' },
			{ from: 'B', to: 'Y', label: '2' },
			{ from: 'C', to: 'X', label: '7' },
		],
	}
	// The visual order differs from both the item IDs and the edge order.
	const order = ['C', 'X', 'B', 'Y', 'A', 'Z']
	const elk = new ELK()
	const before = await layoutGraph(elk, graph, order)
	const smaller = await layoutGraph(
		elk,
		{
			nodes: graph.nodes.filter((item) => item !== 'B' && item !== 'Y'),
			depths: graph.depths,
			edges: graph.edges.filter((edge) => edge.from !== 'B'),
		},
		order
	)
	const restored = await layoutGraph(elk, graph, order)
	for (const result of [before, smaller, restored]) {
		expect(result.positions.C!.y).toBeLessThan(result.positions.A!.y)
		expect(result.positions.X!.y).toBeLessThan(result.positions.Z!.y)
		if (result.positions.B) {
			expect(result.positions.C!.y).toBeLessThan(result.positions.B.y)
			expect(result.positions.B.y).toBeLessThan(result.positions.A!.y)
			expect(result.positions.X!.y).toBeLessThan(result.positions.Y!.y)
			expect(result.positions.Y!.y).toBeLessThan(result.positions.Z!.y)
		}
		for (const [i, edge] of result.edges.entries()) {
			const input = result.graph.edges[i]!
			expect(edge.points[0]!.x).toBe(result.positions[input.from]!.x + 220)
			expect(edge.points.at(-1)!.x).toBe(result.positions[input.to]!.x)
		}
	}
	expect(smaller.positions.A!.y - smaller.positions.C!.y).toBeLessThan(
		before.positions.A!.y - before.positions.C!.y
	)
})

it('lays out an empty plan without invented nodes or connections', async () => {
	const result = await layoutGraph(new ELK(), {
		nodes: [],
		depths: {},
		edges: [],
	})
	expect(result.positions).toEqual({})
	expect(result.edges).toEqual([])
})

it('compacts the reference drawing with attached routes and labels, regardless of edge order or previous views', async () => {
	const graph: LayoutInput = {
		nodes: ['A', 'B', 'C', 'X', 'Y', 'Z'],
		depths: { A: 1, B: 1, C: 1, X: 0, Y: 0, Z: 0 },
		edges: [
			{ from: 'A', to: 'Z', label: '4' },
			{ from: 'B', to: 'Y', label: '2' },
			{ from: 'C', to: 'X', label: '7' },
		],
	}
	// Deliberately different from item and edge order, with empty strips to remove.
	const reference: GraphLayout = {
		graph,
		width: 744,
		height: 528,
		positions: {
			C: { x: 24, y: 24 },
			X: { x: 500, y: 24 },
			B: { x: 24, y: 224 },
			Y: { x: 500, y: 224 },
			A: { x: 24, y: 424 },
			Z: { x: 500, y: 424 },
		},
		edges: [464, 264, 64].map((y) => ({
			points: [
				{ x: 244, y },
				{ x: 500, y },
			],
			label: { x: 370, y, width: 16 },
		})),
	}
	const elk = new ELK()
	const before = await layoutGraph(elk, graph, [], reference)
	const smaller: LayoutInput = {
		nodes: ['A', 'C', 'X', 'Z'],
		depths: graph.depths,
		edges: [graph.edges[2]!, graph.edges[0]!],
	}
	const result = await layoutGraph(elk, smaller, [], reference)
	expect(result.positions).toEqual({
		C: { x: 24, y: 24 },
		X: { x: 296, y: 24 },
		A: { x: 24, y: 118 },
		Z: { x: 296, y: 118 },
	})
	expect(result.edges).toEqual(
		[64, 158].map((y) => ({
			points: [
				{ x: 244, y },
				{ x: 296, y },
			],
			label: { x: 270, y, width: 16 },
		}))
	)
	expect(result.height).toBeLessThan(before.height)
	expect(await layoutGraph(elk, graph, [], reference)).toEqual(before)
	// An edge absent from the reference must receive a real route, not be dropped.
	const connected = {
		...smaller,
		edges: [...smaller.edges, { from: 'C', to: 'Z', label: '9' }],
	}
	expect(await layoutGraph(elk, connected, [], reference)).toEqual(
		await layoutGraph(elk, connected)
	)
	const empty = { nodes: [], depths: {}, edges: [] }
	expect(await layoutGraph(elk, empty, [], reference)).toEqual({
		graph: empty,
		width: 48,
		height: 48,
		positions: {},
		edges: [],
	})
})
