import type { IngredientNeed } from '../ingredients.ts'
import type {
	GroupNode,
	Plan,
	PlanEdge,
	PlanNode,
	PlanOptions,
} from '../plan.ts'
import type { ItemId, Stack } from '../Recipe.ts'
import type { Catalog } from './catalog.ts'
import {
	allocateGroups,
	type GroupCraft,
	groupCraftInputs,
	type GroupStock,
	groupUses,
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
	const inputsFor = (item: ItemId): ReadonlyArray<Stack> => {
		const group = groups[item]
		if (!reservations || !group)
			return [
				...(policy.recipeFor(item)?.inputs ?? []),
				...policy.sharesFor(item).flatMap((share) => share.recipe.inputs),
			]
		return groupCraftInputs(item, group, policy)
	}
	const { order, isCyclic } = craftingOrder(targets, inputsFor)

	const needed = new Map<ItemId, number>()
	const extraGather = new Map<ItemId, number>()
	const add = (map: Map<ItemId, number>, item: ItemId, qty: number) =>
		map.set(item, (map.get(item) ?? 0) + qty)
	for (const target of targets) add(needed, target.item, target.qty)
	// A cycle's ingredient is gathered where it loops, not crafted again.
	const demand = (consumer: ItemId, item: ItemId, qty: number) =>
		add(isCyclic(consumer, item) ? extraGather : needed, item, qty)
	const groupTargets = (item?: ItemId): IngredientNeed[] =>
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
	// Group nodes are finished once their stock is allocated.
	const groupDrafts = new Map<
		ItemId,
		{
			index: number
			needed: number
			reserved?: GroupStock
			crafts: ReadonlyArray<GroupCraft>
			crafted: number
		}
	>()
	const groupNeeds: IngredientNeed[] = []
	for (const item of order) {
		const need = needed.get(item) ?? 0
		if (Object.hasOwn(groups, item)) {
			stock.release(item)
			groupDrafts.set(item, {
				index: nodes.length,
				needed: need,
				crafts: [],
				crafted: 0,
			})
			nodes.push(undefined!)
			if (!reservations) continue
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
			const draft = groupDrafts.get(item)!
			draft.reserved = resolved.reserved
			draft.crafts = resolved.crafts
			for (const craft of resolved.crafts) {
				edges.push({
					from: craft.item,
					to: item,
					qty: craft.qty,
					...(craft.consumer ? { consumer: craft.consumer } : {}),
				})
				demand(item, craft.item, craft.qty)
				draft.crafted += craft.units
			}
			continue
		}
		const fromInventory = stock.take(item, need)
		stock.release(item)
		const fromInProgress = Math.min(
			options.inProgress?.[item] ?? 0,
			need - fromInventory
		)
		const supply = {
			item,
			needed: need,
			fromInventory,
			...(fromInProgress > 0 ? { fromInProgress } : {}),
		}
		const missing = need - fromInventory - fromInProgress
		const recipe = policy.recipeFor(item)
		if (!recipe) {
			nodes.push({ kind: 'gather', ...supply, gather: missing })
			continue
		}
		// Extra recipes go first, never past the demand; the main recipe makes the rest.
		let rest = missing
		const shares = policy.sharesFor(item).flatMap((share) => {
			const crafts = Math.min(
				share.crafts,
				Math.ceil(Math.max(0, rest) / share.recipe.output.qty)
			)
			rest -= crafts * share.recipe.output.qty
			return crafts > 0 ? [{ recipe: share.recipe, crafts }] : []
		})
		for (const share of shares)
			for (const input of share.recipe.inputs) {
				const qty = share.crafts * input.qty
				edges.push({ from: input.item, to: item, qty, recipe: share.recipe.id })
				demand(item, input.item, qty)
			}
		const crafts = Math.ceil(Math.max(0, rest) / recipe.output.qty)
		for (const input of recipe.inputs) {
			const qty = crafts * input.qty
			if (Object.hasOwn(groups, input.item))
				groupNeeds.push({ ...input, qty, batches: crafts, consumer: item })
			edges.push({ from: input.item, to: item, qty })
			demand(item, input.item, qty)
		}
		nodes.push({
			kind: 'craft',
			...supply,
			recipe,
			crafts,
			surplus: crafts * recipe.output.qty - rest,
			groupInventory: [],
			...(shares.length > 0 ? { shares } : {}),
		})
	}

	const stockRound = reservations
		? undefined
		: allocateGroups([...groupNeeds, ...groupTargets()], stock.free(), groups)
	const groupNodes: GroupNode[] = []
	for (const [item, draft] of groupDrafts) {
		const reserved = draft.reserved ?? stockRound!(item)
		const node: GroupNode = {
			kind: 'group',
			item,
			needed: draft.needed,
			fromInventory: reserved.fromInventory,
			gather: draft.needed - reserved.fromInventory - draft.crafted,
			fromCrafting: draft.crafted,
			inventoryUsed: reserved.stock,
			uses: groupUses(
				item,
				[
					...groupNeeds.filter((input) => input.item === item),
					...groupTargets(item),
				].filter((input) => input.qty > 0),
				reserved,
				draft.crafts,
				groups
			),
		}
		nodes[draft.index] = node
		groupNodes.push(node)
	}
	for (const [index, node] of nodes.entries())
		if (node.kind === 'craft')
			nodes[index] = {
				...node,
				groupInventory: groupNodes.flatMap(
					(group) =>
						group.uses.find((use) => use.consumer === node.item)?.stock ?? []
				),
			}

	const raw = new Map<ItemId, number>()
	for (const node of nodes)
		if (node.kind !== 'craft' && node.gather > 0)
			add(raw, node.item, node.gather)
	for (const [item, qty] of extraGather) add(raw, item, qty)

	return {
		nodes,
		edges,
		raw: [...raw]
			.map(([item, qty]) => ({ item, qty }))
			.sort((a, b) => b.qty - a.qty || a.item.localeCompare(b.item)),
	}
}
