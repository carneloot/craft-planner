import type { GameData } from '#domain/Recipe'
import { SavedPlans } from '#state/SavedPlans'
import { expect, layer, vi } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { TestClock } from 'effect/testing'
import { Query } from 'effect/ui'
import { BrowserHost } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import ELK from 'elkjs/lib/elk.bundled.js'

import { GetVisibleGraph } from '../../src/components/graphPlan.ts'
import { layoutGraph, LayoutGraph } from '../../src/components/LayoutGraph.ts'
import { PlanGraph } from '../../src/components/PlanGraph.ts'
import { TrackViewport } from '../../src/components/TrackViewport.ts'
import { GetGame } from '../../src/queries/GetGame.ts'
import { emptyPlan, game, helmetPlan, uiLayer } from '../fixtures.ts'
import { itemId, recipeId } from '../ids.ts'

const graph = HtmlLocator.role('img')
const bars = HtmlLocator.role('button', { name: /^Bars, 8 needed/ })
const connections = Locator.attr('marker-end', 'url(#arrow)')
const pointsOf = (path: string) => {
	const numbers = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
	return Array.from({ length: numbers.length / 2 }, (_, i) => [
		numbers[i * 2]!,
		numbers[i * 2 + 1]!,
	])
}

layer(
	Layer.merge(
		uiLayer(helmetPlan),
		LayoutGraph.toLayer(({ graph, order, reference }) =>
			Effect.promise(() =>
				layoutGraph(new ELK(), graph, order, reference)
			).pipe(Effect.delay('1 second'))
		)
	)
)('PlanGraph delayed layout', (it) => {
	it.effect(
		'waits for the new placement before centering a newly added target',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				yield* p.expect(Locator.text('Arranging crafting graph…')).toExist()
				yield* TestClock.adjust('1 second')
				yield* p.expect(Locator.text('Arranging crafting graph…')).toExist()
				yield* TestClock.adjust('1 second')
				yield* p.expect(bars).toExist()
				yield* p.mounted(TrackViewport, {
					_tag: 'Resized',
					left: 0,
					top: 0,
					width: 1000,
					height: 600,
				})
				const registry = yield* AtomRegistry.AtomRegistry
				registry.set(SavedPlans.family(game.id), {
					...helmetPlan,
					targets: [
						...helmetPlan.targets,
						{ item: itemId('Barstool'), qty: 1 },
					],
				})
				p.root.setProps({
					gameId: game.id,
					targets: [itemId('Helmet'), itemId('Barstool')],
					focus: { item: 'Barstool', seq: 1 },
				})
				yield* p.expect(Locator.text('Arranging crafting graph…')).toExist()
				yield* TestClock.adjust('1 second')
				yield* p.expect(Locator.text('Arranging crafting graph…')).toExist()
				yield* TestClock.adjust('1 second')
				const stool = HtmlLocator.role('button', { name: /^Barstool,/ })
				yield* p.expect(stool).toHaveAttribute('aria-pressed', 'true')
				const [x, y] = p.root
					.get(stool)
					.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
					.map(Number)
				const [cx, cy, scale] = p.root
					.get(Locator.attr('transform', /^translate\(.+ scale\(/))
					.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
					.map(Number)
				expect(cx! + (x! + 110) * scale!).toBeCloseTo(350)
				expect(cy! + (y! + 40) * scale!).toBeCloseTo(300)
			})
	)
})

layer(
	Layer.merge(
		uiLayer(helmetPlan),
		LayoutGraph.toLayer(() => Effect.fail('Layout failed'))
	)
)('PlanGraph layout failure', (it) => {
	it.effect(
		'reports an unavailable layout without discarding the saved plan',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				yield* p
					.expect(
						Locator.text('Graph layout unavailable. Reload to try again.')
					)
					.toExist()
				expect(
					(yield* AtomRegistry.AtomRegistry).get(SavedPlans.family(game.id))
				).toEqual(helmetPlan)
			})
	)
})

layer(uiLayer(helmetPlan), { buildPerTest: true })('PlanGraph', (it) => {
	it.effect(
		'lets the node panel scroll while keeping wheel zoom on graph contents',
		() =>
			Effect.gen(function* () {
				const container = document.createElement('div')
				yield* BrowserHost.mountEffect(
					PlanGraph,
					{
						gameId: game.id,
						targets: [itemId('Helmet')],
						focus: { item: 'Helmet', seq: 1 },
					},
					container
				)
				const context = yield* Effect.context<TestHost.TestHost>()
				yield* Effect.promise(() =>
					vi.waitFor(async () => {
						await Effect.runPromise(
							TestHost.settle.pipe(Effect.provideContext(context))
						)
						expect(container.querySelector('[role=dialog]')).not.toBeNull()
					})
				)
				const panel = container.querySelector('[role=dialog]')!
				const panelWheel = new WheelEvent('wheel', {
					deltaY: 240,
					bubbles: true,
					cancelable: true,
				})
				panel.querySelector('h3')!.dispatchEvent(panelWheel)
				expect(panelWheel.defaultPrevented).toBe(false)
				const graphWheel = new WheelEvent('wheel', {
					deltaY: 240,
					bubbles: true,
					cancelable: true,
				})
				container
					.querySelector('svg[aria-busy] rect')!
					.dispatchEvent(graphWheel)
				expect(graphWheel.defaultPrevented).toBe(true)
			})
	)

	it.effect(
		'keeps craft quantities visible alongside live activity and collection',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
					activities: {
						[itemId('Bars')]: {
							label: 'Crafting',
							detail: 'Crafting at Smelter',
							running: true,
						},
					},
					collections: {
						[itemId('Helmet')]: {
							label: 'Collect from storage',
							detail: 'Bars in chest',
						},
					},
				})
				yield* p.expect(Locator.text('Craft 2× · Smelter')).toExist()
				yield* p.expect(Locator.text('Craft 2× · By hand')).toExist()
				yield* p.expect(Locator.text('Crafting')).toExist()
				yield* p.expect(Locator.text('Collect from storage')).toExist()
			})
	)

	it.effect(
		'refits after crafting when Fit is re-enabled after collapse, but respects manual zoom',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				yield* p.mounted(TrackViewport, {
					_tag: 'Resized',
					left: 0,
					top: 0,
					width: 1000,
					height: 600,
				})
				const camera = Locator.attr('transform', /^translate\(.+ scale\(/)
				const before = p.root.get(camera).attrs!.transform
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for Bars' })
				)
				expect(p.root.get(graph).attrs!['aria-busy']).toBe('false')
				expect(p.root.get(camera).attrs!.transform).not.toBe(before)
				yield* p.click(HtmlLocator.role('button', { name: 'Fit to view' }))
				registry.set(SavedPlans.family(game.id), {
					...helmetPlan,
					inventory: { Bars: 8 },
				})
				yield* p.expect(bars).toHaveAccessibleName(/Covered by inventory$/)
				expect(p.root.get(graph).attrs!['aria-busy']).toBe('false')
				const [cx, cy, scale] = p.root
					.get(camera)
					.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
					.map(Number)
				const positions = ['Bars', 'Helmet'].map((item) =>
					p.root
						.get(HtmlLocator.role('button', { name: new RegExp(`^${item},`) }))
						.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
						.map(Number)
				)
				expect(
					cx! +
						((Math.min(...positions.map((p) => p[0]!)) +
							Math.max(...positions.map((p) => p[0]!)) +
							220) /
							2) *
							scale!
				).toBeCloseTo(500)
				expect(
					cy! +
						((Math.min(...positions.map((p) => p[1]!)) +
							Math.max(...positions.map((p) => p[1]!)) +
							80) /
							2) *
							scale!
				).toBeCloseTo(300)
				// Fit after expansion must leave room for the restored branch.
				registry.set(SavedPlans.family(game.id), helmetPlan)
				yield* p.expect(bars).toHaveAccessibleName(/Craft 2× · Smelter$/)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Expand ingredients for Bars' })
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Fit to view' }))
				const [undoX, , undoScale] = p.root
					.get(camera)
					.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
					.map(Number)
				const ore = p.root.get(
					HtmlLocator.role('button', { name: /^Ore, 6 needed/ })
				)
				const [oreX] = ore.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
				expect(undoX! + oreX! * undoScale!).toBeGreaterThanOrEqual(0)
				yield* p.click(HtmlLocator.role('button', { name: 'Zoom in' }))
				const zoomed = p.root.get(camera).attrs!.transform
				registry.set(SavedPlans.family(game.id), {
					...helmetPlan,
					inventory: { Bars: 8 },
				})
				yield* p.expect(bars).toHaveAccessibleName(/Covered by inventory$/)
				expect(p.root.get(graph).attrs!['aria-busy']).toBe('false')
				expect(p.root.get(camera).attrs!.transform).toBe(zoomed)
			})
	)

	it.effect(
		'enables Expand all only while manual collapse hides revealable items',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				const expand = HtmlLocator.role('button', { name: 'Expand all' })
				yield* p.expect(expand).toBeDisabled()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for Bars' })
				)
				yield* p.expect(expand).toBeDisabled(false)
				registry.set(SavedPlans.family(game.id), {
					...helmetPlan,
					inventory: { Bars: 8 },
				})
				yield* p.expect(expand).toBeDisabled()
				registry.set(SavedPlans.family(game.id), helmetPlan)
				yield* p.expect(expand).toBeDisabled(false)
				yield* p.click(expand)
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Ore, 6 needed/ }))
					.toExist()
				yield* p.expect(expand).toBeDisabled()
			})
	)

	it.effect(
		'keeps the toggled card in place while recalculating at fitted and manual zoom',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				const viewport = {
					_tag: 'Resized' as const,
					left: 20,
					top: 30,
					width: 1000,
					height: 600,
				}
				yield* p.mounted(TrackViewport, viewport)
				const camera = Locator.attr('transform', /^translate\(.+ scale\(/)
				const screenPosition = (item: string) => {
					const [x, y] = p.root
						.get(HtmlLocator.role('button', { name: new RegExp(`^${item},`) }))
						.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
						.map(Number)
					const [cx, cy, scale] = p.root
						.get(camera)
						.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
						.map(Number)
					return { x: cx! + x! * scale!, y: cy! + y! * scale!, scale }
				}
				const positions = new Map(
					p.root
						.all(Locator.attr('role', 'button'))
						.map((node) => [node.attrs?.['aria-label'], node.attrs?.style])
				)
				// Collapsing Bars must anchor Bars even with Helmet selected.
				yield* p.keydown(
					HtmlLocator.role('button', { name: /^Helmet,/ }),
					'Enter'
				)
				for (const adjusted of [false, true]) {
					yield* p.click(HtmlLocator.role('button', { name: 'Fit to view' }))
					if (adjusted) {
						yield* p.click(HtmlLocator.role('button', { name: 'Zoom in' }))
						yield* p.fire(graph, 'pointerdown', {
							pointerId: 1,
							x: 100,
							y: 100,
							button: 0,
							pointerType: 'mouse',
						})
						yield* p.fire(graph, 'pointermove', {
							pointerId: 1,
							x: 145,
							y: 120,
						})
						yield* p.fire(graph, 'pointerup', { pointerId: 1 })
					}
					for (const name of [
						'Collapse ingredients for Bars',
						'Expand ingredients for Bars',
						'Collapse ingredients for Helmet',
						'Expand ingredients for Helmet',
					]) {
						const item = name.endsWith('Bars') ? 'Bars' : 'Helmet'
						const before = screenPosition(item)
						yield* p.click(HtmlLocator.role('button', { name }))
						yield* p.expect(graph).toHaveAttribute('aria-busy', 'false')
						const anchored = screenPosition(item)
						expect(anchored.x).toBeCloseTo(before.x)
						expect(anchored.y).toBeCloseTo(before.y)
						expect(anchored.scale).toBe(before.scale)
						const after = p.root.get(camera).attrs!.transform
						yield* p.mounted(TrackViewport, viewport)
						expect(p.root.get(camera).attrs!.transform).toBe(after)
						const helmet = p.root.get(
							HtmlLocator.role('button', { name: /^Helmet,/ })
						)
						const original = positions.get(helmet.attrs?.['aria-label'])
						if (name.startsWith('Collapse'))
							expect(helmet.attrs?.style).not.toBe(original)
						else expect(helmet.attrs?.style).toBe(original)
					}
				}
			})
	)

	it.effect(
		'anchors the selection across inventory, recipe, and target updates',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				yield* p.mounted(TrackViewport, {
					_tag: 'Resized',
					left: 0,
					top: 0,
					width: 1000,
					height: 600,
				})
				const selected = HtmlLocator.role('button', { name: /^Bars,/ })
				yield* p.keydown(selected, 'Enter')
				const position = () => {
					const [x, y] = p.root
						.get(selected)
						.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
						.map(Number)
					const [cx, cy, scale] = p.root
						.get(Locator.attr('transform', /^translate\(.+ scale\(/))
						.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
						.map(Number)
					return { x: cx! + x! * scale!, y: cy! + y! * scale!, scale }
				}
				const before = position()
				const originalPlacement = p.root.get(selected).attrs!.style
				let moved = false
				const registry = yield* AtomRegistry.AtomRegistry
				for (const saved of [
					{ ...helmetPlan, inventory: { [itemId('Bars')]: 8 } },
					helmetPlan,
					{
						...helmetPlan,
						recipeChoice: { [itemId('Bars')]: recipeId('bars-furnace') },
					},
					{ ...helmetPlan, gather: [itemId('Bars')] },
					{
						...helmetPlan,
						targets: [
							{ item: itemId('Helmet'), qty: 3 },
							{ item: itemId('Barstool'), qty: 2 },
						],
					},
				]) {
					registry.set(SavedPlans.family(game.id), saved)
					yield* p.expect(graph).toHaveAttribute('aria-busy', 'false')
					const after = position()
					expect(after.x).toBeCloseTo(before.x)
					expect(after.y).toBeCloseTo(before.y)
					expect(after.scale).toBe(before.scale)
					moved ||= p.root.get(selected).attrs!.style !== originalPlacement
				}
				expect(moved).toBe(true)
				const camera = Locator.attr('transform', /^translate\(.+ scale\(/)
				const beforeRemoval = p.root.get(camera).attrs!.transform
				registry.set(SavedPlans.family(game.id), {
					...helmetPlan,
					targets: [{ item: itemId('Ore'), qty: 1 }],
				})
				yield* p.expect(selected).toBeAbsent()
				yield* p.expect(graph).toHaveAttribute('aria-busy', 'false')
				expect(p.root.get(camera).attrs!.transform).toBe(beforeRemoval)
				registry.set(SavedPlans.family(game.id), helmetPlan)
				yield* p.expect(selected).toExist()
				yield* p.expect(graph).toHaveAttribute('aria-busy', 'false')
				expect(p.root.get(camera).attrs!.transform).toBe(beforeRemoval)
			})
	)

	it.effect(
		'uses the fully expanded ELK order through completion, collapsed reloads, and undo',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const saved = {
					...helmetPlan,
					targets: ['Helmet', 'Barstool', 'A Bar'].map((item) => ({
						item: itemId(item),
						qty: 1,
					})),
				}
				registry.set(SavedPlans.family(game.id), saved)
				const reference = yield* GetVisibleGraph.get({
					gameId: game.id,
					request: { ...saved, inventory: {} },
					showFinished: true,
					collapsed: [],
				}).pipe(Effect.provide(Query.layer()))
				const expected = yield* Effect.promise(() =>
					layoutGraph(new ELK(), reference.layout)
				)
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: saved.targets.map(({ item }) => item),
				})
				const positions = (root = p.root) =>
					root.all(Locator.attr('style', /^translate:/)).flatMap((node) => {
						if (node.attrs?.role !== 'button') return []
						const [x, y] = node
							.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
							.map(Number)
						return [{ item: node.attrs!['aria-label']!.split(',')[0], x, y }]
					})
				const before = positions()
				expect(before).toHaveLength(6)
				for (const a of before)
					for (const b of before)
						if (
							a.x === b.x &&
							expected.positions[a.item!]!.y < expected.positions[b.item!]!.y
						)
							expect(a.y).toBeLessThan(b.y!)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for Bars' })
				)
				const collapsed = positions()
				expect(collapsed.find(({ item }) => item === 'Bars')!.x).toBe(
					collapsed.find(({ item }) => item === 'Wood')!.x
				)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Expand ingredients for Bars' })
				)
				for (const inventory of [
					{ [itemId('Bars')]: 4 },
					{ [itemId('Helmet')]: 1 },
					{},
				]) {
					registry.set(SavedPlans.family(game.id), { ...saved, inventory })
					yield* p.expect(graph).toHaveAttribute('aria-busy', 'false')
					const after = positions()
					const fresh = yield* HtmlPlay.make(PlanGraph, {
						gameId: game.id,
						targets: saved.targets.map(({ item }) => item),
						initialCollapsed: ['Bars'],
					})
					yield* fresh.expect(graph).toHaveAttribute('aria-busy', 'false')
					if (
						fresh.root.all(connections).length < p.root.all(connections).length
					)
						yield* fresh.click(
							HtmlLocator.role('button', { name: 'Expand all' })
						)
					yield* fresh.expect(graph).toHaveAttribute('aria-busy', 'false')
					expect(positions(fresh.root)).toEqual(after)
					for (const a of before)
						for (const b of before) {
							const nextA = after.find(({ item }) => item === a.item)
							const nextB = after.find(({ item }) => item === b.item)
							if (nextA && nextB) {
								if (a.x! < b.x!) expect(nextA.x).toBeLessThan(nextB.x!)
								if (a.x === b.x) expect(nextA.x).toBe(nextB.x)
							}
							if (
								a.x === b.x &&
								a.y! < b.y! &&
								nextA &&
								nextB &&
								nextA.x === nextB.x
							)
								expect(nextA.y).toBeLessThan(nextB.y!)
						}
				}
			})
	)

	it.effect(
		'keeps nested collapse choices until Expand all restores the graph',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				const ore = HtmlLocator.role('button', { name: /^Ore, 6 needed/ })
				const expandAll = HtmlLocator.role('button', { name: 'Expand all' })
				const original = p.root.all(connections).map((node) => node.attrs!.d)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for Bars' })
				)
				yield* p.expect(ore).toBeAbsent()
				yield* p.expect(bars).toHaveAccessibleName(/8 needed/)
				expect(p.root.all(connections)).toHaveLength(1)
				const fresh = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
					initialCollapsed: ['Bars'],
				})
				expect(
					fresh.root.all(connections).map((node) => node.attrs!.d)
				).toEqual(p.root.all(connections).map((node) => node.attrs!.d))
				const expandBars = HtmlLocator.role('button', {
					name: 'Expand ingredients for Bars',
				})
				yield* p.expect(expandBars).toHaveText('+1')
				expect(p.root.get(expandBars).attrs!['aria-expanded']).toBe('false')
				yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
				yield* p.click(
					HtmlLocator.role('button', {
						name: 'Collapse ingredients for Helmet',
					})
				)
				yield* p.expect(bars).toBeAbsent()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Expand ingredients for Helmet' })
				)
				yield* p.expect(bars).toExist()
				yield* p.expect(ore).toBeAbsent()
				yield* p.click(expandAll)
				yield* p.expect(ore).toExist()
				expect(p.root.all(connections).map((node) => node.attrs!.d)).toEqual(
					original
				)
				expect(
					p.root.emitted.filter((event) => event._tag !== 'ChangedCollapsed')
				).toEqual([])
			})
	)

	it.effect(
		'renders the supply chain and emits edits from a keyboard-opened panel',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				yield* p
					.expect(graph)
					.toHaveAccessibleName(
						'Crafting graph with 3 items. Drag to pan, scroll to zoom, click an item to edit.'
					)
				yield* p.keydown(bars, 'Enter')
				yield* p.expect(HtmlLocator.role('dialog', { name: 'Bars' })).toExist()
				yield* p.type(
					HtmlLocator.role('spinbutton', { name: 'Bars owned' }),
					'7'
				)
				yield* p.click(HtmlLocator.role('button', { name: 'Gather instead' }))
				yield* p.click(
					HtmlLocator.role('combobox', { name: 'Recipe for Bars' })
				)
				yield* p.click(
					HtmlLocator.role('option', { name: '2 Coal · Furnace · makes 10' })
				)
				yield* p.click(
					HtmlLocator.role('button', { name: 'See what it makes' })
				)
				expect(p.root.emitted).toEqual([
					{ _tag: 'RequestedOwned', item: 'Bars', value: '7' },
					{ _tag: 'RequestedGatherInstead', item: 'Bars' },
					{ _tag: 'RequestedRecipe', item: 'Bars', recipeId: 'bars-furnace' },
					{ _tag: 'RequestedUses', item: 'Bars' },
				])
				yield* p.keydown(HtmlLocator.role('dialog', { name: 'Bars' }), 'Escape')
				yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
			})
	)

	it.effect('splits or switches recipes from a card’s recipe menu', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(PlanGraph, {
				gameId: game.id,
				targets: [itemId('Helmet')],
			})
			yield* p.mounted(TrackViewport, {
				_tag: 'Resized',
				left: 0,
				top: 0,
				width: 1000,
				height: 600,
			})
			const menu = HtmlLocator.role('dialog', { name: 'Bars recipes' })
			yield* p.click(HtmlLocator.role('button', { name: '2 recipes for Bars' }))
			yield* p.expect(menu).toExist()
			// 8 Bars at 5 per craft is 2 crafts; a split starts with half.
			yield* p.click(
				HtmlLocator.role('button', {
					name: 'Split 2 Coal · Furnace · makes 10',
				})
			)
			yield* p.click(
				HtmlLocator.role('button', { name: 'Use 2 Coal · Furnace · makes 10' })
			)
			expect(p.root.emitted).toEqual([
				{
					_tag: 'RequestedRecipeShare',
					item: 'Bars',
					recipeId: 'bars-furnace',
					crafts: 1,
				},
				{ _tag: 'RequestedRecipe', item: 'Bars', recipeId: 'bars-furnace' },
			])
			yield* p.keydown(menu, 'Escape')
			yield* p.expect(menu).toBeAbsent()
		})
	)

	it.effect('zooms, pans without opening a node, and restores fit', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(PlanGraph, {
				gameId: game.id,
				targets: [itemId('Helmet')],
			})
			yield* p.mounted(TrackViewport, {
				_tag: 'Resized',
				left: 20,
				top: 30,
				width: 1000,
				height: 600,
			})
			const camera = Locator.attr('transform', /^translate\(.+ scale\(/)
			const fitted = p.root.get(camera).attrs?.transform
			const initialScale = Number(fitted!.match(/scale\(([^)]+)\)/)![1])
			yield* p.click(HtmlLocator.role('button', { name: 'Zoom in' }))
			expect(
				Number(
					p.root.get(camera).attrs!.transform!.match(/scale\(([^)]+)\)/)![1]
				)
			).toBeCloseTo(initialScale * 1.25)
			yield* p.click(HtmlLocator.role('button', { name: 'Zoom out' }))
			const restored = p.root
				.get(camera)
				.attrs!.transform!.match(/-?\d+(?:\.\d+)?/g)!
				.map(Number)
			fitted!
				.match(/-?\d+(?:\.\d+)?/g)!
				.map(Number)
				.forEach((value, i) => expect(restored[i]).toBeCloseTo(value))
			yield* p.fire(graph, 'pointerdown', {
				pointerId: 1,
				x: 100,
				y: 100,
				button: 0,
				pointerType: 'mouse',
			})
			yield* p.fire(graph, 'pointermove', { pointerId: 1, x: 145, y: 120 })
			yield* p.fire(graph, 'pointerup', { pointerId: 1 })
			expect(p.root.get(camera).attrs?.transform).not.toBe(fitted)
			yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
			yield* p.click(HtmlLocator.role('button', { name: 'Fit to view' }))
			expect(p.root.get(camera).attrs?.transform).toBe(fitted)
		})
	)

	it.effect(
		'pans when dragging a node without moving cards or editing, including cancelled gestures',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet')],
				})
				yield* p.mounted(TrackViewport, {
					_tag: 'Resized',
					left: 0,
					top: 0,
					width: 1000,
					height: 600,
				})
				yield* p.click(HtmlLocator.role('button', { name: 'Zoom in' }))
				const camera = Locator.attr('transform', /^translate\(.+ scale\(/)
				const beforeCamera = p.root.get(camera).attrs!.transform
				const before = p.root
					.get(bars)
					.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!
					.map(Number)
				const paths = () => p.root.all(connections).map((node) => node.attrs!.d)
				const originalPaths = paths()
				yield* p.fire(bars, 'pointerdown', {
					pointerId: 1,
					x: 100,
					y: 100,
					button: 0,
					pointerType: 'mouse',
				})
				yield* p.fire(graph, 'pointermove', { pointerId: 1, x: 150, y: 125 })
				expect(p.root.get(bars).attrs!.style).toBe(
					`translate:${before[0]}px ${before[1]}px`
				)
				expect(p.root.get(camera).attrs!.transform).not.toBe(beforeCamera)
				expect(paths()).toEqual(originalPaths)
				expect(p.root.emitted).toEqual([])
				yield* p.fire(graph, 'pointerup', { pointerId: 1 })
				expect(p.root.emitted).toEqual([])
				yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()

				for (const cancel of ['pointercancel', 'pinch'] as const) {
					yield* p.fire(bars, 'pointerdown', {
						pointerId: 2,
						x: 100,
						y: 100,
						button: 0,
						pointerType: 'touch',
					})
					yield* p.fire(graph, 'pointermove', { pointerId: 2, x: 120, y: 110 })
					if (cancel === 'pointercancel')
						yield* p.fire(graph, 'pointercancel', { pointerId: 2 })
					else {
						yield* p.fire(graph, 'pointerdown', {
							pointerId: 3,
							x: 200,
							y: 100,
							button: 0,
							pointerType: 'touch',
						})
						yield* p.fire(graph, 'pointermove', {
							pointerId: 3,
							x: 230,
							y: 100,
						})
						yield* p.fire(graph, 'pointerup', { pointerId: 3 })
					}
					yield* p.fire(graph, 'pointerup', { pointerId: 2 })
				}
				expect(p.root.emitted).toEqual([])
				expect(paths()).toEqual(originalPaths)
				yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
			})
	)
})

const fiberGame: GameData = {
	...game,
	ingredientGroups: {
		[itemId('Any Fiber')]: {
			mode: 'oneKind' as const,
			members: [itemId('Fiber'), itemId('Reed')],
		},
	},
	recipes: [
		{
			id: recipeId('wax'),
			output: { item: itemId('Wax'), qty: 1 },
			inputs: [{ item: itemId('Any Fiber'), qty: 2 }],
			stations: [],
		},
		{
			id: recipeId('string'),
			output: { item: itemId('String'), qty: 1 },
			inputs: [{ item: itemId('Any Fiber'), qty: 5 }],
			stations: [],
		},
	],
}

layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [
				{ item: itemId('Wax'), qty: 1 },
				{ item: itemId('String'), qty: 1 },
			],
		},
		'/',
		{
			...fiberGame,
			recipes: [
				...fiberGame.recipes,
				{
					id: recipeId('fiber'),
					output: { item: itemId('Fiber'), qty: 3 },
					inputs: [{ item: itemId('Ore'), qty: 2 }],
					stations: ['Mill'],
				},
			],
		}
	),
	{ buildPerTest: true }
)('PlanGraph craftable alternatives', (it) => {
	it.effect(
		'shows queued ingredient-group stock on its junction and details',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				registry.set(SavedPlans.family(game.id), {
					...emptyPlan,
					targets: [{ item: itemId('Wax'), qty: 1 }],
					inventory: { [itemId('Reed')]: 2 },
				})
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Wax')],
					collections: {
						[itemId('Any Fiber')]: {
							label: 'In workstation',
							detail: 'Loaded in station',
							queued: true,
						},
					},
				})
				const junction = HtmlLocator.role('button', { name: /^Any Fiber for / })
				yield* p.expect(junction).toHaveAccessibleName(/In workstation$/)
				yield* p.keydown(junction, 'Enter')
				yield* p
					.expect(
						HtmlLocator.role('note', {
							name: 'Any Fiber ingredients in workstation',
						})
					)
					.toExist()
			})
	)

	it.effect(
		'expands the selected alternative and recalculates when stock covers the group',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Wax'), itemId('String')],
				})
				const wax = HtmlLocator.role('button', { name: /^Any Fiber for Wax/ })
				const string = HtmlLocator.role('button', {
					name: /^Any Fiber for String/,
				})
				yield* p
					.expect(wax)
					.toHaveAccessibleName(/2 needed.*2 from planned crafts/)
				yield* p
					.expect(string)
					.toHaveAccessibleName(/5 needed.*5 from planned crafts/)
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fiber, 7 needed.*Craft 3× · Mill/,
						})
					)
					.toExist()
				yield* p
					.expect(
						HtmlLocator.role('button', { name: /^Ore, 6 needed.*Gather 6/ })
					)
					.toExist()
				registry.set(SavedPlans.family(game.id), {
					...emptyPlan,
					targets: [
						{ item: itemId('Wax'), qty: 1 },
						{ item: itemId('String'), qty: 1 },
					],
					inventory: { [itemId('Fiber')]: 1 },
				})
				// 1 Fiber pays no craft by itself, but goes into the crafted 7.
				yield* p
					.expect(string)
					.toHaveAccessibleName(/5 needed.*5 from planned crafts/)
				yield* p
					.expect(
						HtmlLocator.role('button', {
							name: /^Fiber, 7 needed.*Craft 2× · Mill/,
						})
					)
					.toExist()
				yield* p
					.expect(
						HtmlLocator.role('button', { name: /^Ore, 4 needed.*Gather 4/ })
					)
					.toExist()
				registry.set(SavedPlans.family(game.id), {
					...emptyPlan,
					targets: [
						{ item: itemId('Wax'), qty: 1 },
						{ item: itemId('String'), qty: 1 },
					],
					inventory: { [itemId('Reed')]: 7 },
				})
				yield* p.expect(wax).toHaveAccessibleName(/Covered by inventory$/)
				yield* p.expect(string).toHaveAccessibleName(/Covered by inventory$/)
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Fiber,/ }))
					.toBeAbsent()
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Ore,/ }))
					.toBeAbsent()
			})
	)
})

layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [{ item: itemId('Wax'), qty: 1 }],
			inventory: { [itemId('Ore')]: 1, [itemId('Coal')]: 2045 },
		},
		'/',
		{
			...fiberGame,
			recipes: [
				...fiberGame.recipes,
				{
					id: recipeId('fiber'),
					output: { item: itemId('Fiber'), qty: 1 },
					inputs: [{ item: itemId('Ore'), qty: 2 }],
					stations: [],
				},
				{
					id: recipeId('reed'),
					output: { item: itemId('Reed'), qty: 1 },
					inputs: [{ item: itemId('Coal'), qty: 3 }],
					stations: [],
				},
			],
		}
	),
	{ buildPerTest: true }
)('PlanGraph alternative inventory progress', (it) => {
	it.effect(
		'keeps surplus stock inside its card and partial stock proportional',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Wax')],
				})
				yield* p
					.expect(HtmlLocator.role('button', { name: /^Coal, 6 needed/ }))
					.toHaveAccessibleName(/Alternative · Covered by inventory$/)
				const widths = p.root
					.all(Locator.attr('height', '3'))
					.map((bar) => Number(bar.attrs!.width))
				expect(widths).toContain(49)
				expect(widths).toContain(196)
				expect(widths.every((width) => width > 0 && width <= 196)).toBe(true)
			})
	)
})

layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [
				{ item: itemId('Wax'), qty: 1 },
				{ item: itemId('String'), qty: 1 },
			],
			inventory: { [itemId('Fiber')]: 5 },
		},
		'/',
		fiberGame
	),
	{ buildPerTest: true }
)('PlanGraph one-kind fiber', (it) => {
	it.effect('pays each recipe from one kind instead of pooling stock', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(PlanGraph, {
				gameId: game.id,
				targets: [itemId('Wax'), itemId('String')],
			})
			// 5 Fiber pays String's 5 but cannot also pay Wax's 2.
			const string = HtmlLocator.role('button', {
				name: /^Any Fiber for String/,
			})
			const wax = HtmlLocator.role('button', { name: /^Any Fiber for Wax/ })
			yield* p.expect(string).toHaveAccessibleName(/Covered by inventory$/)
			yield* p.expect(wax).toHaveAccessibleName(/1 of 1 batches short$/)
			yield* p
				.expect(HtmlLocator.role('button', { name: /^Reed,/ }))
				.toHaveAccessibleName(/Not owned$/)
			yield* p.keydown(wax, 'Enter')
			yield* p
				.expect(
					Locator.text('2 per craft, 1 craft. Each craft uses one option.')
				)
				.toExist()
			yield* p.type(HtmlLocator.role('spinbutton', { name: 'Reed owned' }), '3')
			expect(p.root.emitted).toEqual([
				{ _tag: 'RequestedOwned', item: 'Reed', value: '3' },
			])
		})
	)
})

layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [{ item: itemId('Wax'), qty: 1 }],
			inventory: { [itemId('Fiber')]: 1 },
		},
		'/',
		{
			...fiberGame,
			ingredientGroups: {
				[itemId('Any Fiber')]: {
					mode: 'units',
					members: [itemId('Fiber'), itemId('Reed')],
				},
			},
		}
	),
	{ buildPerTest: true }
)('PlanGraph mixable fiber', (it) => {
	it.effect(
		'shows partial coverage and mixing instructions from group data',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Wax')],
				})
				const wax = HtmlLocator.role('button', { name: /^Any Fiber for Wax/ })
				yield* p.expect(wax).toHaveAccessibleName(/1 short$/)
				yield* p.keydown(wax, 'Enter')
				yield* p
					.expect(Locator.text('Any mix of these items, one per unit.'))
					.toExist()
				yield* p
					.expect(Locator.text('1 missing: any mix of the items above.'))
					.toExist()
				yield* p
					.expect(
						Locator.text('2 per craft, 1 craft. Each craft uses one option.')
					)
					.toBeAbsent()
			})
	)
})

layer(
	uiLayer(
		{
			...emptyPlan,
			targets: [
				{ item: itemId('Wax'), qty: 1 },
				{ item: itemId('String'), qty: 1 },
			],
		},
		'/',
		{
			...fiberGame,
			ingredientGroups: {
				[itemId('Any Fiber')]: {
					mode: 'batches',
					costs: {
						'2': [
							{ item: itemId('Fiber'), qty: 2 },
							{ item: itemId('Reed'), qty: 1 },
						],
						'5': [
							{ item: itemId('Fiber'), qty: 5 },
							{ item: itemId('Reed'), qty: 3 },
						],
					},
				},
			},
		}
	),
	{ buildPerTest: true }
)('PlanGraph batch alternatives', (it) => {
	it.effect('keeps different per-recipe substitution costs separate', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(PlanGraph, {
				gameId: game.id,
				targets: [itemId('Wax'), itemId('String')],
			})
			expect(
				p.root.all(HtmlLocator.role('button', { name: /^Any Fiber for / }))
			).toHaveLength(2)
			yield* p.keydown(
				HtmlLocator.role('button', { name: /^Any Fiber for Wax,/ }),
				'Enter'
			)
			yield* p
				.expect(Locator.text('Each missing craft needs 2 Fiber or 1 Reed.'))
				.toExist()
			yield* p.click(HtmlLocator.role('button', { name: 'Close' }))
			yield* p.keydown(
				HtmlLocator.role('button', { name: /^Any Fiber for String,/ }),
				'Enter'
			)
			yield* p
				.expect(Locator.text('Each missing craft needs 5 Fiber or 3 Reed.'))
				.toExist()
		})
	)
})

// A feeds three crafts, each with its own other ingredient. D is an unrelated
// gathered target. ELK may cross edges, but routes must stay outside the cards.
const branchingGame: GameData = {
	...game,
	recipes: (
		[
			['C', 'A', 'B'],
			['F', 'A', 'E'],
			['H', 'A', 'G'],
		] as const
	).map(([item, ...inputs]) => ({
		id: recipeId(item),
		output: { item: itemId(item), qty: 1 },
		inputs: inputs.map((item) => ({ item: itemId(item), qty: 1 })),
		stations: [],
	})),
}

layer(
	Layer.merge(
		uiLayer({
			...helmetPlan,
			targets: ['C', 'D', 'F', 'H'].map((item) => ({
				item: itemId(item),
				qty: 1,
			})),
		}),
		GetGame.toLayer(() => Effect.succeed(branchingGame))
	),
	{ buildPerTest: true }
)('PlanGraph shared ingredients', (it) => {
	it.effect(
		'keeps shared ingredients and targets while hiding only collapsed inputs',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('C'), itemId('D'), itemId('F'), itemId('H')],
				})
				const item = (name: string) =>
					HtmlLocator.role('button', { name: new RegExp(`^${name},`) })
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for C' })
				)
				yield* p.expect(item('B')).toBeAbsent()
				yield* p.expect(item('A')).toHaveAccessibleName(/3 needed/)
				yield* p.expect(item('D')).toExist()
				expect(p.root.all(connections)).toHaveLength(4)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for F' })
				)
				yield* p.expect(item('A')).toExist()
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for H' })
				)
				yield* p.expect(item('A')).toBeAbsent()
				expect(p.root.all(connections)).toHaveLength(0)
				for (const target of ['C', 'D', 'F', 'H'])
					yield* p.expect(item(target)).toExist()
				yield* p.click(HtmlLocator.role('button', { name: 'Expand all' }))
				yield* p.expect(item('A')).toHaveAccessibleName(/3 needed/)
				for (const ingredient of ['B', 'E', 'G'])
					yield* p.expect(item(ingredient)).toExist()
				expect(p.root.all(connections)).toHaveLength(6)
				expect(
					p.root.emitted.filter((event) => event._tag !== 'ChangedCollapsed')
				).toEqual([])
			})
	)

	it.effect(
		'routes shared ingredients without passing through unrelated cards',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('C'), itemId('D'), itemId('F'), itemId('H')],
				})
				const paths = p.root
					.all(connections)
					.map((node) =>
						pointsOf(node.attrs!.d!).map(([x, y]) => ({ x: x!, y: y! }))
					)
				expect(paths).toHaveLength(6)
				const cards = p.root
					.all(Locator.attr('role', 'button'))
					.filter((node) => node.attrs?.style)
					.map((node) =>
						node.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
					)
				for (const path of paths)
					for (let i = 1; i < path.length; i++) {
						const a = path[i - 1]!,
							b = path[i]!
						for (const [x, y] of cards) {
							expect(
								Math.max(a.x, b.x) > x! &&
									Math.min(a.x, b.x) < x! + 220 &&
									Math.max(a.y, b.y) > y! &&
									Math.min(a.y, b.y) < y! + 80
							).toBe(false)
						}
					}
			})
	)
})

layer(
	uiLayer(
		{
			...helmetPlan,
			targets: [
				{ item: itemId('Helmet'), qty: 2 },
				{ item: itemId('Barstool'), qty: 1 },
				{ item: itemId('Bars'), qty: 3 },
			],
		},
		'/',
		{
			...game,
			recipes: game.recipes.map((recipe) =>
				recipe.id === 'helmet'
					? {
							...recipe,
							inputs: [...recipe.inputs, { item: itemId('Ore'), qty: 1 }],
						}
					: recipe
			),
		}
	),
	{ buildPerTest: true }
)('PlanGraph layout', (it) => {
	it.effect(
		'aligns targets and counts shared ingredients along their longest target path, even when collapsed',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(PlanGraph, {
					gameId: game.id,
					targets: [itemId('Helmet'), itemId('Barstool'), itemId('Bars')],
				})
				const position = (item: string) => {
					const node = p.root.get(
						HtmlLocator.role('button', { name: new RegExp(`^${item},`) })
					)
					return node.attrs!.style!.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
				}
				const helmet = position('Helmet')
				const stool = position('Barstool')
				expect(stool[0]).toBe(helmet[0])
				// Bars is a target too, but it must precede the Helmet it feeds.
				expect(position('Bars')[0]).toBe(position('Wood')[0])
				expect(position('Bars')[0]).toBeLessThan(helmet[0]!)
				// Ore feeds Helmet both directly and through Bars: use the longer path.
				expect(position('Ore')[0]).toBeLessThan(position('Bars')[0]!)
				expect(position('Wood')[0]).toBeLessThan(stool[0]!)
				yield* p.click(
					HtmlLocator.role('button', { name: 'Collapse ingredients for Bars' })
				)
				// Ore stays visible through Helmet, but keeps its full-graph depth.
				expect(position('Ore')[0]).toBeLessThan(position('Bars')[0]!)
				yield* p
					.expect(graph)
					.toHaveAccessibleName(
						'Crafting graph with 5 items. Drag to pan, scroll to zoom, click an item to edit.'
					)
			})
	)
})

layer(uiLayer({ ...helmetPlan, inventory: { [itemId('Bars')]: 8 } }), {
	buildPerTest: true,
})('PlanGraph with finished ingredients', (it) => {
	it.effect('offers and counts only collapsible items still shown', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(PlanGraph, {
				gameId: game.id,
				targets: [itemId('Helmet')],
			})
			const ore = HtmlLocator.role('button', { name: /^Ore, / })
			// Owned Bars fold the Ore away, so Bars has nothing to collapse.
			yield* p.expect(ore).toBeAbsent()
			yield* p.expect(bars).toExist()
			yield* p
				.expect(
					HtmlLocator.role('button', { name: 'Collapse ingredients for Bars' })
				)
				.toBeAbsent()
			yield* p.click(
				HtmlLocator.role('button', { name: 'Collapse ingredients for Helmet' })
			)
			yield* p.expect(bars).toBeAbsent()
			// Expanding would show Bars only, not the folded Ore.
			yield* p
				.expect(
					HtmlLocator.role('button', { name: 'Expand ingredients for Helmet' })
				)
				.toHaveText('+1')
		})
	)
})

const upgradeGame: GameData = {
	...game,
	items: Object.fromEntries(
		['Axe', 'Stone', 'Axe +1', 'Axe +2', 'Axe +3'].map((name) => [
			name,
			{ name },
		])
	),
	recipes: [2, 3, 5].map((cost, index) => ({
		id: recipeId(`axe-${index + 1}`),
		output: { item: itemId(`Axe +${index + 1}`), qty: 1 },
		inputs: [
			{ item: itemId(index === 0 ? 'Axe' : `Axe +${index}`), qty: 1 },
			{ item: itemId('Stone'), qty: cost },
		],
		stations: [index < 2 ? 'Smithing Station' : 'Yoking Station'],
		upgrade: {
			base: itemId('Axe'),
			previous: itemId(index === 0 ? 'Axe' : `Axe +${index}`),
			level: index + 1,
			path: 'Mighty',
		},
	})),
}
const upgradePlan = {
	...emptyPlan,
	targets: [{ item: itemId('Axe +3'), qty: 1 }],
	inventory: { [itemId('Axe +1')]: 1, [itemId('Stone')]: 8 },
}

layer(uiLayer(upgradePlan, '/', upgradeGame), { buildPerTest: true })(
	'PlanGraph upgrades',
	(it) => {
		it.effect(
			'focuses a folded level, lists station costs, records the next level, and keeps collapse separate',
			() =>
				Effect.gen(function* () {
					const p = yield* HtmlPlay.make(PlanGraph, {
						gameId: game.id,
						targets: [itemId('Axe +3')],
						focus: { item: 'Axe +2', seq: 1 },
					})
					const card = HtmlLocator.role('button', { name: /^Axe, 1 needed/ })
					yield* p.expect(card).toHaveAccessibleName(/Mighty · \+1 → \+3/)
					yield* p.expect(card).toHaveAttribute('aria-pressed', 'true')
					yield* p
						.expect(HtmlLocator.role('list', { name: 'Upgrade steps' }))
						.toExist()
					yield* p.expect(Locator.text('3 Stone')).toExist()
					yield* p.expect(Locator.text('Smithing Station')).toExist()
					yield* p.expect(Locator.text('Yoking Station')).toExist()
					yield* p.expect(Locator.text('5 Stone')).toExist()
					yield* p.expect(Locator.text('Next upgrade · +2')).toExist()
					yield* p.click(HtmlLocator.role('button', { name: 'Record' }))
					expect(p.root.emitted).toContainEqual({
						_tag: 'RequestedRecord',
						item: 'Axe +2',
						qty: 1,
						change: { 'Axe +1': -1, Stone: -3, 'Axe +2': 1 },
					})
					const registry = yield* AtomRegistry.AtomRegistry
					registry.set(SavedPlans.family(game.id), {
						...upgradePlan,
						inventory: { [itemId('Axe +2')]: 1, [itemId('Stone')]: 5 },
					})
					yield* p.expect(card).toHaveAccessibleName(/Mighty · \+2 → \+3/)
					yield* p.expect(Locator.text('Next upgrade · +3')).toExist()
					yield* p.click(
						HtmlLocator.role('button', { name: 'Collapse ingredients for Axe' })
					)
					yield* p
						.expect(HtmlLocator.role('button', { name: /^Stone,/ }))
						.toBeAbsent()
					yield* p.expect(HtmlLocator.role('dialog', { name: 'Axe' })).toExist()
					registry.set(SavedPlans.family(game.id), {
						...upgradePlan,
						inventory: { [itemId('Axe +3')]: 1 },
					})
					yield* p
						.expect(card)
						.toHaveAccessibleName(/^Axe, 1 needed\. Done\. Mighty · \+3$/)
					yield* p.expect(Locator.text('1 needed · Mighty · +3')).toExist()
					yield* p.keydown(card, 'Escape')
					yield* p.expect(HtmlLocator.role('dialog')).toBeAbsent()
				})
		)
	}
)
