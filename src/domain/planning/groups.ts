import { Schema } from 'effect'

import {
	allocateIngredients,
	Consumer,
	groupMembers,
	type IngredientNeed,
} from '../ingredients.ts'
import type { GroupUse, Plan, PlanOptions } from '../plan.ts'
import {
	type IngredientGroup,
	type IngredientGroups,
	ItemId,
	Stack,
} from '../Recipe.ts'
import type { Catalog } from './catalog.ts'
import type { RecipePolicy } from './policy.ts'
import { groupUnits } from './units.ts'

/** Owned stock reserved for one ingredient group. */
export const GroupStock = Schema.Struct({
	/** Group requirement units the stock covers, not the native item count. */
	fromInventory: Schema.Number,
	/** Native stacks, in the order they were reserved. */
	stock: Schema.Array(Stack),
	/** The same stacks by the recipe they pay for; '' is a group target. */
	byConsumer: Schema.StructWithRest(
		Schema.Struct({ '': Schema.optionalKey(Schema.Array(Stack)) }),
		[Schema.Record(ItemId, Schema.Array(Stack))]
	),
})
export type GroupStock = typeof GroupStock.Type

/**
 * What the stock round reserved. The craft round keeps all of it, so crafts
 * for group shortfalls only claim stock that nothing else needed.
 */
export const StockReservations = Schema.Struct({
	/** Owned stock each exact requirement took, by item. */
	exact: Schema.ReadonlyMap(ItemId, Schema.Number),
	groups: Schema.ReadonlyMap(ItemId, GroupStock),
})
export type StockReservations = typeof StockReservations.Type

/** One craft added for a group shortfall. */
export const GroupCraft = Schema.Struct({
	/** The native option crafted, and how many. */
	item: ItemId,
	qty: Schema.Number,
	/** The recipe whose requirement it supplies; '' for a group target. */
	consumer: Consumer,
	/** Group requirement units the craft supplies. */
	units: Schema.Number,
})
export type GroupCraft = typeof GroupCraft.Type

/** A craft round is needed when a short group has a member that can be crafted. */
export function hasCraftableShortfall(
	plan: Plan,
	catalog: Catalog,
	options: PlanOptions
): boolean {
	return plan.nodes.some(
		(node) =>
			node.kind === 'group' &&
			node.gather > 0 &&
			!options.gather.includes(node.item) &&
			groupMembers(catalog.groups[node.item]).some((item) =>
				catalog.recipes.has(item)
			)
	)
}

export function reservationsOf(plan: Plan): StockReservations {
	const exact = new Map<ItemId, number>()
	const reserved = new Map<ItemId, GroupStock>()
	for (const node of plan.nodes) {
		if (node.kind !== 'group') exact.set(node.item, node.fromInventory)
		else
			reserved.set(node.item, {
				fromInventory: node.fromInventory,
				stock: node.inventoryUsed,
				byConsumer: Object.fromEntries(
					node.uses.map((use) => [use.consumer, use.stock])
				),
			})
	}
	return { exact, groups: reserved }
}

/**
 * The options the craft round may expand for a group, one per verified
 * cost size, so crafting order and cycle checks see them.
 */
export function groupCraftInputs(
	item: ItemId,
	group: IngredientGroup,
	policy: RecipePolicy
): ReadonlyArray<Stack> {
	const costs =
		group.mode === 'batches' ? Object.keys(group.costs).map(Number) : [1]
	return costs.flatMap((qty) => {
		const option = policy.craftOption({ item, qty })
		return option ? [option] : []
	})
}

/**
 * The stock round: allocates every group requirement at once, against stock
 * left after all exact requirements.
 */
export function allocateGroups(
	needs: ReadonlyArray<IngredientNeed>,
	free: Readonly<Record<ItemId, number>>,
	groups: IngredientGroups
): (group: ItemId) => GroupStock {
	const allocated = allocateIngredients(needs, free, groups)
	return (group) => ({
		fromInventory: allocated.get(group)?.qty ?? 0,
		stock: allocated.get(group)?.stocks ?? [],
		byConsumer: Object.fromEntries(allocated.get(group)?.consumers ?? []),
	})
}

/**
 * The craft round for one group: keeps the stock round's reservation, tops it
 * up from free stock, and picks a craft for each consumer still short.
 */
export function resolveGroup(
	group: ItemId,
	needs: ReadonlyArray<IngredientNeed>,
	reserved: GroupStock | undefined,
	free: Readonly<Record<ItemId, number>>,
	groups: IngredientGroups,
	policy: RecipePolicy
): {
	readonly reserved: GroupStock
	/** Stock taken in this round, on top of the stock round's. */
	readonly added: ReadonlyArray<Stack>
	readonly crafts: ReadonlyArray<GroupCraft>
} {
	const consumer = (input: IngredientNeed): Consumer => input.consumer ?? ''
	const keptFor = (input: IngredientNeed) =>
		reserved?.byConsumer[consumer(input)] ?? []
	const covered = (input: IngredientNeed, stocks: ReadonlyArray<Stack>) =>
		groupUnits(group, input.qty / (input.batches ?? 1), stocks, groups)
	const outstanding = needs
		.map((input) => {
			const qty = input.qty - covered(input, keptFor(input))
			return {
				...input,
				qty,
				batches: ((input.batches ?? 1) * qty) / input.qty,
			}
		})
		.filter((input) => input.qty > 0)
	const allocated = allocateIngredients(outstanding, free, groups).get(group)
	const addedFor = (input: IngredientNeed) =>
		allocated?.consumers.get(consumer(input)) ?? []
	const crafts = outstanding.flatMap((input): GroupCraft[] => {
		const missing = input.qty - covered(input, addedFor(input))
		if (missing <= 0) return []
		const perBatch = input.qty / (input.batches ?? 1)
		const option = policy.craftOption({ item: group, qty: perBatch })
		if (!option) return []
		return [
			{
				item: option.item,
				qty: (missing / perBatch) * option.qty,
				consumer: consumer(input),
				units: missing,
			},
		]
	})
	return {
		reserved: {
			fromInventory: (reserved?.fromInventory ?? 0) + (allocated?.qty ?? 0),
			stock: [...(reserved?.stock ?? []), ...(allocated?.stocks ?? [])],
			byConsumer: Object.fromEntries(
				needs.map((input) => [
					consumer(input),
					[...keptFor(input), ...addedFor(input)],
				])
			),
		},
		added: allocated?.stocks ?? [],
		crafts,
	}
}

/**
 * Splits a group's requirement by consumer. Units come from the stacks
 * themselves, at the consumer's per-craft cost, so a weighted option counts
 * the units it pays rather than its native count.
 */
export function groupUses(
	group: ItemId,
	needs: ReadonlyArray<IngredientNeed>,
	reserved: GroupStock,
	crafts: ReadonlyArray<GroupCraft>,
	groups: IngredientGroups
): ReadonlyArray<GroupUse> {
	const consumers = new Map<Consumer, { needed: number; perBatch: number }>()
	for (const need of needs) {
		const consumer: Consumer = need.consumer ?? ''
		const known = consumers.get(consumer)
		if (known) known.needed += need.qty
		else
			consumers.set(consumer, {
				needed: need.qty,
				perBatch: need.qty / (need.batches ?? 1),
			})
	}
	return [...consumers].map(([consumer, { needed, perBatch }]) => {
		const stock = reserved.byConsumer[consumer] ?? []
		const crafted = crafts
			.filter((craft) => craft.consumer === consumer)
			.map(({ item, qty }) => ({ item, qty }))
		const fromInventory = groupUnits(group, perBatch, stock, groups)
		const fromCrafting = groupUnits(group, perBatch, crafted, groups)
		return {
			consumer,
			needed,
			stock,
			crafted,
			fromInventory,
			fromCrafting,
			gather: needed - fromInventory - fromCrafting,
		}
	})
}
