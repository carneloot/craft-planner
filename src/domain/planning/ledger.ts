import { Record as Rec } from 'effect'

import type { ItemId, Stack } from '../Recipe.ts'

/** Owned stock as the planner hands it out. Never changes the inventory. */
export interface StockLedger {
	/** Takes up to `qty` of an item for an exact requirement; returns the amount taken. */
	readonly take: (item: ItemId, qty: number) => number
	/** Removes stock already allocated to group requirements. */
	readonly remove: (stocks: ReadonlyArray<Stack>) => void
	/** Keeps stock for an exact requirement not reached yet away from groups. */
	readonly hold: (item: ItemId, qty: number) => void
	readonly release: (item: ItemId) => void
	/** Stock left for group requirements: what is not taken or held. */
	readonly free: () => Record<ItemId, number>
}

export function stockLedger(inventory: {
	readonly [item: ItemId]: number
}): StockLedger {
	const remaining: Record<ItemId, number> = { ...inventory }
	const held = new Map<ItemId, number>()
	return {
		take: (item, qty) => {
			const taken = Math.min(remaining[item] ?? 0, qty)
			remaining[item] = (remaining[item] ?? 0) - taken
			return taken
		},
		remove: (stocks) => {
			for (const stock of stocks)
				remaining[stock.item] = (remaining[stock.item] ?? 0) - stock.qty
		},
		hold: (item, qty) => {
			held.set(item, qty)
		},
		release: (item) => {
			held.delete(item)
		},
		free: () =>
			Rec.fromEntries(
				Rec.toEntries(remaining).map(([item, qty]) => [
					item,
					Math.max(0, qty - (held.get(item) ?? 0)),
				])
			),
	}
}
