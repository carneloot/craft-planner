import { Effect, Schema } from 'effect'
import { Query } from 'effect/ui'
import ELK, { type ELK as Elk, type ElkNode } from 'elkjs/lib/elk-api.js'
import ELKWorker from 'elkjs/lib/elk-worker.min.js?worker'

import { NODE_HEIGHT, NODE_WIDTH, Point } from './graphGeometry.ts'

export const LayoutInput = Schema.Struct({
	nodes: Schema.Array(Schema.String),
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

/** ELK owns automatic placement, orthogonal routing, and label clearance. */
export async function layoutGraph(
	elk: Elk,
	graph: LayoutInput
): Promise<GraphLayout> {
	const sources = new Set(graph.edges.map((edge) => edge.from))
	const result = await elk.layout<ElkNode>({
		id: 'crafting-plan',
		layoutOptions: {
			'elk.algorithm': 'layered',
			'elk.direction': 'RIGHT',
			'elk.edgeRouting': 'ORTHOGONAL',
			'elk.randomSeed': '1',
			'elk.padding': '[top=24,left=24,bottom=24,right=24]',
			'elk.spacing.nodeNode': '14',
			'elk.layered.spacing.nodeNodeBetweenLayers': '80',
			'elk.separateConnectedComponents': 'false',
		},
		children: graph.nodes.map((item) => ({
			id: item,
			width: NODE_WIDTH,
			height: NODE_HEIGHT,
			layoutOptions: {
				'elk.layered.layering.layerConstraint': sources.has(item)
					? 'NONE'
					: 'LAST',
			},
		})),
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
			result.children!.map(({ id, x, y }) => [id, { x: x!, y: y! }])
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

/** Cache each visible topology and its labels, independently of pan and zoom. */
export class LayoutGraph extends Query.Service<LayoutGraph>()('graph/Layout', {
	args: { graph: LayoutInput },
	success: GraphLayout,
	error: Schema.String,
	staleTime: 'Infinity',
}) {
	static readonly layer = this.toLayer(({ graph }) =>
		Effect.acquireUseRelease(
			Effect.try({
				try: () => new ELK({ workerFactory: () => new ELKWorker() }),
				catch: () => 'Could not start graph layout worker',
			}),
			(elk) =>
				Effect.tryPromise({
					try: () => layoutGraph(elk, graph),
					catch: () => 'Could not lay out crafting graph',
				}).pipe(
					Effect.timeout('10 seconds'),
					Effect.mapError(() => 'Could not lay out crafting graph')
				),
			(elk) => Effect.sync(() => elk.terminateWorker())
		)
	)
}
