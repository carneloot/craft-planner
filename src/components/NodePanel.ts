import { groupMembers, ingredientOptions } from '#domain/ingredients'
import type { Catalog } from '#domain/planning/catalog'
import { IngredientChoice } from '#domain/planning/policy'
import {
	type GameData,
	ItemId,
	itemName,
	type Recipe,
	RecipeId,
} from '#domain/Recipe'
import { stepDuration } from '#domain/time'
import type { SavedPlan } from '#state/SavedPlans'
import { Duration, Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { Timer, X } from 'lucide'

import { Icon } from '../fluid/components/icons'
import { Select } from '../fluid/components/select'
import { type CollectionNotice, CollectionWarning } from './CollectionNotice.ts'
import { ActivityBar, type CraftingActivity } from './CraftingActivity.ts'
import {
	type Choice,
	type GraphNode,
	type GraphPlan,
	keyItem,
	rootItem,
} from './graphPlan.ts'
import { RecordCraft } from './RecordCraft.ts'
import {
	Button,
	formatCraftTime,
	formatQty,
	type ItemKind,
	kindClass,
	Progress,
	QtyInput,
} from './ui.ts'

/** The panel's messages, which PlanGraph handles among its own. */
export const nodePanelCases = {
	ClickedClosePanel: {},
	RecordedCraft: {
		item: ItemId,
		qty: Schema.Number,
		change: Schema.Record(ItemId, Schema.Number),
	},
	UpdatedOwned: { item: ItemId, value: Schema.String },
	ClickedGatherInstead: { item: ItemId },
	ClickedCraft: { item: ItemId },
	PickedRecipe: { item: ItemId, recipeId: RecipeId },
	PickedIngredient: { group: ItemId, item: IngredientChoice },
	ClickedSeeUses: { item: ItemId },
}

const NodePanelMessage = UiSchema.TaggedEnum(nodePanelCases)
type NodePanelMessage = typeof NodePanelMessage.Type

/** A card's one-line status. */
export function subtitle(node: GraphNode, catalog: Catalog): string {
	if (node.alternative)
		return `Alternative · ${subtitle({ ...node, alternative: undefined }, catalog)}`
	if (node.spare)
		return node.spare === 'owned'
			? 'Owned, not used'
			: catalog.recipes.has(keyItem(node.item))
				? 'Craftable alternative'
				: 'Not owned'
	const choice = node.choice
	if (choice && node.needed > 0 && node.gather > 0)
		return choice.mode === 'units'
			? `${formatQty(node.gather)} short`
			: `${formatQty(choice.batches - choice.coveredBatches)} of ${formatQty(choice.batches)} batches short`
	if (node.needed === 0) return 'No more needed'
	if (node.needed > 0 && node.fromInventory >= node.needed)
		return 'Covered by inventory'
	if (node.fromInProgress && node.crafts === 0 && node.gather === 0)
		return 'In progress'
	if (node.recipe) {
		const where = node.recipe.stations.join(' + ') || 'By hand'
		return `Craft ${formatQty(node.crafts)}× · ${where}`
	}
	if (node.fromCrafting)
		return `${formatQty(node.fromCrafting)} from planned crafts`
	return node.gather > 0
		? `Gather ${formatQty(node.gather)}`
		: 'Covered by inventory'
}

const recipeLabel = (recipe: Recipe) =>
	`${recipe.stations.join(' + ') || 'By hand'} (makes ${formatQty(recipe.output.qty)})`

/** Edits one item: owned count, recipe, and whether to craft or gather it. */
export function NodePanel<M>(
	h: Html.H<M>,
	node: GraphNode,
	plan: GraphPlan,
	catalog: Catalog,
	saved: SavedPlan,
	speed: number,
	game: GameData,
	kindOf: (item: string) => ItemKind,
	inventoryReadOnly: boolean,
	activity: CraftingActivity | undefined,
	collection: CollectionNotice | undefined
) {
	const message = (value: NodePanelMessage) => value as M
	const alternative = node.alternative
	if (alternative) {
		const name = itemName(game, rootItem(alternative.item))
		return h.div
			.attrs({ role: 'dialog', 'aria-label': name })
			.on('keydown', ({ key }) =>
				key === 'Escape'
					? message(NodePanelMessage.ClickedClosePanel())
					: undefined
			)
			.class(
				'absolute top-3 right-3 flex w-72 max-w-[calc(100%-1.5rem)] flex-col gap-3 rounded-lg border border-border bg-surface-3 p-4 shadow-xl'
			)
			.children(
				h.div.class('flex items-start justify-between gap-2').children(
					h.h3
						.class('text-sm font-semibold', kindClass(kindOf(node.item)))
						.children(name),
					h.button
						.attrs({ type: 'button', 'aria-label': 'Close' })
						.on('click', message(NodePanelMessage.ClickedClosePanel()))
						.class(
							'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
						)
						.children(Icon(X, { className: 'size-4' }))
				),
				h.p
					.class('text-xs text-muted-foreground')
					.children(
						`${formatQty(node.needed)} if selected · ${subtitle(node, catalog)}`
					),
				h.p
					.class('text-xs text-muted-foreground')
					.children(
						`Recipe preview for ${itemName(game, alternative.option)}. Not included in required materials until selected.`
					),
				Button(
					h,
					`Use for ${itemName(game, alternative.group)}`,
					message(
						NodePanelMessage.PickedIngredient({
							group: alternative.group,
							item: alternative.option,
						})
					)
				)
			)
	}
	const choice = node.choice
	const item = keyItem(node.item)
	const name = itemName(game, choice?.group ?? item)
	const owned = node.inventoryUsed
		? node.fromInventory
		: (saved.inventory[item] ?? 0)
	const group = choice ? undefined : game.ingredientGroups?.[item]
	const members = groupMembers(group)
	const duration = stepDuration(node, speed)
	const options = catalog.recipes.get(item) ?? []
	const craftable = (choice?.options ?? []).filter((option) =>
		catalog.recipes.has(option.item)
	)
	const alternativeGroups = node.spare
		? [
				...new Set(
					plan.nodes.flatMap((junction) =>
						junction.choice?.options.some((option) => option.item === node.item)
							? [junction.choice.group]
							: []
					)
				),
			]
		: []
	return h.div
		.attrs({ role: 'dialog', 'aria-label': name })
		.on('keydown', ({ key }) =>
			key === 'Escape'
				? message(NodePanelMessage.ClickedClosePanel())
				: undefined
		)
		.class(
			'absolute top-3 right-3 flex w-72 max-w-[calc(100%-1.5rem)] flex-col gap-3 rounded-lg border border-border bg-surface-3 p-4 shadow-xl'
		)
		.children(
			h.div.class('flex items-start justify-between gap-2').children(
				h.div.children(
					h.h3
						.class('text-sm font-semibold', kindClass(kindOf(node.item)))
						.children(name),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							`${formatQty(node.needed)} needed${choice ? ` for ${choice.consumers.map((item) => itemName(game, item)).join(', ')}` : ''} · ${subtitle(node, catalog)}`
						)
				),
				h.button
					.attrs({ type: 'button', 'aria-label': 'Close' })
					.on('click', message(NodePanelMessage.ClickedClosePanel()))
					.class(
						'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
					)
					.children(Icon(X, { className: 'size-4' }))
			),
			Progress(h, owned, node.needed),
			(node.fromInProgress ?? 0) > 0 &&
				h.p
					.class('text-xs text-muted-foreground')
					.children(
						`${formatQty(node.fromInProgress!)} already in progress. Not included in owned inventory.`
					),
			ActivityBar(h, name, activity),
			CollectionWarning(h, name, collection),
			node.recipe &&
				RecordCraft(h, {
					key: `record-${node.item}`,
					props: {
						gameId: game.id,
						item,
						cancellable: false,
						disabled: inventoryReadOnly,
					},
					onEmit: {
						Recorded: ({ item, qty, change }) =>
							message(NodePanelMessage.RecordedCraft({ item, qty, change })),
						Cancelled: () => undefined,
					},
				}),
			Duration.isPositive(duration) &&
				h.p
					.class('flex items-center gap-1 text-xs text-ember')
					.children(
						Icon(Timer, { className: 'size-3.5' }),
						formatCraftTime(duration)
					),
			choice && ChoiceDetails(h, node, choice, game, saved, inventoryReadOnly),
			choice &&
				craftable.length > 1 &&
				h.div
					.class('flex flex-col gap-1 text-xs text-muted-foreground')
					.children(
						'Craft with',
						Select(h, {
							key: `ingredient-${choice.group}`,
							props: {
								label: `Ingredient to craft for ${name}`,
								value: saved.ingredientChoice?.[choice.group] ?? '',
								size: 'compact',
								items: [
									{ value: '', label: 'Automatic' },
									...craftable.map((option) => ({
										value: option.item,
										label: itemName(game, option.item),
									})),
								],
							},
							onPick: (item) =>
								message(
									NodePanelMessage.PickedIngredient({
										group: choice.group,
										// '' is the Automatic option.
										item: item === '' ? '' : ItemId.make(item),
									})
								),
						}),
						h.p.children('Uses owned items first. Crafts only the shortfall.')
					),
			group &&
				h.div.class('flex flex-col gap-2').children(
					plan.nodes.flatMap(
						(consumer) =>
							consumer.recipe?.inputs
								.filter(
									(input) => input.item === node.item && group.mode !== 'units'
								)
								.map((input) =>
									h.p.class('text-xs text-muted-foreground').children(
										`${itemName(game, keyItem(consumer.item))}: ${ingredientOptions(
											input,
											game.ingredientGroups
										)
											.map(
												(alternative) =>
													`${formatQty(alternative.qty)} ${itemName(game, alternative.item)}`
											)
											.join(' or ')} per craft.`
									)
								) ?? []
					),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							'Covered by: ',
							node.inventoryUsed
								?.map(
									(stock) =>
										`${formatQty(stock.qty)} ${itemName(game, stock.item)}`
								)
								.join(', ') || 'no stock yet',
							'. Specific item requirements are reserved first.'
						),
					h.div.class('flex max-h-48 flex-col gap-2 overflow-y-auto').children(
						members.map((item) =>
							h.label
								.class(
									'flex items-center justify-between gap-2 text-xs text-muted-foreground'
								)
								.children(
									itemName(game, item),
									QtyInput(h, {
										label: `${itemName(game, item)} owned`,
										value: saved.inventory[item] ?? 0,
										disabled: inventoryReadOnly,
										onInput: (value) =>
											message(NodePanelMessage.UpdatedOwned({ item, value })),
									})
								)
						)
					)
				),
			!choice &&
				(!group || (saved.inventory[item] ?? 0) > 0) &&
				h.label
					.class(
						'flex items-center justify-between gap-2 text-xs text-muted-foreground'
					)
					.children(
						'Have',
						QtyInput(h, {
							label: `${name} owned`,
							value: saved.inventory[item] ?? 0,
							disabled: inventoryReadOnly,
							onInput: (value) =>
								message(NodePanelMessage.UpdatedOwned({ item, value })),
						})
					),
			node.recipe &&
				options.length > 1 &&
				h.div
					.class('flex flex-col gap-1 text-xs text-muted-foreground')
					.children(
						'Recipe',
						Select(h, {
							key: `recipe-${node.item}`,
							props: {
								label: `Recipe for ${name}`,
								value: node.recipe.id,
								size: 'compact',
								items: options.map((option) => ({
									value: option.id,
									label: recipeLabel(option),
								})),
							},
							onPick: (recipeId) =>
								message(
									NodePanelMessage.PickedRecipe({
										item,
										recipeId: RecipeId.make(recipeId),
									})
								),
						})
					),
			node.recipe
				? Button(
						h,
						'Gather instead',
						message(NodePanelMessage.ClickedGatherInstead({ item }))
					)
				: !node.spare &&
						catalog.recipes.has(item) &&
						Button(
							h,
							'Craft instead',
							message(NodePanelMessage.ClickedCraft({ item }))
						),
			catalog.recipes.has(item) &&
				alternativeGroups.map((group) =>
					Button(
						h,
						`Use for ${itemName(game, group)}`,
						message(NodePanelMessage.PickedIngredient({ group, item }))
					)
				),
			Button(
				h,
				'See what it makes',
				message(
					NodePanelMessage.ClickedSeeUses({ item: choice?.group ?? item })
				)
			)
		)
}

/** A group's options, their combined use, and the shortfall. */
function ChoiceDetails<M>(
	h: Html.H<M>,
	node: GraphNode,
	choice: Choice,
	game: GameData,
	saved: SavedPlan,
	inventoryReadOnly: boolean
) {
	const name = (item: ItemId) => itemName(game, item)
	const used = (item: ItemId) =>
		node.inventoryUsed?.find((stock) => stock.item === item)?.qty ?? 0
	return h.div
		.class('flex flex-col gap-2 text-xs text-muted-foreground')
		.children(
			h.p.children(
				choice.mode === 'units'
					? 'Any mix of these items, one per unit.'
					: `${formatQty(choice.perBatch)} per craft, ${formatQty(choice.batches)} ${choice.batches === 1 ? 'craft' : 'crafts'}. Each craft uses one option.`
			),
			h.p.children(
				'Covered by: ',
				node.inventoryUsed
					?.map((stock) => `${formatQty(stock.qty)} ${name(stock.item)}`)
					.join(', ') || 'no stock yet',
				'. Specific item requirements are reserved first.'
			),
			h.div.class('flex max-h-48 flex-col gap-2 overflow-y-auto').children(
				choice.options.map((option) =>
					h.label.class('flex items-center justify-between gap-2').children(
						h.span
							.class('flex min-w-0 flex-col')
							.children(
								h.span.class('text-foreground').children(name(option.item)),
								[
									choice.mode !== 'units' &&
										`${formatQty(option.qty)} per craft`,
									used(option.item) > 0 &&
										`${formatQty(used(option.item))} used`,
								]
									.filter(Boolean)
									.join(' · ')
							),
						QtyInput(h, {
							label: `${name(option.item)} owned`,
							value: saved.inventory[option.item] ?? 0,
							disabled: inventoryReadOnly,
							onInput: (value) =>
								NodePanelMessage.UpdatedOwned({
									item: option.item,
									value,
								}) as M,
						})
					)
				)
			),
			node.gather > 0 &&
				h.p
					.class('text-ember')
					.children(
						choice.mode === 'units'
							? `${formatQty(node.gather)} missing: any mix of the items above.`
							: `Each missing craft needs ${choice.options.map((option) => `${formatQty(option.qty)} ${name(option.item)}`).join(' or ')}.`
					)
		)
}
