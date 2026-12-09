import { Schema } from 'effect'

import { NODE_HEIGHT, NODE_WIDTH, type Point } from './graphGeometry.ts'

const MIN_SCALE = 0.1
const MAX_SCALE = 3

/** The graph panel's position and size on the page. */
export const Box = Schema.Struct({
	left: Schema.Number,
	top: Schema.Number,
	width: Schema.Number,
	height: Schema.Number,
})
export type Box = typeof Box.Type

/** Where the graph's origin is drawn in the panel, and at what scale. */
export const Camera = Schema.Struct({
	x: Schema.Number,
	y: Schema.Number,
	scale: Schema.Number,
})
export type Camera = typeof Camera.Type

const clampScale = (scale: number) =>
	Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/** Shows the whole graph centred in the box, never above 100%. */
export function fitCamera(
	box: Box,
	graph: {
		readonly width: number
		readonly height: number
		readonly nodes: ReadonlyArray<unknown>
	}
): Camera {
	if (graph.nodes.length === 0)
		return { x: box.width / 2, y: box.height / 2, scale: 1 }
	const scale = clampScale(
		Math.min(box.width / graph.width, box.height / graph.height, 1)
	)
	return {
		scale,
		x: (box.width - graph.width * scale) / 2,
		y: (box.height - graph.height * scale) / 2,
	}
}

/**
 * Puts the node at `at` in the middle of the space left of its panel, zoomed
 * in to at least 100%.
 */
export function centreOn(
	box: Box,
	at: Point | undefined,
	camera: Camera
): Camera | undefined {
	if (!at) return undefined
	const scale = clampScale(Math.max(camera.scale, 1))
	const panel = box.width >= 640 ? 300 : 0
	return {
		scale,
		x: (box.width - panel) / 2 - (at.x + NODE_WIDTH / 2) * scale,
		y: box.height / 2 - (at.y + NODE_HEIGHT / 2) * scale,
	}
}

/** Scales by `factor` and keeps the graph point under (px, py) in place. */
export function zoomAround(
	camera: Camera,
	px: number,
	py: number,
	factor: number
): Camera {
	const scale = clampScale(camera.scale * factor)
	const ratio = scale / camera.scale
	return {
		scale,
		x: px - (px - camera.x) * ratio,
		y: py - (py - camera.y) * ratio,
	}
}

/**
 * Follows a pointer moving from `from` to `to`. One pointer pans. With a
 * second pointer held at `other`, the camera scales by the change in their
 * distance around their midpoint, and pans by the midpoint's movement.
 */
export function dragCamera(
	camera: Camera,
	box: Box,
	from: Point,
	to: Point,
	other: Point | undefined
): Camera {
	if (!other)
		return {
			...camera,
			x: camera.x + to.x - from.x,
			y: camera.y + to.y - from.y,
		}
	const before = Math.hypot(from.x - other.x, from.y - other.y)
	const after = Math.hypot(to.x - other.x, to.y - other.y)
	const zoomed = zoomAround(
		camera,
		(to.x + other.x) / 2 - box.left,
		(to.y + other.y) / 2 - box.top,
		before > 0 ? after / before : 1
	)
	return {
		...zoomed,
		x: zoomed.x + (to.x - from.x) / 2,
		y: zoomed.y + (to.y - from.y) / 2,
	}
}
