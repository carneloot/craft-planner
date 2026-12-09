import type { IngredientNeed } from '../ingredients.ts'
import type { Plan, PlanEdge, PlanNode, PlanOptions } from '../plan.ts'
import type { Stack } from '../Recipe.ts'
import type { Catalog } from './catalog.ts'
import {
	allocateGroups,
	groupCraftInputs,
	resolveGroup,
	type StockReservations,
} from './groups.ts'
import { stockLedger } from './ledger.ts'
import { craftingOrder } from './order.ts'
import { recipePolicy } from './policy.ts'

/**
 * One planning round. Without reservations it is the stock round: exact
 * requirements take owned stock, then all groups share what is left. With the
 * stock round's reservations it is the craft round: that stock stays reserved
 * and recipes are added for group shortfalls.
 */
export function expandPlan(
	catalog: Catalog,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions,
	reservations?: StockReservations
): Plan {
	const { groups } = catalog
	const policy = recipePolicy(catalog, options)
	const inputsFor = (item: string): ReadonlyArray<Stack> => {
		const group = groups[item]
		if (!reservations || !group) return policy.recipeFor(item)?.inputs ?? []
		return groupCraftInputs(item, group, policy)
	}
	const { order, isCyclic } = craftingOrder(targets, inputsFor)

	const needed = new Map<string, number>()
	const extraGather = new Map<string, number>()
	const add = (map: Map<string, number>, item: string, qty: number) =>
		map.set(item, (map.get(item) ?? 0) + qty)
	for (const target of targets) add(needed, target.item, target.qty)
	// A cycle's ingredient is gathered where it loops, not crafted again.
	const demand = (consumer: string, item: string, qty: number) =>
		add(isCyclic(consumer, item) ? extraGather : needed, item, qty)
	const groupTargets = (item?: string): IngredientNeed[] =>
		targets
			.filter((target) =>
				item === undefined
					? Object.hasOwn(groups, target.item)
					: target.item === item
			)
			.map((target) => ({ ...target, consumer: '' }))

	const nodes: PlanNode[] = []
	const edges: PlanEdge[] = []
	const stock = stockLedger(options.inventory)
	for (const [item, qty] of reservations?.exact ?? []) stock.hold(item, qty)
	for (const reserved of reservations?.groups.values() ?? [])
		stock.remove(reserved.stock)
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
		const recipe = policy.recipeFor(item)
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
			if (isGroup && reservations) {
				const resolved = resolveGroup(
					item,
					[
						...groupNeeds.filter((input) => input.item === item),
						...groupTargets(item),
					].filter((input) => input.qty > 0),
					reservations.groups.get(item),
					stock.free(),
					groups,
					policy
				)
				stock.remove(resolved.added)
				node.inventoryUsed = resolved.reserved.stock
				node.inventoryByConsumer = resolved.reserved.byConsumer
				node.fromInventory = resolved.reserved.fromInventory
				node.gather = need - node.fromInventory
				node.fromCrafting = 0
				for (const craft of resolved.crafts) {
					edges.push({
						from: craft.item,
						to: item,
						qty: craft.qty,
						...(craft.consumer ? { consumer: craft.consumer } : {}),
					})
					demand(item, craft.item, craft.qty)
					node.fromCrafting += craft.units
					node.gather -= craft.units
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
			demand(item, input.item, qty)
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

	if (!reservations) {
		const reservedFor = allocateGroups(
			[...groupNeeds, ...groupTargets()],
			stock.free(),
			groups
		)
		for (const node of groupNodes) {
			const reserved = reservedFor(node.item)
			node.inventoryUsed = reserved.stock
			node.inventoryByConsumer = reserved.byConsumer
			node.fromInventory = reserved.fromInventory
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
