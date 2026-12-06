import type { Recipe, Stack } from './Recipe.ts'

export type RecipeIndex = Map<string, ReadonlyArray<Recipe>>

export function indexRecipes(recipes: ReadonlyArray<Recipe>): RecipeIndex {
	const index: RecipeIndex = new Map()
	for (const recipe of recipes) {
		index.set(recipe.output.item, [
			...(index.get(recipe.output.item) ?? []),
			recipe,
		])
	}
	return index
}

export interface PlanOptions {
	/** Recipe ID to use per item; the item's first recipe otherwise. */
	readonly recipeChoice: { readonly [item: string]: string }
	/** Items to gather even though they have a recipe. */
	readonly gather: ReadonlyArray<string>
	/** Items already owned, used before crafting or gathering more. */
	readonly inventory: { readonly [item: string]: number }
}

export interface PlanNode {
	item: string
	/** Total amount every consumer and target asks for. */
	needed: number
	fromInventory: number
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
	const gather = new Set(options.gather)
	const recipeFor = (item: string): Recipe | undefined => {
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
	for (const item of order.reverse()) {
		const need = needed.get(item) ?? 0
		const fromInventory = Math.min(options.inventory[item] ?? 0, need)
		const missing = need - fromInventory
		const recipe = recipeFor(item)
		if (!recipe) {
			nodes.push({
				item,
				needed: need,
				fromInventory,
				crafts: 0,
				surplus: 0,
				gather: missing,
			})
			continue
		}
		const crafts = Math.ceil(missing / recipe.output.qty)
		for (const input of recipe.inputs) {
			const qty = crafts * input.qty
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
