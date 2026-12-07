import { AvoidLib, type ConnRef, type Router, type ShapeRef } from 'libavoid-js'

import type { RoutingInput } from './graphRoutingRpc.ts'

export const NODE_WIDTH = 220
export const NODE_HEIGHT = 64

export interface Point {
	readonly x: number
	readonly y: number
}

/** Owns one native router; moving cards reuses its visibility graph. */
export function createGraphRouter() {
	const A = AvoidLib.getInstance()
	let router: Router | undefined
	let topology = ''
	let shapes = new Map<string, { shape: ShapeRef; x: number; y: number }>()
	let connections: ConnRef[] = []
	return {
		route(graph: RoutingInput): ReadonlyArray<ReadonlyArray<Point>> {
			const nextTopology = JSON.stringify([
				graph.nodes.map((node) => node.item),
				graph.edges,
			])
			if (!router || topology !== nextTopology) {
				router?.delete()
				router = new A.Router(A.RouterFlag.OrthogonalRouting)
				// Crossing reduction can take tens of seconds on shared-ingredient
				// graphs. Keep obstacle avoidance and nudging, without that search.
				for (const [name, value] of [
					['shapeBufferDistance', 4],
					['idealNudgingDistance', 4],
					['segmentPenalty', 10],
					['crossingPenalty', 0],
					['reverseDirectionPenalty', 10],
				] as const)
					router.setRoutingParameter(A.RoutingParameter[name], value)
				for (const name of [
					'nudgeOrthogonalSegmentsConnectedToShapes',
					'nudgeOrthogonalTouchingColinearSegments',
					'nudgeSharedPathsWithCommonEndPoint',
				] as const)
					router.setRoutingOption(A.RoutingOption[name], true)
				shapes = new Map(
					graph.nodes.map(({ item, x, y }) => {
						const shape = router!.addShape({
							x,
							y,
							width: NODE_WIDTH,
							height: NODE_HEIGHT,
						})
						shape
							.addPin({
								classId: 1,
								x: 1,
								y: 0.5,
								directions: A.ConnDirFlag.ConnDirRight,
							})
							.setExclusive(false)
						shape
							.addPin({
								classId: 2,
								x: 0,
								y: 0.5,
								directions: A.ConnDirFlag.ConnDirLeft,
							})
							.setExclusive(false)
						return [item, { shape, x, y }]
					})
				)
				connections = graph.edges.map((edge) =>
					router!.addConnector(
						{ shape: shapes.get(edge.from)!.shape, pin: 1 },
						{ shape: shapes.get(edge.to)!.shape, pin: 2 }
					)
				)
				topology = nextTopology
			} else {
				for (const node of graph.nodes) {
					const previous = shapes.get(node.item)!
					if (previous.x === node.x && previous.y === node.y) continue
					router.moveShape(previous.shape, {
						x: node.x,
						y: node.y,
						width: NODE_WIDTH,
						height: NODE_HEIGHT,
					})
					previous.x = node.x
					previous.y = node.y
				}
			}
			router.processTransaction()
			return connections.map((connection) => connection.displayRoute())
		},
		destroy() {
			router?.delete()
			router = undefined
		},
	}
}

/** Round only orthogonal bends, within the router's four-unit clearance. */
export function roundedPath(points: ReadonlyArray<Point>): string {
	if (points.length === 0) return ''
	let d = `M ${points[0]!.x} ${points[0]!.y}`
	for (let i = 1; i < points.length - 1; i++) {
		const a = points[i - 1]!,
			b = points[i]!,
			c = points[i + 1]!
		const before = Math.hypot(b.x - a.x, b.y - a.y)
		const after = Math.hypot(c.x - b.x, c.y - b.y)
		const orthogonal =
			(a.x === b.x || a.y === b.y) && (b.x === c.x || b.y === c.y)
		const radius = orthogonal ? Math.min(10, before / 2, after / 2) : 0
		if (!radius) {
			d += ` L ${b.x} ${b.y}`
			continue
		}
		const x1 = b.x + ((a.x - b.x) * radius) / before
		const y1 = b.y + ((a.y - b.y) * radius) / before
		const x2 = b.x + ((c.x - b.x) * radius) / after
		const y2 = b.y + ((c.y - b.y) * radius) / after
		d += ` L ${x1} ${y1} Q ${b.x} ${b.y} ${x2} ${y2}`
	}
	return d + ` L ${points.at(-1)!.x} ${points.at(-1)!.y}`
}

/** Put quantity labels halfway along the route, not at a crowded bend. */
export function routeMidpoint(points: ReadonlyArray<Point>): Point | undefined {
	const lengths = points
		.slice(1)
		.map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y))
	let remaining = lengths.reduce((a, b) => a + b, 0) / 2
	for (let i = 0; i < lengths.length; i++) {
		if (remaining <= lengths[i]!) {
			const a = points[i]!,
				b = points[i + 1]!
			const t = lengths[i] ? remaining / lengths[i]! : 0
			return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
		}
		remaining -= lengths[i]!
	}
	return points[0]
}
