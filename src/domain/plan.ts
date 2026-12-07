import { allocateIngredients, type IngredientNeed } from './ingredients.ts'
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
	/** Recipe ID to use per item; the item's first recipe otherwise. */
	readonly recipeChoice: { readonly [item: string]: string }
	/** Items to gather even though they have a recipe. */
	readonly gather: ReadonlyArray<string>
	/** Items already owned, used before crafting or gathering more. */
	readonly inventory: { readonly [item: string]: number }
	readonly ingredientGroups?: IngredientGroups
}

export interface PlanNode {
	item: string
	/** Total amount every consumer and target asks for. */
	needed: number
	fromInventory: number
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
	const groups = options.ingredientGroups ?? indexGroups.get(index) ?? {}
	const gather = new Set(options.gather)
	const recipeFor = (item: string): Recipe | undefined => {
		if (Object.hasOwn(groups, item)) return undefined
		if (gather.has(item)) return undefined
		const recipes = index.get(item)
		const chosen = options.recipeChoice[item]
		return recipes?.find((recipe) => recipe.id === chosen) ?? recipes?.[0]
	}

	// Depth-first post-order puts every ingredient before its consumers.
	// An ingredient that is already on the stack would make a cycle, such as
	// a seed grown into more seeds; it is gathered instead of crafted there.
	const order: string[] = []
	const state = new Map<string, 'visiting' | 'done'>()
	const cyclic = new Set<string>()
	const visit = (item: string) => {
		state.set(item, 'visiting')
		for (const input of recipeFor(item)?.inputs ?? []) {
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
	const groupNodes: PlanNode[] = []
	const groupNeeds: IngredientNeed[] = []
	for (const item of order.reverse()) {
		const need = needed.get(item) ?? 0
		const isGroup = Object.hasOwn(groups, item)
		const fromInventory = isGroup ? 0 : Math.min(remaining[item] ?? 0, need)
		if (!isGroup) remaining[item] = (remaining[item] ?? 0) - fromInventory
		const missing = need - fromInventory
		const recipe = recipeFor(item)
		if (!recipe) {
			const node: PlanNode = {
				item,
				needed: need,
				fromInventory,
				crafts: 0,
				surplus: 0,
				gather: missing,
			}
			nodes.push(node)
			if (isGroup) groupNodes.push(node)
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
			recipe,
			crafts,
			surplus: crafts * recipe.output.qty - missing,
			gather: 0,
		})
	}

	const allocated = allocateIngredients(
		[
			...groupNeeds,
			...targets.filter((target) => Object.hasOwn(groups, target.item)),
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
	for (const node of nodes)
		if (node.recipe)
			node.groupInventory = [...allocated.values()].flatMap(
				(allocation) => allocation.consumers.get(node.item) ?? []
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
