import { groupMembers, ingredientOptions } from '#domain/ingredients'
import type { Catalog } from '#domain/planning/catalog'
import { IngredientChoice } from '#domain/planning/policy'
import { recipeShares } from '#domain/planning/views'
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
import { Html } from 'effect/ui/html'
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
	type UpgradeChain,
	upgradeStart,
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
	/** `menu` when picked in a card's recipe menu, which keeps focus. */
	PickedRecipe: {
		item: ItemId,
		recipeId: RecipeId,
		menu: Schema.optionalKey(Schema.Boolean),
	},
	/** Crafts of an extra recipe for a split item; 0 removes it. */
	ChangedRecipeShare: {
		item: ItemId,
		recipeId: RecipeId,
		/** null removes the recipe; 0 keeps it unused. */
		crafts: Schema.NullOr(Schema.Number),
		menu: Schema.optionalKey(Schema.Boolean),
	},
	/** `menu` when picked in a junction's menu, which keeps focus. */
	PickedIngredient: {
		group: ItemId,
		item: IngredientChoice,
		menu: Schema.optionalKey(Schema.Boolean),
	},
	/** Units of a group's shortfall one member gathers; null removes it. */
	ChangedIngredientShare: {
		group: ItemId,
		item: ItemId,
		qty: Schema.NullOr(Schema.Number),
		menu: Schema.optionalKey(Schema.Boolean),
	},
	ClickedSeeUses: { item: ItemId },
	ClosedRecipeMenu: {},
	TypedRecipeQuery: { value: Schema.String },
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
	const kinds = choice?.gatherAs?.filter((stack) => stack.qty > 0).length ?? 0
	if (choice && node.needed > 0 && node.gather > 0 && kinds > 1)
		return `Split · ${kinds} kinds`
	if (choice && node.needed > 0 && node.gather > 0)
		return choice.mode === 'units'
			? `${formatQty(node.gather)} short`
			: `${formatQty(choice.batches - choice.coveredBatches)} of ${formatQty(choice.batches)} batches short`
	if (node.recipeOf)
		return `Craft ${formatQty(node.crafts)}× · ${node.recipe!.stations.join(' + ') || 'By hand'}`
	if (node.needed === 0) return 'No more needed'
	if (node.shares?.length)
		return `Split · ${recipeShares({ ...node, recipe: node.recipe! }).length} recipes`
	if (node.upgrade) {
		const start = upgradeStart(node.upgrade)
		const level = node.recipe!.upgrade!.level
		return `${node.upgrade.path || 'Standard'} · ${start === level ? `+${level}` : `+${start} → +${level}`}`
	}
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

/** What a recipe consumes, where (unless a heading says so), and its yield when above 1. */
export const recipeLabel = (recipe: Recipe, game: GameData, station = true) =>
	[
		recipe.inputs
			.map((input) => `${formatQty(input.qty)} ${itemName(game, input.item)}`)
			.join(' + '),
		station && (recipe.stations.join(' + ') || 'By hand'),
		recipe.output.qty > 1 ? `makes ${formatQty(recipe.output.qty)}` : '',
	]
		.filter(Boolean)
		.join(' · ')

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
	if (node.recipeOf)
		return RecipeNodePanel(
			h,
			node,
			node.recipeOf,
			plan,
			game,
			inventoryReadOnly
		)
	const choice = node.choice
	const item = keyItem(node.item)
	const name = itemName(game, node.upgrade?.base ?? choice?.group ?? item)
	const nextUpgrade = node.upgrade?.steps.find((step) => step.crafts > 0)
	const recordItem = nextUpgrade ? keyItem(nextUpgrade.item) : item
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
			'absolute top-3 right-3 flex max-h-[calc(100%-1.5rem)] w-72 max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface-3 p-4 shadow-xl [&>*]:shrink-0'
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
			node.upgrade && UpgradeDetails(h, node.upgrade, game),
			nextUpgrade &&
				h.p
					.class('text-xs font-medium')
					.children(`Next upgrade · +${nextUpgrade.recipe.upgrade!.level}`),
			node.recipe &&
				(!node.upgrade || nextUpgrade) &&
				RecordCraft(h, {
					key: `record-${recordItem}`,
					props: {
						gameId: game.id,
						item: recordItem,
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
						node.upgrade ? `Have +${node.recipe!.upgrade!.level}` : 'Have',
						QtyInput(h, {
							label: `${itemName(game, item)} owned`,
							value: saved.inventory[item] ?? 0,
							disabled: inventoryReadOnly,
							onInput: (value) =>
								message(NodePanelMessage.UpdatedOwned({ item, value })),
						})
					),
			node.recipe &&
				options.length > 1 &&
				RecipeList(h, node, item, name, options, game, catalog, saved),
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

/**
 * An item's recipes: extra recipes with their crafts, then the main recipe,
 * which crafts the rest, and a menu to split off another recipe.
 */
function RecipeList<M>(
	h: Html.H<M>,
	node: GraphNode,
	item: ItemId,
	name: string,
	options: ReadonlyArray<Recipe>,
	game: GameData,
	catalog: Catalog,
	saved: SavedPlan
) {
	const message = (value: NodePanelMessage) => value as M
	const main = node.recipe!
	const shares = savedShares(saved, item, options, main)
	const mainCrafts = node.crafts
	const splittable = options.filter(
		(recipe) =>
			recipe.id !== main.id &&
			!shares.some((share) => share.recipe.id === recipe.id) &&
			canSplit(recipe, catalog)
	)
	return h.div
		.class('flex flex-col gap-2 text-xs text-muted-foreground')
		.children(
			'Recipes',
			shares.map((share) =>
				h.div
					.key(share.recipe.id)
					.class('flex flex-col gap-1 border-b border-border pb-2')
					.children(
						h.span
							.class('text-foreground')
							.children(recipeLabel(share.recipe, game)),
						h.div.class('flex items-center justify-between gap-2').children(
							h.button
								.attrs({
									type: 'button',
									'aria-label': `Stop using ${recipeLabel(share.recipe, game)}`,
								})
								.on(
									'click',
									message(
										NodePanelMessage.ChangedRecipeShare({
											item,
											recipeId: share.recipe.id,
											crafts: null,
										})
									)
								)
								.class(
									'inline-flex cursor-pointer items-center gap-1 rounded px-1 hover:bg-hover hover:text-foreground'
								)
								.children(Icon(X, { className: 'size-3' }), 'Remove'),
							share.recipe.output.qty > 1 &&
								h.span
									.class('ml-auto tabular-nums')
									.children(
										`makes ${formatQty(share.crafts * share.recipe.output.qty)}`
									),
							QtyInput(h, {
								label: `Crafts with ${recipeLabel(share.recipe, game)}`,
								value: share.crafts,
								onInput: (value) =>
									message(
										NodePanelMessage.ChangedRecipeShare({
											item,
											recipeId: share.recipe.id,
											crafts: Math.max(0, Math.floor(Number(value) || 0)),
										})
									),
							})
						)
					)
			),
			Select(h, {
				key: `recipe-${node.item}`,
				props: {
					label: `Recipe for ${name}`,
					value: main.id,
					size: 'compact',
					items: options
						.filter(
							(option) => !shares.some((share) => share.recipe.id === option.id)
						)
						.map((option) => ({
							value: option.id,
							label: recipeLabel(option, game),
						})),
				},
				onPick: (recipeId) =>
					message(
						NodePanelMessage.PickedRecipe({
							item,
							recipeId: RecipeId.make(recipeId),
						})
					),
			}),
			shares.length > 0 &&
				h.span.children(
					`Crafts the rest: ${formatQty(mainCrafts)}× · ${formatQty(mainCrafts * main.output.qty)} ${name}`
				),
			splittable.length > 0 &&
				Select(h, {
					key: `split-${node.item}`,
					props: {
						label: `Make part of ${name} with another recipe`,
						placeholder: 'Make part with another recipe…',
						size: 'compact',
						items: splittable.map((option) => ({
							value: option.id,
							label: recipeLabel(option, game),
						})),
					},
					onPick: (recipeId) =>
						message(
							NodePanelMessage.ChangedRecipeShare({
								item,
								recipeId: RecipeId.make(recipeId),
								crafts: Math.max(1, Math.floor(mainCrafts / 2)),
							})
						),
				})
		)
}

/** An item's extra recipes as saved, so a recipe set to 0 crafts stays editable. */
function savedShares(
	saved: SavedPlan,
	item: ItemId,
	options: ReadonlyArray<Recipe>,
	main: Recipe | undefined
) {
	return (saved.recipeSplit?.[item] ?? []).flatMap((share) => {
		const recipe = options.find((option) => option.id === share.recipe)
		return recipe && recipe !== main ? [{ recipe, crafts: share.crafts }] : []
	})
}

/** Group ingredients are planned per item, so those recipes cannot share. */
const canSplit = (recipe: Recipe, catalog: Catalog) =>
	!recipe.inputs.some((input) => Object.hasOwn(catalog.groups, input.item))

/** Where focus lands when the recipe menu opens: the search, or the menu itself. */
export const RecipeSearch = Html.ref('RecipeSearch', 'input')
export const RecipeMenuBox = Html.ref('RecipeMenuBox', 'div')

/**
 * A junction's group members, opened from its chip on the graph: the kind
 * gathering the rest and the kinds split off, then every other kind to use
 * for the rest or to split off. One-kind groups count whole batches.
 */
export function GroupMenu<M>(
	h: Html.H<M>,
	node: GraphNode,
	catalog: Catalog,
	saved: SavedPlan,
	game: GameData,
	query: string
) {
	const message = (value: NodePanelMessage) => value as M
	const choice = node.choice!
	const group = choice.group
	const name = (item: ItemId) => itemName(game, item)
	const members = groupMembers(catalog.groups[group])
	const chosen = saved.ingredientChoice?.[group] || undefined
	const craftable = members.filter((item) => catalog.recipes.has(item))
	// Shares only split a gathered shortfall, never a crafted one.
	const mainCrafts = chosen
		? catalog.recipes.has(chosen)
		: craftable.length > 0 && !saved.gather.includes(group)
	const shares = (saved.ingredientSplit?.[group] ?? []).filter(
		(share) => share.item !== chosen
	)
	const rest =
		choice.gatherAs?.find((stack) => stack.item === (chosen ?? group))?.qty ??
		node.gather
	const batched = choice.mode === 'oneKind'
	const step = batched ? choice.perBatch : 1
	const amount = (qty: number) =>
		batched
			? `${formatQty(qty / step)} batch${qty === step ? '' : 'es'}`
			: formatQty(qty)
	const have = (item: ItemId) =>
		`have ${formatQty(saved.inventory[item] ?? 0)}${catalog.recipes.has(item) ? ' · craftable' : ''}`
	const anyLabel = craftable.length > 0 ? 'Automatic' : 'Any kind'
	const search = query.trim().toLowerCase()
	const others = members.filter(
		(item) =>
			item !== chosen &&
			!shares.some((share) => share.item === item) &&
			(!search || name(item).toLowerCase().includes(search))
	)
	const heading = (text: string) =>
		h.p
			.class('px-2 pt-2 pb-0.5 text-[11px] text-muted-foreground')
			.children(text)
	const row = (
		key: string,
		label: string,
		detail: string,
		...end: ReadonlyArray<unknown>
	) =>
		h.div
			.key(key)
			.class('flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-hover')
			.children(
				h.span
					.class('min-w-0 flex-1')
					.children(
						h.span.class('block').children(label),
						h.span
							.class('block text-[11px] text-muted-foreground')
							.children(detail)
					),
				...(end as ReadonlyArray<never>)
			)
	const action = (label: string, target: string, value: NodePanelMessage) =>
		h.button
			.attrs({ type: 'button', 'aria-label': `${label} ${target}` })
			.on('click', message(value))
			.class(
				'h-7 shrink-0 cursor-pointer rounded border border-border px-2 text-[11px] hover:border-muted-foreground focus-visible:outline-2 focus-visible:outline-ember'
			)
			.children(label)
	const consumer = choice.consumers.map(name).join(', ')
	return h.div
		.ref(RecipeMenuBox)
		.attrs({
			role: 'dialog',
			'aria-label': `${name(group)} for ${consumer}`,
			tabindex: '-1',
		})
		.on('keydown', ({ key }) =>
			key === 'Escape'
				? message(NodePanelMessage.ClosedRecipeMenu())
				: undefined
		)
		.class(
			'flex max-h-80 min-h-0 w-75 max-w-[calc(100%-1rem)] flex-col rounded-lg border border-border bg-surface-3 text-xs shadow-xl outline-none'
		)
		.children(
			h.div
				.class('flex items-center justify-between gap-2 pt-1.5 pr-1.5 pl-3')
				.children(
					h.span
						.class('font-medium')
						.children(
							`${name(group)} for ${consumer} `,
							h.span
								.class('font-normal text-muted-foreground')
								.children(`${members.length} kinds`)
						),
					h.button
						.attrs({ type: 'button', 'aria-label': 'Close' })
						.on('click', message(NodePanelMessage.ClosedRecipeMenu()))
						.class(
							'grid size-7 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
						)
						.children(Icon(X, { className: 'size-4' }))
				),
			h.p
				.class('px-3 pb-1.5 text-[11px] text-muted-foreground')
				.children(
					batched
						? `${formatQty(choice.batches)} batches · each uses ${formatQty(step)} of one kind`
						: `${formatQty(node.needed)} needed · kinds can mix`
				),
			members.length > 8 &&
				h.input
					.ref(RecipeSearch)
					.attrs({
						type: 'search',
						placeholder: `Search ${members.length} kinds…`,
						'aria-label': `Search ${name(group)} kinds`,
						value: query,
					})
					.on('input', ({ value }) =>
						message(NodePanelMessage.TypedRecipeQuery({ value }))
					)
					.class(
						'mx-3 mb-1.5 h-8 rounded-md border border-border bg-transparent px-2 text-base outline-none focus-visible:border-ember sm:text-xs'
					),
			h.div.class('min-h-0 overflow-y-auto px-1 pb-1.5').children(
				heading('In use'),
				row(
					'main',
					chosen ? name(chosen) : anyLabel,
					chosen
						? have(chosen)
						: mainCrafts
							? 'craft the first craftable kind'
							: 'decide in game',
					h.span.class('shrink-0 text-[10px] text-ember').children('main'),
					h.span
						.class('shrink-0 text-muted-foreground tabular-nums')
						.children(
							mainCrafts
								? 'crafts the rest'
								: `${shares.length ? 'rest · ' : ''}${amount(rest)}`
						)
				),
				...shares.map((share) =>
					row(
						share.item,
						name(share.item),
						have(share.item),
						QtyInput(h, {
							label: `${name(share.item)} ${batched ? 'batches' : 'items'} for ${name(group)}`,
							value: share.qty / step,
							onInput: (value) =>
								message(
									NodePanelMessage.ChangedIngredientShare({
										group,
										item: share.item,
										qty: Math.max(0, Math.floor(Number(value) || 0)) * step,
										menu: true,
									})
								),
						}),
						h.button
							.attrs({
								type: 'button',
								'aria-label': `Stop using ${name(share.item)}`,
							})
							.on(
								'click',
								message(
									NodePanelMessage.ChangedIngredientShare({
										group,
										item: share.item,
										qty: null,
										menu: true,
									})
								)
							)
							.class(
								'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
							)
							.children(Icon(X, { className: 'size-3.5' }))
					)
				),
				(chosen || others.length > 0) && heading('Other kinds'),
				chosen &&
					row(
						'any',
						anyLabel,
						craftable.length > 0
							? 'craft the first craftable kind'
							: 'decide in game',
						action(
							'Use',
							anyLabel,
							NodePanelMessage.PickedIngredient({ group, item: '', menu: true })
						)
					),
				search &&
					others.length === 0 &&
					h.p
						.class('px-2 py-2 text-muted-foreground')
						.children(`No kind matches “${query.trim()}”.`),
				...others.map((item) =>
					row(
						item,
						name(item),
						have(item),
						action(
							'Use',
							name(item),
							NodePanelMessage.PickedIngredient({ group, item, menu: true })
						),
						!mainCrafts &&
							!catalog.recipes.has(item) &&
							action(
								'Split',
								name(item),
								NodePanelMessage.ChangedIngredientShare({
									group,
									item,
									qty: Math.max(1, Math.floor(rest / step / 2)) * step,
									menu: true,
								})
							)
					)
				)
			)
		)
}

/**
 * A card's recipes, opened from its chip on the graph: the ones in use, then
 * the rest by station, each to use as the main recipe or to split off.
 */
export function RecipeMenu<M>(
	h: Html.H<M>,
	node: GraphNode,
	catalog: Catalog,
	saved: SavedPlan,
	game: GameData,
	query: string
) {
	const message = (value: NodePanelMessage) => value as M
	const item = keyItem(node.item)
	const name = itemName(game, item)
	const options = catalog.recipes.get(item) ?? []
	const main = node.recipe
	const shares = savedShares(saved, item, options, main)
	const inUse = new Set([main?.id, ...shares.map((share) => share.recipe.id)])
	const search = query.trim().toLowerCase()
	const others = options.filter(
		(recipe) =>
			!inUse.has(recipe.id) &&
			(!search || recipeLabel(recipe, game).toLowerCase().includes(search))
	)
	const stations = [
		...new Set(
			others.map((recipe) => recipe.stations.join(' + ') || 'By hand')
		),
	]
	const heading = (text: string) =>
		h.p
			.class('px-2 pt-2 pb-0.5 text-[11px] text-muted-foreground')
			.children(text)
	const row = (
		recipe: Recipe,
		station: boolean,
		...end: ReadonlyArray<unknown>
	) =>
		h.div
			.key(recipe.id)
			.class('flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-hover')
			.children(
				h.span
					.class('min-w-0 flex-1 text-pretty')
					.children(recipeLabel(recipe, game, station)),
				...(end as ReadonlyArray<never>)
			)
	const action = (label: string, recipe: Recipe, value: NodePanelMessage) =>
		h.button
			.attrs({
				type: 'button',
				'aria-label': `${label} ${recipeLabel(recipe, game)}`,
			})
			.on('click', message(value))
			.class(
				'h-7 shrink-0 cursor-pointer rounded border border-border px-2 text-[11px] hover:border-muted-foreground focus-visible:outline-2 focus-visible:outline-ember'
			)
			.children(label)
	return h.div
		.attrs({ role: 'dialog', 'aria-label': `${name} recipes`, tabindex: '-1' })
		.on('keydown', ({ key }) =>
			key === 'Escape'
				? message(NodePanelMessage.ClosedRecipeMenu())
				: undefined
		)
		.ref(RecipeMenuBox)
		.class(
			'flex max-h-80 min-h-0 w-75 max-w-[calc(100%-1rem)] flex-col rounded-lg border outline-none border-border bg-surface-3 text-xs shadow-xl'
		)
		.children(
			h.div
				.class('flex items-center justify-between gap-2 py-1.5 pr-1.5 pl-3')
				.children(
					h.span
						.class('font-medium')
						.children(
							`${name} recipes `,
							h.span
								.class('font-normal text-muted-foreground')
								.children(String(options.length))
						),
					h.button
						.attrs({ type: 'button', 'aria-label': 'Close' })
						.on('click', message(NodePanelMessage.ClosedRecipeMenu()))
						.class(
							'grid size-7 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
						)
						.children(Icon(X, { className: 'size-4' }))
				),
			options.length > 8 &&
				h.input
					.attrs({
						type: 'search',
						placeholder: `Search ${options.length} recipes…`,
						'aria-label': `Search ${name} recipes`,
						value: query,
					})
					.ref(RecipeSearch)
					.on('input', ({ value }) =>
						message(NodePanelMessage.TypedRecipeQuery({ value }))
					)
					.class(
						'mx-3 mb-1.5 h-8 rounded-md border border-border bg-transparent px-2 text-base outline-none focus-visible:border-ember sm:text-xs'
					),
			h.div.class('min-h-0 overflow-y-auto px-1 pb-1.5').children(
				main && heading('In use'),
				main &&
					row(
						main,
						true,
						h.span.class('shrink-0 text-[10px] text-ember').children('main'),
						h.span
							.class('shrink-0 text-muted-foreground tabular-nums')
							.children(
								`${shares.length ? 'rest · ' : ''}${formatQty(node.crafts)}×`
							)
					),
				...shares.map((share) =>
					row(
						share.recipe,
						true,
						h.span
							.class('shrink-0 text-muted-foreground tabular-nums')
							.children(`${formatQty(share.crafts)}×`),
						h.button
							.attrs({
								type: 'button',
								'aria-label': `Stop using ${recipeLabel(share.recipe, game)}`,
							})
							.on(
								'click',
								message(
									NodePanelMessage.ChangedRecipeShare({
										item,
										recipeId: share.recipe.id,
										crafts: null,
										menu: true,
									})
								)
							)
							.class(
								'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-hover hover:text-foreground'
							)
							.children(Icon(X, { className: 'size-3.5' }))
					)
				),
				search &&
					others.length === 0 &&
					h.p
						.class('px-2 py-2 text-muted-foreground')
						.children(`No recipe matches “${query.trim()}”.`),
				...stations.flatMap((station) => [
					heading(station),
					...others
						.filter(
							(recipe) => (recipe.stations.join(' + ') || 'By hand') === station
						)
						.map((recipe) =>
							row(
								recipe,
								false,
								action(
									'Use',
									recipe,
									NodePanelMessage.PickedRecipe({
										item,
										recipeId: recipe.id,
										menu: true,
									})
								),
								// Splitting needs a main recipe to craft the rest.
								main &&
									canSplit(recipe, catalog) &&
									action(
										'Split',
										recipe,
										NodePanelMessage.ChangedRecipeShare({
											item,
											recipeId: recipe.id,
											crafts: Math.max(1, Math.floor(node.crafts / 2)),
											menu: true,
										})
									)
							)
						),
				])
			)
		)
}

/** One recipe's share of a split item: its crafts, recording, and removal. */
function RecipeNodePanel<M>(
	h: Html.H<M>,
	node: GraphNode,
	item: ItemId,
	plan: GraphPlan,
	game: GameData,
	inventoryReadOnly: boolean
) {
	const message = (value: NodePanelMessage) => value as M
	const recipe = node.recipe!
	const parent = plan.nodes.find((other) => other.item === item)
	const share = parent?.shares?.find((share) => share.recipe.id === recipe.id)
	const name = itemName(game, item)
	return h.div
		.attrs({ role: 'dialog', 'aria-label': `${name} recipe` })
		.on('keydown', ({ key }) =>
			key === 'Escape'
				? message(NodePanelMessage.ClickedClosePanel())
				: undefined
		)
		.class(
			'absolute top-3 right-3 flex max-h-[calc(100%-1.5rem)] w-72 max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-surface-3 p-4 shadow-xl [&>*]:shrink-0'
		)
		.children(
			h.div.class('flex items-start justify-between gap-2').children(
				h.div.children(
					h.h3.class('text-sm font-semibold').children(name),
					h.p
						.class('text-xs text-muted-foreground')
						.children(
							`${formatQty(node.needed)} from ${share ? 'this recipe' : 'the main recipe'} · ${recipeLabel(recipe, game)}`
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
			share
				? h.label
						.class(
							'flex items-center justify-between gap-2 text-xs text-muted-foreground'
						)
						.children(
							recipe.output.qty > 1
								? `Planned crafts · makes ${formatQty(share.crafts * recipe.output.qty)}`
								: 'Planned crafts',
							QtyInput(h, {
								label: `Crafts with ${recipeLabel(recipe, game)}`,
								value: share.crafts,
								onInput: (value) =>
									message(
										NodePanelMessage.ChangedRecipeShare({
											item,
											recipeId: recipe.id,
											crafts: Math.max(0, Math.floor(Number(value) || 0)),
										})
									),
							})
						)
				: h.p
						.class('text-xs text-muted-foreground')
						.children(
							`Crafts what the other recipes leave: ${formatQty(node.crafts)}×.`
						),
			share &&
				Button(
					h,
					'Stop using this recipe',
					message(
						NodePanelMessage.ChangedRecipeShare({
							item,
							recipeId: recipe.id,
							crafts: null,
						})
					)
				),
			h.p
				.class(
					'border-t border-border pt-3 text-xs font-semibold text-muted-foreground'
				)
				.children('Record crafts done in the game'),
			RecordCraft(h, {
				key: `record-${node.item}`,
				props: {
					gameId: game.id,
					item,
					...(share ? { recipe: recipe.id } : {}),
					cancellable: false,
					disabled: inventoryReadOnly,
				},
				onEmit: {
					Recorded: ({ item, qty, change }) =>
						message(NodePanelMessage.RecordedCraft({ item, qty, change })),
					Cancelled: () => undefined,
				},
			})
		)
}

/** Per-level costs stay in the panel, never changing the graph card's size. */
function UpgradeDetails<M>(h: Html.H<M>, chain: UpgradeChain, game: GameData) {
	const steps = chain.steps.filter((step) => step.needed > 0)
	return h.ol
		.attrs({ 'aria-label': 'Upgrade steps' })
		.class('flex flex-col gap-2')
		.children(
			steps.map((step, index) => {
				const upgrade = step.recipe.upgrade!
				const station = step.recipe.stations.join(' + ')
				return h.li.class('flex flex-col gap-1').children(
					(index === 0 ||
						station !== steps[index - 1]!.recipe.stations.join(' + ')) &&
						h.p
							.class('pt-1 text-xs font-semibold text-muted-foreground')
							.children(station),
					h.div
						.class('flex items-start gap-3 border-b border-border py-2 text-xs')
						.children(
							h.span
								.class('shrink-0 font-semibold tabular-nums')
								.children(`+${upgrade.level}`),
							h.span.class('text-muted-foreground').children(
								step.crafts > 0
									? step.recipe.inputs
											.filter((input) => input.item !== upgrade.previous)
											.map(
												(input) =>
													`${formatQty(input.qty * step.crafts)} ${itemName(game, input.item)}`
											)
											.join(' + ')
									: step.fromInventory >= step.needed
										? 'Covered by inventory'
										: 'In progress'
							)
						)
				)
			})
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
