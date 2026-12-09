import {
	allocateIngredients,
	groupMembers,
	ingredientOptions,
	type IngredientNeed,
} from './ingredients.ts'
import type { IngredientGroups, Recipe, Stack } from './Recipe.ts'

export type RecipeIndex = Map<string, ReadonlyArray<Recipe>>

export function indexRecipes(
	recipes: ReadonlyArray<Recipe>,
	groups: IngredientGroups = {}
): RecipeIndex {
	const index: RecipeIndex = new Map()
	indexGroups.set(index, groups)
	for (const recipe of recipes) {
		index.set(recipe.output.item, [
			...(index.get(recipe.output.item) ?? []),
			recipe,
		])
	}
	return index
}

const indexGroups = new WeakMap<RecipeIndex, IngredientGroups>()

export interface PlanOptions {
	/** Recipe ID to use per item; the first non-explicit recipe otherwise. */
	readonly recipeChoice: { readonly [item: string]: string }
	/** Native item to craft for a group shortfall, opting into its recipe if needed. */
	readonly ingredientChoice?: { readonly [group: string]: string }
	/** Items to gather even though they have a recipe. */
	readonly gather: ReadonlyArray<string>
	/** Items already owned, used before crafting or gathering more. */
	readonly inventory: { readonly [item: string]: number }
	/** Active batch output whose ingredients have already been consumed. Not owned. */
	readonly inProgress?: Readonly<Record<string, number>>
	readonly ingredientGroups?: IngredientGroups
}

export interface PlanNode {
	item: string
	/** Total amount every consumer and target asks for. */
	needed: number
	fromInventory: number
	/** Demand covered by active batches, kept separate from owned stock. */
	fromInProgress?: number
	/** Group requirement units supplied by planned native-item crafts. */
	fromCrafting?: number
	/** Actual stock reserved for a group, rather than a duplicate group total. */
	inventoryUsed?: ReadonlyArray<Stack>
	/** Native group members reserved for this recipe's batches. */
	groupInventory?: ReadonlyArray<Stack>
	/** A group's reserved native stock, split by the recipe it was reserved for. */
	inventoryByConsumer?: { readonly [consumer: string]: ReadonlyArray<Stack> }
	/** Set when the plan crafts this item; absent for gathered items. */
	recipe?: Recipe
	crafts: number
	/** Crafted beyond what is needed, because recipes make fixed batches. */
	surplus: number
	/** Amount to go and gather; 0 for crafted items. */
	gather: number
}

export interface PlanEdge {
	/** The ingredient. */
	from: string
	/** The item it is crafted into. */
	to: string
	qty: number
	/** For a crafted group option, the recipe whose requirement it supplies. */
	consumer?: string
}

export interface Plan {
	/** Consumers before their ingredients: targets first, raw items last. */
	nodes: PlanNode[]
	edges: PlanEdge[]
	/** Gathered items with the amount still to collect, largest first. */
	raw: Stack[]
}

/**
 * Expands targets into a crafting plan. Demand for an item is summed over
 * every consumer before its batches are rounded up, so two recipes that both
 * need Copper Bars share one smelting run instead of rounding up twice.
 */
export function planCrafting(
	index: RecipeIndex,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions
): Plan {
	const stockPlan = expandPlan(index, targets, options)
	const groups = options.ingredientGroups ?? indexGroups.get(index) ?? {}
	return stockPlan.nodes.some(
		(node) =>
			node.gather > 0 &&
			!options.gather.includes(node.item) &&
			groupMembers(groups[node.item]).some((item) => index.has(item))
	)
		? expandPlan(index, targets, options, stockPlan)
		: stockPlan
}

/** Reserve exact and shared stock before adding recipes for group shortfalls. */
function expandPlan(
	index: RecipeIndex,
	targets: ReadonlyArray<Stack>,
	options: PlanOptions,
	stockPlan?: Plan
): Plan {
	const groups = options.ingredientGroups ?? indexGroups.get(index) ?? {}
	const gather = new Set(options.gather)
	const selectedIngredients = new Set(
		Object.values(options.ingredientChoice ?? {})
	)
	const recipeFor = (item: string): Recipe | undefined => {
		if (Object.hasOwn(groups, item)) return undefined
		if (gather.has(item)) return undefined
		const recipes = index.get(item)
		const chosen = options.recipeChoice[item]
		return (
			recipes?.find((recipe) => recipe.id === chosen) ??
			recipes?.find((recipe) => !recipe.explicitOnly) ??
			(selectedIngredients.has(item) ? recipes?.[0] : undefined)
		)
	}
	const craftOption = (input: Stack) => {
		if (gather.has(input.item)) return undefined
		const craftable = ingredientOptions(input, groups).filter((option) =>
			index
				.get(option.item)
				?.some(
					(recipe) =>
						!recipe.explicitOnly ||
						recipe.id === options.recipeChoice[option.item] ||
						option.item === options.ingredientChoice?.[input.item]
				)
		)
		return (
			craftable.find(
				(option) => option.item === options.ingredientChoice?.[input.item]
			) ?? craftable[0]
		)
	}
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

	// Depth-first post-order puts every ingredient before its consumers.
	// An ingredient that is already on the stack would make a cycle, such as
	// a seed grown into more seeds; it is gathered instead of crafted there.
	const order: string[] = []
	const state = new Map<string, 'visiting' | 'done'>()
	const cyclic = new Set<string>()
	const visit = (item: string) => {
		state.set(item, 'visiting')
		for (const input of inputsFor(item)) {
			const inputState = state.get(input.item)
			if (inputState === 'visiting') cyclic.add(`${item}\u0000${input.item}`)
			else if (!inputState) visit(input.item)
		}
		state.set(item, 'done')
		order.push(item)
	}
	for (const target of targets) if (!state.has(target.item)) visit(target.item)

	const needed = new Map<string, number>()
	const extraGather = new Map<string, number>()
	const add = (map: Map<string, number>, item: string, qty: number) =>
		map.set(item, (map.get(item) ?? 0) + qty)
	for (const target of targets) add(needed, target.item, target.qty)

	const nodes: PlanNode[] = []
	const edges: PlanEdge[] = []
	const remaining: Record<string, number> = { ...options.inventory }
	// Preserve the first pass's exact requirements and global group allocation.
	// Newly discovered group inputs may only claim stock left after those needs.
	const reservedExact = new Map<string, number>()
	const reservedGroups = new Map<string, PlanNode>()
	for (const node of stockPlan?.nodes ?? []) {
		if (!groups[node.item]) reservedExact.set(node.item, node.fromInventory)
		else {
			reservedGroups.set(node.item, node)
			for (const stock of node.inventoryUsed ?? [])
				remaining[stock.item] = (remaining[stock.item] ?? 0) - stock.qty
		}
	}
	const groupNodes: PlanNode[] = []
	const groupNeeds: IngredientNeed[] = []
	for (const item of order.reverse()) {
		const need = needed.get(item) ?? 0
		const isGroup = Object.hasOwn(groups, item)
		const fromInventory = isGroup ? 0 : Math.min(remaining[item] ?? 0, need)
		if (!isGroup) remaining[item] = (remaining[item] ?? 0) - fromInventory
		reservedExact.delete(item)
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
				const covered = (
					input: IngredientNeed,
					stocks: ReadonlyArray<Stack>
				) => {
					const perBatch = input.qty / (input.batches ?? 1)
					const costs = ingredientOptions({ item, qty: perBatch }, groups)
					return stocks.reduce(
						(sum, stock) =>
							sum +
							stock.qty *
								(stock.item === item
									? 1
									: perBatch /
										costs.find((cost) => cost.item === stock.item)!.qty),
						0
					)
				}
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
				const available = Object.fromEntries(
					Object.entries(remaining).map(([item, qty]) => [
						item,
						Math.max(0, qty - (reservedExact.get(item) ?? 0)),
					])
				)
				const allocated = allocateIngredients(
					outstanding,
					available,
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
				for (const stock of allocated?.stocks ?? [])
					remaining[stock.item] = (remaining[stock.item] ?? 0) - stock.qty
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
					if (cyclic.has(`${item}\u0000${option.item}`))
						add(extraGather, option.item, qty)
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
			if (cyclic.has(`${item}\u0000${input.item}`))
				add(extraGather, input.item, qty)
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
			remaining,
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
