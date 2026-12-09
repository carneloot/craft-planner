import type { Inventory } from '#domain/craft'
import { allocateIngredients } from '#domain/ingredients'
import type { InventoryAccess } from '#domain/inventory'
import type { Plan } from '#domain/plan'
import { ingredientNeeds, needConsumers } from '#domain/planning/views'
import { type GameData, type ItemId, itemName } from '#domain/Recipe'
import { Record as Rec, Schema } from 'effect'
import type { Html } from 'effect/ui/html'
import { ArrowUpToLine, Clock } from 'lucide'

import { Icon } from '../fluid/components/icons'
import { formatQty } from './ui.ts'

export const CollectionNotice = Schema.Struct({
	label: Schema.String,
	detail: Schema.String,
	queued: Schema.optionalKey(Schema.Boolean),
})
export type CollectionNotice = typeof CollectionNotice.Type

/** Ownership satisfies the plan, but stored stock can still need collecting. */
export function collectionNotices(
	plan: Plan,
	inventory: Inventory,
	access: InventoryAccess | null,
	stale: boolean,
	game: GameData
): Record<ItemId, CollectionNotice> {
	if (!access) return {}
	const result: Record<ItemId, CollectionNotice> = {}
	for (const node of plan.nodes) {
		const needs = ingredientNeeds(plan, node)
		const allocated = allocateIngredients(
			needs,
			inventory,
			game.ingredientGroups
		)
		const covered = (stock: ReturnType<typeof allocateIngredients>) =>
			[...new Set(needs.map((input) => input.item))].every(
				(item) =>
					(stock.get(item)?.qty ?? 0) >=
					needs
						.filter((input) => input.item === item)
						.reduce((sum, input) => sum + input.qty, 0)
			)
		// Do not suggest collection when more must be made/gathered, or when
		// accessible alternatives already satisfy every requirement.
		if (!covered(allocated)) continue
		const accessible = allocateIngredients(
			needs,
			Rec.fromEntries(
				Rec.toEntries(access).map(([item, stock]) => [item, stock.accessible])
			),
			game.ingredientGroups
		)
		if (covered(accessible)) continue
		const consumers = needConsumers(plan, node)
		const isQueued = (item: ItemId, output: ItemId | undefined) =>
			output !== undefined && output !== item && consumers.has(output)
		const queuedStock = Rec.fromEntries(
			Rec.toEntries(access).map(([item, stock]) => [
				item,
				stock.accessible +
					stock.stored.reduce(
						(sum, source) =>
							sum + (isQueued(item, source.output) ? source.qty : 0),
						0
					),
			])
		)
		if (
			covered(allocateIngredients(needs, queuedStock, game.ingredientGroups))
		) {
			result[node.item] = {
				label: stale ? 'Last known · In workstation' : 'In workstation',
				detail: `${stale ? 'Last known stored ingredients' : 'Stored ingredients'} already loaded in workstations making ${[...consumers].map((item) => itemName(game, item)).join(', ')}. Unfinished output is not owned.`,
				queued: true,
			}
			continue
		}
		const used = new Map<ItemId, number>()
		for (const { stocks } of allocated.values())
			for (const { item, qty } of stocks)
				used.set(item, (used.get(item) ?? 0) + qty)
		const missing = [...used].flatMap(([item, qty]) => {
			const stock = access[item]
			const collect = qty - (queuedStock[item] ?? 0)
			const sources =
				stock?.stored.filter((source) => !isQueued(item, source.output)) ?? []
			if (collect <= 0 || !sources.length) return []
			return [
				`${formatQty(collect)} ${itemName(game, item)} from ${sources.map((source) => `${source.name} (${formatQty(source.qty)})`).join(', ')}`,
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
			'aria-label': `${item} ${notice.queued ? 'ingredients in workstation' : 'collection needed'}`,
			title: notice.detail,
		})
		.class(
			notice.queued ? 'text-intermediate' : 'text-ember',
			compact ? 'truncate text-[10px] leading-3' : 'text-xs'
		)
		.children(
			h.p.class('flex items-center gap-1').children(
				Icon(notice.queued ? Clock : ArrowUpToLine, {
					className: 'size-[1.2em] shrink-0',
				}),
				h.span.class('truncate').children(notice.label)
			),
			!compact &&
				h.p
					.class('mt-1 break-words text-muted-foreground')
					.children(notice.detail)
		)
}
