import type { Stack } from '../Recipe.ts'

/** Owned stock as the planner hands it out. Never changes the inventory. */
export interface StockLedger {
	/** Takes up to `qty` of an item for an exact requirement; returns the amount taken. */
	readonly take: (item: string, qty: number) => number
	/** Removes stock already allocated to group requirements. */
	readonly remove: (stocks: ReadonlyArray<Stack>) => void
	/** Keeps stock for an exact requirement not reached yet away from groups. */
	readonly hold: (item: string, qty: number) => void
	readonly release: (item: string) => void
	/** Stock left for group requirements: what is not taken or held. */
	readonly free: () => Record<string, number>
}

export function stockLedger(inventory: {
	readonly [item: string]: number
}): StockLedger {
	const remaining: Record<string, number> = { ...inventory }
	const held = new Map<string, number>()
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
			Object.fromEntries(
				Object.entries(remaining).map(([item, qty]) => [
					item,
					Math.max(0, qty - (held.get(item) ?? 0)),
				])
			),
	}
}
