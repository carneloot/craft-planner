import { Effect, HashMap, Option, Order, Schema } from 'effect'
import { Query } from 'effect/ui'
import ELK, { type ELK as Elk, type ElkNode } from 'elkjs/lib/elk-api.js'
import ELKWorker from 'elkjs/lib/elk-worker.min.js?worker'

import { NODE_HEIGHT, NODE_WIDTH, Point } from './graphGeometry.ts'

export const LayoutInput = Schema.Struct({
	nodes: Schema.Array(Schema.String),
	/** Longest path to a final target, before completed or collapsed branches hide. */
	depths: Schema.Record(Schema.String, Schema.Number),
	edges: Schema.Array(
		Schema.Struct({
			from: Schema.String,
			to: Schema.String,
			label: Schema.String,
		})
	),
})
export type LayoutInput = typeof LayoutInput.Type

/** An edge label's centre and width. */
export const EdgeLabel = Schema.Struct({
	...Point.fields,
	width: Schema.Number,
})

export const GraphLayout = Schema.Struct({
	/** The input this layout was computed for. */
	graph: LayoutInput,
	/** The whole drawing, from the origin, with padding and labels. */
	width: Schema.Number,
	height: Schema.Number,
	positions: Schema.Record(Schema.String, Point),
	edges: Schema.Array(
		Schema.Struct({
			points: Schema.Array(Point),
			label: Schema.NullOr(EdgeLabel),
		})
	),
})
export type GraphLayout = typeof GraphLayout.Type

/** Compress only empty strips. Every occupied interval keeps its original size. */
function compactAxis(intervals: Array<[number, number]>) {
	const bands: Array<{ start: number; end: number }> = []
	intervals.sort(Order.mapInput(Order.Number, ([start]) => start))
	for (const [start, end] of intervals) {
		const previous = bands.at(-1)
		if (previous && start <= previous.end)
			previous.end = Math.max(previous.end, end)
		else bands.push({ start, end })
	}
	const gaps = bands.slice(1).map((band, i) => ({
		start: bands[i]!.end,
		size: band.start - bands[i]!.end,
	}))
	return (value: number) =>
		value -
		((bands[0]?.start ?? 24) - 24) -
		gaps.reduce(
			(removed, gap) =>
				removed +
				Math.max(0, gap.size - 14) *
					Math.max(0, Math.min(1, (value - gap.start) / gap.size)),
			0
		)
}

/** Cards, original ELK routes, and labels move through the same coordinate map. */
function compactLayout(
	graph: LayoutInput,
	reference: GraphLayout
): GraphLayout | undefined {
	const routes = HashMap.fromIterable(
		reference.graph.edges.map(
			(edge, i) => [[edge.from, edge.to], reference.edges[i]] as const
		)
	)
	const positions: Record<string, Point> = {}
	for (const id of graph.nodes) {
		const position = reference.positions[id]
		if (!position) return undefined
		positions[id] = position
	}
	const edges: Array<GraphLayout['edges'][number]> = []
	for (const edge of graph.edges) {
		const route = Option.getOrUndefined(
			HashMap.get(routes, [edge.from, edge.to])
		)
		// A topology outside the reference needs a fresh ELK layout.
		if (!route) return undefined
		edges.push(route)
	}
	const x: Array<[number, number]> = []
	const y: Array<[number, number]> = []
	for (const position of Object.values(positions)) {
		x.push([position.x, position.x + NODE_WIDTH])
		y.push([position.y, position.y + NODE_HEIGHT])
	}
	for (const edge of edges) {
		if (edge.label) {
			const label = edge.label
			x.push([label.x - label.width / 2 - 4, label.x + label.width / 2 + 4])
			y.push([label.y - 12, label.y + 12])
		}
		for (let i = 1; i < edge.points.length; i++) {
			const a = edge.points[i - 1]!,
				b = edge.points[i]!
			// Preserve separate wire lanes as well as card and label clearance.
			if (a.x === b.x) x.push([a.x - 3, a.x + 3])
			if (a.y === b.y) y.push([a.y - 3, a.y + 3])
		}
	}
	const mapX = compactAxis(x),
		mapY = compactAxis(y)
	const point = (p: Point): Point => ({ x: mapX(p.x), y: mapY(p.y) })
	return {
		graph,
		width: Math.max(24, ...x.map(([, end]) => mapX(end))) + 24,
		height: Math.max(24, ...y.map(([, end]) => mapY(end))) + 24,
		positions: Object.fromEntries(
			Object.entries(positions).map(([id, p]) => [id, point(p)])
		),
		edges: edges.map((edge, i) => ({
			points: edge.points.map(point),
			label:
				graph.edges[i]!.label && edge.label
					? { ...edge.label, ...point(edge.label) }
					: null,
		})),
	}
}

/** One column per ingredient depth; ELK owns placement, routing, and label clearance. */
export async function layoutGraph(
	elk: Elk,
	graph: LayoutInput,
	order: ReadonlyArray<string> = [],
	reference?: GraphLayout
): Promise<GraphLayout> {
	const compacted = reference && compactLayout(graph, reference)
	if (compacted) return compacted
	const ranks = new Map(order.map((item, i) => [item, i]))
	const nodes = [...graph.nodes].sort(
		(a, b) => (ranks.get(a) ?? order.length) - (ranks.get(b) ?? order.length)
	)
	const depths = [...new Set(nodes.map((item) => graph.depths[item]!))].sort(
		Order.flip(Order.Number)
	)
	const maxDepth = depths[0] ?? 0
	const result = await elk.layout<ElkNode>({
		id: 'crafting-plan',
		layoutOptions: {
			'elk.algorithm': 'layered',
			'elk.direction': 'RIGHT',
			'elk.layered.layering.strategy': 'LONGEST_PATH_SOURCE',
			'elk.partitioning.activate': 'true',
			'elk.edgeRouting': 'ORTHOGONAL',
			'elk.randomSeed': '1',
			'elk.padding': '[top=24,left=24,bottom=24,right=24]',
			'elk.spacing.nodeNode': '14',
			'elk.layered.spacing.nodeNodeBetweenLayers': '80',
			'elk.separateConnectedComponents': 'false',
			...(order.length > 0
				? {
						'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
						'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
						'elk.layered.crossingMinimization.greedySwitch.type': 'OFF',
					}
				: {}),
		},
		children: [
			...nodes.map((item) => ({
				id: item,
				width: NODE_WIDTH,
				height: NODE_HEIGHT,
				layoutOptions: {
					'elk.partitioning.partition': String(
						(maxDepth - graph.depths[item]!) * 2
					),
				},
			})),
			// Centered labels consume an ELK layer. Reserve it even when an edge
			// disappears, so a label cannot push only some same-depth cards right.
			...depths.slice(0, -1).map((depth) => ({
				id: `\u0000depth:${depth}`,
				width: 0,
				height: 0,
				layoutOptions: {
					'elk.partitioning.partition': String((maxDepth - depth) * 2 + 1),
				},
			})),
		],
		edges: graph.edges.map((edge, i) => ({
			id: `edge-${i}`,
			sources: [edge.from],
			targets: [edge.to],
			labels: edge.label
				? [
						{
							text: edge.label,
							width: edge.label.length * 6.5 + 10,
							height: 16,
						},
					]
				: [],
		})),
	})
	const edges = new Map(result.edges!.map((edge) => [edge.id, edge]))
	return {
		graph,
		width: result.width!,
		height: result.height!,
		positions: Object.fromEntries(
			result
				.children!.filter(({ id }) => Object.hasOwn(graph.depths, id))
				.map(({ id, x, y }) => [id, { x: x!, y: y! }])
		),
		edges: graph.edges.map((_, i) => {
			const edge = edges.get(`edge-${i}`)!
			const section = edge.sections![0]!
			const label = edge.labels?.[0]
			return {
				points: [
					section.startPoint,
					...(section.bendPoints ?? []),
					section.endPoint,
				],
				label: label
					? {
							x: label.x! + label.width! / 2,
							y: label.y! + label.height! / 2,
							width: label.width!,
						}
					: null,
			}
		}),
	}
}

/** Cache each visible drawing and its reference, independently of pan and zoom. */
export class LayoutGraph extends Query.Service<LayoutGraph>()('graph/Layout', {
	args: {
		graph: LayoutInput,
		order: Schema.Array(Schema.String),
		reference: Schema.optionalKey(GraphLayout),
	},
	success: GraphLayout,
	error: Schema.String,
	staleTime: 'Infinity',
}) {
	static readonly layer = this.toLayer(({ graph, order, reference }) =>
		Effect.acquireUseRelease(
			Effect.try({
				try: () => new ELK({ workerFactory: () => new ELKWorker() }),
				catch: () => 'Could not start graph layout worker',
			}),
			(elk) =>
				Effect.tryPromise({
					try: () => layoutGraph(elk, graph, order, reference),
					catch: () => 'Could not lay out crafting graph',
				}).pipe(
					Effect.timeout('10 seconds'),
					Effect.mapError(() => 'Could not lay out crafting graph')
				),
			(elk) => Effect.sync(() => elk.terminateWorker())
		)
	)
}
