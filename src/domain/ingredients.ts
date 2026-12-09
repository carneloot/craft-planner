import { Record as Rec, Schema } from 'effect'
import solver from 'javascript-lp-solver'

import {
	type IngredientGroup,
	type IngredientGroups,
	ItemId,
	type Recipe,
	Stack,
} from './Recipe.ts'

/** The item whose recipe asks for an ingredient; '' is a group target. */
export const Consumer = Schema.Union([ItemId, Schema.Literal('')])
export type Consumer = typeof Consumer.Type

export const IngredientNeed = Schema.Struct({
	...Stack.fields,
	/** Number of recipe batches, before summing demand across consumers. */
	batches: Schema.optionalKey(Schema.Number),
	consumer: Schema.optionalKey(Consumer),
})
export type IngredientNeed = typeof IngredientNeed.Type

/** The allocator's working record, filled in place as it solves. */
export interface IngredientAllocation {
	/** Covered requirement units, which need not equal the native item count. */
	qty: number
	stocks: Stack[]
	consumers: Map<Consumer, Stack[]>
}

/** Batch groups derive membership from their costs instead of storing it twice. */
export function groupMembers(
	group: IngredientGroup | undefined
): ReadonlyArray<ItemId> {
	if (!group) return []
	return group.mode !== 'batches'
		? group.members
		: [
				...new Set(
					Object.values(group.costs).flatMap((costs) =>
						costs.map((stock) => stock.item)
					)
				),
			]
}

/** A batch group is used at a quantity its data has no verified costs for. */
export class MissingGroupCost extends Schema.TaggedError<MissingGroupCost>()(
	'MissingGroupCost',
	{ group: ItemId, qty: Schema.Number }
) {
	override get message() {
		return `No verified costs for ${this.group} at required quantity ${this.qty}`
	}
}

/**
 * Native costs for one recipe input, before multiplying by recipe batches.
 * Throws MissingGroupCost; planCrafting turns it into a failed Result.
 */
export function ingredientOptions(
	input: Stack,
	groups: IngredientGroups = {}
): ReadonlyArray<Stack> {
	const group = groups[input.item]
	if (!group) return [input]
	if (group.mode !== 'batches')
		return group.members.map((item) => ({ item, qty: input.qty }))
	const costs = group.costs[String(input.qty)]
	if (!costs) throw new MissingGroupCost({ group: input.item, qty: input.qty })
	return costs
}

export function recipeIngredients(
	recipe: Recipe,
	batches: number
): IngredientNeed[] {
	return recipe.inputs.map((input) => ({
		...input,
		qty: input.qty * batches,
		batches,
	}))
}

/**
 * Reserve exact requirements first, then allocate shared native stock to groups.
 * Unit groups mix individual items; other groups pay whole crafts with one option.
 * Solving all groups together avoids false shortages when groups overlap or
 * the same group has different costs in different recipes.
 * Among equally covered plans, prefer the largest remaining native stacks.
 * Never mutates inventory.
 */
export function allocateIngredients(
	inputs: ReadonlyArray<IngredientNeed>,
	inventory: Readonly<Record<ItemId, number>>,
	groups: IngredientGroups = {}
): Map<ItemId, IngredientAllocation> {
	const demand = new Map<ItemId, number>()
	for (const { item, qty } of inputs)
		demand.set(item, (demand.get(item) ?? 0) + qty)
	const remaining = new Map(Rec.toEntries(inventory))
	const result = new Map<ItemId, IngredientAllocation>()
	for (const [item, qty] of demand) {
		const allocation: IngredientAllocation = {
			qty: 0,
			stocks: [],
			consumers: new Map(),
		}
		result.set(item, allocation)
		if (Object.hasOwn(groups, item)) continue
		const used = Math.min(remaining.get(item) ?? 0, qty)
		if (used > 0) {
			allocation.qty = used
			allocation.stocks.push({ item, qty: used })
		}
		remaining.set(item, (remaining.get(item) ?? 0) - used)
	}

	const solve = (covered?: number) => {
		const model = new solver.Model().maximize()
		const coverage = covered === undefined ? undefined : model.equal(covered)
		const stockLimits = new Map<ItemId, ReturnType<typeof model.smallerThan>>()
		const choices = inputs.flatMap((input) => {
			const group = groups[input.item]
			if (!group || input.qty <= 0) return []
			const wholeBatches = group.mode !== 'units'
			const batches = wholeBatches ? (input.batches ?? 1) : input.qty
			const units = input.qty / batches
			const limit = model.smallerThan(batches)
			// Legacy manually entered group stock stays usable without duplicating it.
			const alternatives = [
				{ item: input.item, qty: units },
				...ingredientOptions({ item: input.item, qty: units }, groups),
			]
			return alternatives.flatMap((stock) => {
				const available = remaining.get(stock.item) ?? 0
				if (available < stock.qty) return []
				let stockLimit = stockLimits.get(stock.item)
				if (!stockLimit) {
					stockLimit = model.smallerThan(available)
					stockLimits.set(stock.item, stockLimit)
				}
				const variable = model.addVariable(
					covered === undefined ? units : available * units,
					`choice${model.variables.length}`,
					wholeBatches
				)
				limit.addTerm(1, variable)
				stockLimit.addTerm(stock.qty, variable)
				coverage?.addTerm(units, variable)
				return [{ input, stock, units, variable, wholeBatches }]
			})
		})
		if (choices.length > 0) model.solve()
		return choices
	}
	const covered = solve().reduce(
		(sum, { units, variable }) => sum + units * variable.value,
		0
	)
	if (covered <= 0) return result
	// Fix maximum coverage before preferring abundant stock. Separate solves
	// also honor the preference across integer batch-allocation branches.
	for (const { input, stock, units, variable, wholeBatches } of solve(
		covered
	)) {
		const batches = wholeBatches ? Math.round(variable.value) : variable.value
		if (batches <= 0) continue
		const allocation = result.get(input.item)!
		const used = { item: stock.item, qty: batches * stock.qty }
		const existing = allocation.stocks.findIndex(
			(entry) => entry.item === used.item
		)
		if (existing >= 0)
			allocation.stocks[existing] = {
				item: used.item,
				qty: allocation.stocks[existing]!.qty + used.qty,
			}
		else allocation.stocks.push(used)
		allocation.qty += batches * units
		if (input.consumer !== undefined)
			allocation.consumers.set(input.consumer, [
				...(allocation.consumers.get(input.consumer) ?? []),
				used,
			])
	}
	return result
}
