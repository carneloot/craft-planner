import type { Stack } from '../Recipe.ts'

export interface CraftingOrder {
	/** Every reachable item, each consumer before its ingredients. */
	readonly order: ReadonlyArray<string>
	/** Whether crafting `item` from `input` would loop back into itself. */
	readonly isCyclic: (item: string, input: string) => boolean
}

/**
 * Orders the items reachable from the targets with a depth-first post-order,
 * reversed so consumers come first. An ingredient that is already on the stack
 * would make a cycle, such as a seed grown into more seeds; the planner
 * gathers it there instead of crafting it.
 */
export function craftingOrder(
	targets: ReadonlyArray<Stack>,
	inputsFor: (item: string) => ReadonlyArray<Stack>
): CraftingOrder {
	const order: string[] = []
	const state = new Map<string, 'visiting' | 'done'>()
	const cyclic = new Set<string>()
	const key = (item: string, input: string) => `${item}\u0000${input}`
	const visit = (item: string) => {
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
