import type { Plan, PlanNode } from '#domain/plan'
import { Graph, layout } from '@dagrejs/dagre'
import type { Html } from 'effect/ui/html'

import { formatQty } from './ui.ts'

const WIDTH = 220
const HEIGHT = 64
const PAD = 24

interface Laid {
	readonly width: number
	readonly height: number
	readonly nodes: ReadonlyArray<{ node: PlanNode; x: number; y: number }>
	readonly edges: ReadonlyArray<{
		id: string
		qty: number
		points: ReadonlyArray<{ x: number; y: number }>
	}>
}

const layouts = new WeakMap<Plan, Laid>()

/** Lays the plan out once per plan, ingredients left of what they make. */
function layoutPlan(plan: Plan): Laid {
	const cached = layouts.get(plan)
	if (cached) return cached
	const shown = plan.nodes.filter((node) => node.needed > 0)
	const shownEdges = plan.edges.filter((edge) => edge.qty > 0)
	const graph = new Graph()
	graph.setGraph({ rankdir: 'LR', nodesep: 14, ranksep: 80 })
	graph.setDefaultEdgeLabel(() => ({}))
	for (const node of shown)
		graph.setNode(node.item, { width: WIDTH, height: HEIGHT })
	for (const edge of shownEdges) graph.setEdge(edge.from, edge.to)
	layout(graph)
	const { width = 0, height = 0 } = graph.graph()
	const laid: Laid = {
		width: width + PAD * 2,
		height: height + PAD * 2,
		nodes: shown.map((node) => {
			const { x, y } = graph.node(node.item)
			return { node, x: x - WIDTH / 2 + PAD, y: y - HEIGHT / 2 + PAD }
		}),
		edges: shownEdges.map((edge) => ({
			id: `${edge.from}->${edge.to}`,
			qty: edge.qty,
			points: (graph.edge(edge.from, edge.to).points ?? []).map(
				(p: { x: number; y: number }) => ({
					x: p.x + PAD,
					y: p.y + PAD,
				})
			),
		})),
	}
	layouts.set(plan, laid)
	return laid
}

const truncate = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text

function subtitle(node: PlanNode) {
	if (node.recipe) {
		const where = node.recipe.stations.join(' + ') || 'By hand'
		return `Craft ${formatQty(node.crafts)}× · ${where}`
	}
	return node.gather > 0
		? `Gather ${formatQty(node.gather)}`
		: 'Covered by inventory'
}

/** The crafting tree: ingredients on the left flow into what they make. */
export function PlanGraph<M>(
	h: Html.H<M>,
	plan: Plan,
	targets: ReadonlySet<string>
) {
	const laid = layoutPlan(plan)
	return h.div.class('min-h-0 flex-1 overflow-auto').children(
		h.svg
			.attrs({
				width: String(laid.width),
				height: String(laid.height),
				viewBox: `0 0 ${laid.width} ${laid.height}`,
				role: 'img',
				'aria-label': `Crafting graph with ${laid.nodes.length} items`,
			})
			.class('mx-auto block h-auto max-w-full')
			.children(
				h.defs.children(
					h.marker
						.attrs({
							id: 'arrow',
							viewBox: '0 0 10 10',
							refX: '10',
							refY: '5',
							markerWidth: '6',
							markerHeight: '6',
							orient: 'auto',
						})
						.children(
							h.path.attrs({ d: 'M0 0L10 5L0 10z', fill: 'var(--color-muted)' })
						)
				),
				h.g.children(
					laid.edges.map((edge) => {
						const mid = edge.points[Math.floor(edge.points.length / 2)]
						return h.g.children(
							h.polyline.attrs({
								points: edge.points.map((p) => `${p.x},${p.y}`).join(' '),
								fill: 'none',
								stroke: 'var(--color-line)',
								'stroke-width': '1.5',
								'marker-end': 'url(#arrow)',
							}),
							mid &&
								h.svgText
									.attrs({
										x: String(mid.x),
										y: String(mid.y - 4),
										'text-anchor': 'middle',
										'font-size': '11',
										fill: 'var(--color-muted)',
									})
									.children(formatQty(edge.qty))
						)
					})
				),
				h.g.children(
					laid.nodes.map(({ node, x, y }) => {
						const stroke = targets.has(node.item)
							? 'var(--color-ember)'
							: node.recipe
								? 'var(--color-line)'
								: 'color-mix(in oklch, var(--color-moss) 50%, transparent)'
						return h.g.attr('transform', `translate(${x} ${y})`).children(
							h.rect.attrs({
								width: String(WIDTH),
								height: String(HEIGHT),
								rx: '8',
								fill: 'var(--color-panel)',
								stroke,
							}),
							h.svgText
								.attrs({
									x: '12',
									y: '26',
									'font-size': '13',
									fill: 'var(--color-text)',
								})
								.children(truncate(node.item, 24)),
							h.svgText
								.attrs({
									x: String(WIDTH - 12),
									y: '26',
									'text-anchor': 'end',
									'font-size': '13',
									'font-weight': '600',
									fill: 'var(--color-text)',
								})
								.children(formatQty(node.needed)),
							h.svgText
								.attrs({
									x: '12',
									y: '46',
									'font-size': '11',
									fill: node.recipe
										? 'var(--color-muted)'
										: 'var(--color-moss)',
								})
								.children(truncate(subtitle(node), 34))
						)
					})
				)
			)
	)
}
