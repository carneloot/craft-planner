import type { Inventory } from '#domain/craft'
import type { InventoryAccess } from '#domain/inventory'
import type { Plan } from '#domain/plan'
import { type GameData, itemName } from '#domain/Recipe'
import { Schema } from 'effect'
import type { Html } from 'effect/ui/html'

import { formatQty } from './ui.ts'

export const CollectionNotice = Schema.Struct({
	label: Schema.String,
	detail: Schema.String,
})
export type CollectionNotice = typeof CollectionNotice.Type

/** Ownership satisfies the plan, but stored stock can still need collecting. */
export function collectionNotices(
	plan: Plan,
	inventory: Inventory,
	access: InventoryAccess | null,
	stale: boolean,
	game: GameData
): Record<string, CollectionNotice> {
	if (!access) return {}
	const result: Record<string, CollectionNotice> = {}
	for (const node of plan.nodes) {
		const needs =
			node.crafts > 0 && node.recipe
				? node.recipe.inputs.map((input) => ({
						item: input.item,
						qty: input.qty * node.crafts,
					}))
				: [{ item: node.item, qty: node.needed }]
		// Do not suggest that collection alone is sufficient when more must be made/gathered.
		if (needs.some(({ item, qty }) => (inventory[item] ?? 0) < qty)) continue
		const missing = needs.flatMap(({ item, qty }) => {
			const stock = access[item]
			const collect = qty - (stock?.accessible ?? 0)
			if (collect <= 0 || !stock?.stored.length) return []
			return [
				`${formatQty(collect)} ${itemName(game, item)} from ${stock.stored.map((source) => `${source.name} (${formatQty(source.qty)})`).join(', ')}`,
			]
		})
		if (missing.length)
			result[node.item] = {
				label: stale
					? 'Last known · Collect from storage'
					: 'Collect from storage',
				detail: `${missing.join('; ')}. Total owned is sufficient, but these items are not available from your backpack or crafting-stock chests.`,
			}
	}
	return result
}

export function CollectionWarning<M>(
	h: Html.H<M>,
	item: string,
	notice: CollectionNotice | undefined,
	compact = false
) {
	if (!notice) return null
	return h.div
		.attrs({
			role: 'note',
			'aria-label': `${item} collection needed`,
			title: notice.detail,
		})
		.class('text-ember', compact ? 'truncate text-[10px] leading-3' : 'text-xs')
		.children(
			h.p.children(`↥ ${notice.label}`),
			!compact &&
				h.p
					.class('mt-1 break-words text-muted-foreground')
					.children(notice.detail)
		)
}
