import type { ItemId, Stack } from '../Recipe.ts'

export interface CraftingOrder {
	/** Every reachable item, each consumer before its ingredients. */
	readonly order: ReadonlyArray<ItemId>
	/** Whether crafting `item` from `input` would loop back into itself. */
	readonly isCyclic: (item: ItemId, input: ItemId) => boolean
}

/**
 * Orders the items reachable from the targets with a depth-first post-order,
 * reversed so consumers come first. An ingredient that is already on the stack
 * would make a cycle, such as a seed grown into more seeds; the planner
 * gathers it there instead of crafting it.
 */
export function craftingOrder(
	targets: ReadonlyArray<Stack>,
	inputsFor: (item: ItemId) => ReadonlyArray<Stack>
): CraftingOrder {
	const order: ItemId[] = []
	const state = new Map<ItemId, 'visiting' | 'done'>()
	const cyclic = new Set<string>()
	const key = (item: ItemId, input: ItemId) => `${item}\u0000${input}`
	const visit = (item: ItemId) => {
		state.set(item, 'visiting')
		for (const input of inputsFor(item)) {
			const inputState = state.get(input.item)
			if (inputState === 'visiting') cyclic.add(key(item, input.item))
			else if (!inputState) visit(input.item)
		}
		state.set(item, 'done')
		order.push(item)
	}
	for (const target of targets) if (!state.has(target.item)) visit(target.item)
	return {
		order: order.reverse(),
		isCyclic: (item, input) => cyclic.has(key(item, input)),
	}
}
