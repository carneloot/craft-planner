import { allocateIngredients, type IngredientNeed } from '../ingredients.ts'
import type { Plan, PlanEdge, PlanNode, PlanOptions } from '../plan.ts'
import type { Stack } from '../Recipe.ts'
import type { Catalog } from './catalog.ts'
import { stockLedger } from './ledger.ts'
import { craftingOrder } from './order.ts'
import { recipePolicy } from './policy.ts'
import { groupUnits } from './units.ts'

/** Reserve exact and shared stock before adding recipes for group shortfalls. */
export function expandPlan(
	catalog: Catalog,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions,
	stockPlan?: Plan
): Plan {
	const { groups } = catalog
	const { recipeFor, craftOption } = recipePolicy(catalog, options)
	const inputsFor = (item: string): ReadonlyArray<Stack> => {
		const group = groups[item]
		if (!stockPlan || !group) return recipeFor(item)?.inputs ?? []
		const costs =
			group.mode === 'batches' ? Object.keys(group.costs).map(Number) : [1]
		return costs.flatMap((qty) => {
			const option = craftOption({ item, qty })
			return option ? [option] : []
		})
	}

	const { order, isCyclic } = craftingOrder(targets, inputsFor)

	const needed = new Map<string, number>()
	const extraGather = new Map<string, number>()
	const add = (map: Map<string, number>, item: string, qty: number) =>
		map.set(item, (map.get(item) ?? 0) + qty)
	for (const target of targets) add(needed, target.item, target.qty)

	const nodes: PlanNode[] = []
	const edges: PlanEdge[] = []
	const stock = stockLedger(options.inventory)
	// Preserve the first pass's exact requirements and global group allocation.
	// Newly discovered group inputs may only claim stock left after those needs.
	const reservedGroups = new Map<string, PlanNode>()
	for (const node of stockPlan?.nodes ?? []) {
		if (!groups[node.item]) stock.hold(node.item, node.fromInventory)
		else {
			reservedGroups.set(node.item, node)
			stock.remove(node.inventoryUsed ?? [])
		}
	}
	const groupNodes: PlanNode[] = []
	const groupNeeds: IngredientNeed[] = []
	for (const item of order) {
		const need = needed.get(item) ?? 0
		const isGroup = Object.hasOwn(groups, item)
		const fromInventory = isGroup ? 0 : stock.take(item, need)
		stock.release(item)
		const fromInProgress = isGroup
			? 0
			: Math.min(options.inProgress?.[item] ?? 0, need - fromInventory)
		const missing = need - fromInventory - fromInProgress
		const recipe = recipeFor(item)
		if (!recipe) {
			const node: PlanNode = {
				item,
				needed: need,
				fromInventory,
				...(fromInProgress > 0 ? { fromInProgress } : {}),
				crafts: 0,
				surplus: 0,
				gather: missing,
			}
			nodes.push(node)
			if (isGroup) groupNodes.push(node)
			if (isGroup && stockPlan) {
				const reserved = reservedGroups.get(item)
				// The empty consumer key tracks group targets alongside recipe inputs.
				const needs: IngredientNeed[] = [
					...groupNeeds.filter((input) => input.item === item),
					...targets
						.filter((target) => target.item === item)
						.map((target) => ({ ...target, consumer: '' })),
				].filter((input) => input.qty > 0)
				const stocksFor = (input: IngredientNeed) =>
					reserved?.inventoryByConsumer?.[input.consumer ?? ''] ?? []
				const covered = (input: IngredientNeed, stocks: ReadonlyArray<Stack>) =>
					groupUnits(item, input.qty / (input.batches ?? 1), stocks, groups)
				const outstanding = needs
					.map((input) => {
						const qty = input.qty - covered(input, stocksFor(input))
						return {
							...input,
							qty,
							batches: ((input.batches ?? 1) * qty) / input.qty,
						}
					})
					.filter((input) => input.qty > 0)
				const allocated = allocateIngredients(
					outstanding,
					stock.free(),
					groups
				).get(item)
				node.inventoryUsed = [
					...(reserved?.inventoryUsed ?? []),
					...(allocated?.stocks ?? []),
				]
				node.inventoryByConsumer = Object.fromEntries(
					needs.map((input) => [
						input.consumer ?? '',
						[
							...stocksFor(input),
							...(allocated?.consumers.get(input.consumer ?? '') ?? []),
						],
					])
				)
				node.fromInventory =
					(reserved?.fromInventory ?? 0) + (allocated?.qty ?? 0)
				node.gather = need - node.fromInventory
				node.fromCrafting = 0
				stock.remove(allocated?.stocks ?? [])
				for (const input of outstanding) {
					const stocks = allocated?.consumers.get(input.consumer ?? '') ?? []
					const missing = input.qty - covered(input, stocks)
					if (missing <= 0) continue
					const perBatch = input.qty / (input.batches ?? 1)
					const option = craftOption({ item, qty: perBatch })
					if (!option) continue
					const qty = (missing / perBatch) * option.qty
					edges.push({
						from: option.item,
						to: item,
						qty,
						...(input.consumer ? { consumer: input.consumer } : {}),
					})
					if (isCyclic(item, option.item)) add(extraGather, option.item, qty)
					else add(needed, option.item, qty)
					node.fromCrafting += missing
					node.gather -= missing
				}
			}
			continue
		}
		const crafts = Math.ceil(missing / recipe.output.qty)
		for (const input of recipe.inputs) {
			const qty = crafts * input.qty
			if (Object.hasOwn(groups, input.item))
				groupNeeds.push({ ...input, qty, batches: crafts, consumer: item })
			edges.push({ from: input.item, to: item, qty })
			if (isCyclic(item, input.item)) add(extraGather, input.item, qty)
			else add(needed, input.item, qty)
		}
		nodes.push({
			item,
			needed: need,
			fromInventory,
			...(fromInProgress > 0 ? { fromInProgress } : {}),
			recipe,
			crafts,
			surplus: crafts * recipe.output.qty - missing,
			gather: 0,
		})
	}

	if (!stockPlan) {
		const allocated = allocateIngredients(
			[
				...groupNeeds,
				...targets
					.filter((target) => Object.hasOwn(groups, target.item))
					.map((target) => ({ ...target, consumer: '' })),
			],
			stock.free(),
			groups
		)
		for (const node of groupNodes) {
			node.inventoryUsed = allocated.get(node.item)?.stocks ?? []
			node.inventoryByConsumer = Object.fromEntries(
				allocated.get(node.item)?.consumers ?? []
			)
			node.fromInventory = allocated.get(node.item)?.qty ?? 0
			node.gather = node.needed - node.fromInventory
		}
	}
	for (const node of nodes)
		if (node.recipe)
			node.groupInventory = groupNodes.flatMap(
				(group) => group.inventoryByConsumer?.[node.item] ?? []
			)

	const raw = new Map<string, number>()
	for (const node of nodes)
		if (node.gather > 0) add(raw, node.item, node.gather)
	for (const [item, qty] of extraGather) add(raw, item, qty)

	return {
		nodes,
		edges,
		raw: [...raw]
			.map(([item, qty]) => ({ item, qty }))
			.sort((a, b) => b.qty - a.qty || a.item.localeCompare(b.item)),
	}
}
