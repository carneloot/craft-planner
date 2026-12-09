import { Schema } from 'effect'

export const NODE_WIDTH = 220
export const NODE_HEIGHT = 80

export const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number })
export type Point = typeof Point.Type

/** Round orthogonal bends without extending beyond their adjacent segments. */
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
