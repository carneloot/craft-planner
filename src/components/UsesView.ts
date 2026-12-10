import { ingredientOptions } from '#domain/ingredients'
import {
	type GameData,
	type ItemId,
	type Recipe,
	itemName,
} from '#domain/Recipe'
import { usesOf } from '#domain/uses'
import type { Html } from 'effect/ui/html'

import { catalogFor, kindsFor, usesIndexFor } from './plans.ts'
import { Button, formatQty, kindClass, SectionTitle } from './ui.ts'

const stations = (recipe: Recipe) => recipe.stations.join(' + ') || 'By hand'

/**
 * What can be made from `item`: the recipes that take it, then the items
 * those lead to, nearest first. Clicking an item shows its own uses.
 */
export function UsesView<M>(
	h: Html.H<M>,
	options: {
		readonly game: GameData
		readonly item: ItemId
		readonly onShowUses: (item: ItemId) => M
		readonly onPlan: (item: ItemId) => M
	}
) {
	const nameOf = (item: ItemId) => itemName(options.game, item)
	const { direct, further } = usesOf(usesIndexFor(options.game), options.item)
	const total =
		new Set(direct.map((recipe) => recipe.output.item)).size +
		further.reduce((sum, items) => sum + items.length, 0)
	const catalog = catalogFor(options.game)
	const kindOf = kindsFor(catalog)
	const ItemLink = (item: ItemId) =>
		h.button
			.attrs({ type: 'button', title: `Show what ${nameOf(item)} is used for` })
			.on('click', options.onShowUses(item))
			.class(
				'cursor-pointer text-left hover:underline',
				kindClass(kindOf(item))
			)
			.children(nameOf(item))

	return h.div
		.class('flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4')
		.children(
			h.div
				.class('flex flex-wrap items-start justify-between gap-x-4 gap-y-2')
				.children(
					h.div.children(
						h.h2
							.class('text-lg font-semibold', kindClass(kindOf(options.item)))
							.children(nameOf(options.item)),
						h.p
							.class('text-sm text-muted-foreground')
							.children(
								direct.length === 0
									? 'No recipe uses this item.'
									: `Used in ${direct.length} ${direct.length === 1 ? 'recipe' : 'recipes'}, leading to ${total} ${total === 1 ? 'item' : 'items'}.`
							)
					),
					// The plan only takes items it can craft.
					catalog.recipes.has(options.item) &&
						Button(h, 'Add to plan', options.onPlan(options.item), 'secondary')
				),
			direct.length > 0 &&
				h.section.class('flex flex-col gap-2').children(
					SectionTitle(h).children('Used directly in'),
					h.ul.class('flex flex-col gap-2').children(
						direct.map((recipe) => {
							const uses = recipe.inputs.reduce((sum, input) => {
								if (input.item === options.item) return sum + input.qty
								const alternative = ingredientOptions(
									input,
									options.game.ingredientGroups
								).find((stock) => stock.item === options.item)
								return sum + (alternative?.qty ?? 0)
							}, 0)
							return h.li
								.class(
									'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-surface-3 px-4 py-3'
								)
								.children(
									h.div
										.class('min-w-48 flex-1')
										.children(
											h.p
												.class('text-sm')
												.children(
													h.span
														.class('font-semibold text-ember')
														.children(formatQty(uses)),
													` ${nameOf(options.item)} → ${formatQty(recipe.output.qty)} `,
													ItemLink(recipe.output.item)
												),
											h.p
												.class('text-xs text-muted-foreground')
												.children(
													`${stations(recipe)} · `,
													recipe.inputs
														.map(
															(input) =>
																`${formatQty(input.qty)} ${nameOf(input.item)}`
														)
														.join(' · ')
												)
										),
									Button(h, 'Plan 1', options.onPlan(recipe.output.item))
								)
						})
					)
				),
			further.length > 0 &&
				h.section.class('flex flex-col gap-3').children(
					SectionTitle(h).children('Leads to'),
					further.map((items, depth) =>
						h.div
							.class('flex flex-col gap-1')
							.children(
								h.p
									.class('text-xs text-muted-foreground')
									.children(`${depth + 2} crafts away · ${items.length}`),
								h.ul
									.class('flex flex-wrap gap-1.5 text-sm')
									.children(
										items
											.toSorted((a, b) => nameOf(a).localeCompare(nameOf(b)))
											.map((item) =>
												h.li.children(
													ItemLink(item).class(
														'rounded-md border border-border bg-surface-3 px-2 py-0.5 hover:border-ember hover:no-underline'
													)
												)
											)
									)
							)
					)
				)
		)
}
