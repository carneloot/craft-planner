import {
	indexRecipes,
	planCrafting,
	type Plan,
	type PlanNode,
	type RecipeIndex,
} from '#domain/plan'
import type { GameData, Recipe } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { ItemPicker } from './ItemPicker.ts'
import { PlanGraph } from './PlanGraph.ts'
import { Button, formatQty, parseQty, QtyInput, SectionTitle } from './ui.ts'

const PlannerMessage = UiSchema.TaggedEnum({
	PickedCraftItem: { item: Schema.String, qty: Schema.Number },
	UpdatedTargetQty: { item: Schema.String, value: Schema.String },
	ClickedRemoveTarget: { item: Schema.String },
	UpdatedOwned: { item: Schema.String, value: Schema.String },
	ClickedGatherInstead: { item: Schema.String },
	ClickedCraft: { item: Schema.String },
	PickedRecipe: { item: Schema.String, recipeId: Schema.String },
	ClickedTab: { tab: Schema.Literals(['graph', 'steps']) },
})

const indexes = new WeakMap<GameData, RecipeIndex>()
function indexFor(game: GameData) {
	let index = indexes.get(game)
	if (!index) {
		index = indexRecipes(game.recipes)
		indexes.set(game, index)
	}
	return index
}

const plans = new WeakMap<RecipeIndex, WeakMap<SavedPlan, Plan>>()
/** The plan for a saved plan, computed once per saved value. */
function planFor(index: RecipeIndex, saved: SavedPlan) {
	let byPlan = plans.get(index)
	if (!byPlan) {
		byPlan = new WeakMap()
		plans.set(index, byPlan)
	}
	let plan = byPlan.get(saved)
	if (!plan) {
		plan = planCrafting(index, saved.targets, saved)
		byPlan.set(saved, plan)
	}
	return plan
}

/** Applies a change to the saved plan and returns the new value. */
function change(saved: SavedPlan, message: PlannerMessage): SavedPlan {
	return PlannerMessage.match(message, {
		ClickedTab: () => saved,
		PickedCraftItem: ({ item, qty }) => ({
			...saved,
			targets: saved.targets.some((target) => target.item === item)
				? saved.targets.map((target) =>
						target.item === item ? { item, qty: target.qty + qty } : target
					)
				: [...saved.targets, { item, qty }],
		}),
		UpdatedTargetQty: ({ item, value }) => ({
			...saved,
			targets: saved.targets.map((target) =>
				target.item === item ? { item, qty: parseQty(value) } : target
			),
		}),
		ClickedRemoveTarget: ({ item }) => ({
			...saved,
			targets: saved.targets.filter((target) => target.item !== item),
		}),
		UpdatedOwned: ({ item, value }) => ({
			...saved,
			inventory: { ...saved.inventory, [item]: parseQty(value) },
		}),
		ClickedGatherInstead: ({ item }) => ({
			...saved,
			gather: [...saved.gather, item],
		}),
		ClickedCraft: ({ item }) => ({
			...saved,
			gather: saved.gather.filter((entry) => entry !== item),
		}),
		PickedRecipe: ({ item, recipeId }) => ({
			...saved,
			recipeChoice: { ...saved.recipeChoice, [item]: recipeId },
		}),
	})
}
type PlannerMessage = typeof PlannerMessage.Type

const recipeLabel = (recipe: Recipe) =>
	`${recipe.stations.join(' + ') || 'By hand'} (makes ${formatQty(recipe.output.qty)})`

/** Targets, the gather list and the plan, for one game. */
export const Planner = Html.component({
	name: 'Planner',
	props: Schema.Struct({ gameId: Schema.String }),
	model: Schema.Struct({ tab: Schema.Literals(['graph', 'steps']) }),
	message: PlannerMessage,
	reads: {
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
	},
}).make({
	init: () => ({ tab: 'graph' as const }),
	update: ($, message) =>
		message._tag === 'ClickedTab'
			? $.evolve({ tab: message.tab })
			: $.run(SavedPlans.set($.props.gameId, change($.reads.saved, message))),
	view: (h, model) =>
		AsyncResult.match(h.queries.game, {
			onInitial: () =>
				h.p.class('p-6 text-sm text-muted').children('Loading recipes…'),
			onFailure: () =>
				h.p
					.attr('role', 'alert')
					.class('p-6 text-sm text-red-300')
					.children(`Could not load the ${h.props.gameId} recipes.`),
			onSuccess: ({ value: game }) => {
				const saved = h.reads.saved
				const index = indexFor(game)
				const plan = planFor(index, saved)
				const targets = new Set(saved.targets.map((target) => target.item))
				const steps = plan.nodes.filter(
					(node) => node.recipe && node.needed > 0
				)
				return h.div.class('flex min-h-0 flex-1 flex-col lg:flex-row').children(
					h.aside
						.class(
							'flex shrink-0 flex-col gap-6 overflow-y-auto border-line p-4 lg:w-[360px] lg:border-r'
						)
						.children(
							h.section.class('flex flex-col gap-3').children(
								SectionTitle(h).children('Craft'),
								ItemPicker(h, {
									props: { gameId: h.props.gameId },
									onEmit: {
										Picked: ({ item, qty }) =>
											PlannerMessage.PickedCraftItem({ item, qty }),
									},
								}),
								saved.targets.length === 0
									? h.p
											.class('text-sm text-muted')
											.children(
												'Add what you want to make. The plan shows every intermediate craft and the base resources to gather.'
											)
									: h.ul.class('flex flex-col gap-1').children(
											saved.targets.map((target) =>
												h.li
													.class(
														'flex items-center gap-2 rounded-md bg-panel py-1 pr-1 pl-3'
													)
													.children(
														h.span
															.class('min-w-0 flex-1 truncate text-sm')
															.children(target.item),
														QtyInput(h, {
															label: `${target.item} quantity`,
															value: target.qty,
															onInput: (value) =>
																PlannerMessage.UpdatedTargetQty({
																	item: target.item,
																	value,
																}),
														}),
														h.button
															.attrs({
																type: 'button',
																'aria-label': `Remove ${target.item}`,
															})
															.on(
																'click',
																PlannerMessage.ClickedRemoveTarget({
																	item: target.item,
																})
															)
															.class(
																'grid size-8 cursor-pointer place-items-center rounded text-muted hover:bg-raised hover:text-text'
															)
															.children('✕')
													)
											)
										)
							),
							plan.raw.length > 0 &&
								h.section.class('flex flex-col gap-2').children(
									h.div
										.class('flex items-baseline justify-between')
										.children(
											SectionTitle(h).children('Gather'),
											h.span.class('text-xs text-muted').children('Have')
										),
									h.ul.class('flex flex-col').children(
										plan.raw.map((stack) =>
											h.li
												.class(
													'flex items-center gap-2 border-b border-line/60 py-1.5 last:border-0'
												)
												.children(
													h.span
														.class(
															'w-14 shrink-0 text-right text-sm font-semibold text-moss'
														)
														.children(formatQty(stack.qty)),
													h.span
														.class('min-w-0 flex-1 truncate text-sm')
														.children(stack.item),
													index.has(stack.item) &&
														Button(h)
															.class('border-transparent')
															.on(
																'click',
																PlannerMessage.ClickedCraft({
																	item: stack.item,
																})
															)
															.children('Craft'),
													QtyInput(h, {
														label: `${stack.item} owned`,
														value: saved.inventory[stack.item] ?? 0,
														onInput: (value) =>
															PlannerMessage.UpdatedOwned({
																item: stack.item,
																value,
															}),
													})
												)
										)
									)
								)
						),
					h.main.class('flex min-h-[70vh] flex-1 flex-col lg:min-h-0').children(
						h.div
							.attr('role', 'tablist')
							.class('flex gap-1 border-b border-line px-4 pt-2')
							.children(
								(['graph', 'steps'] as const).map((tab) =>
									h.button
										.attrs({
											type: 'button',
											role: 'tab',
											'aria-selected': model.tab === tab ? 'true' : 'false',
										})
										.on('click', PlannerMessage.ClickedTab({ tab }))
										.class(
											'-mb-px cursor-pointer border-b-2 px-3 py-2 text-sm',
											model.tab === tab
												? 'border-ember text-text'
												: 'border-transparent text-muted hover:text-text'
										)
										.children(
											tab === 'graph' ? 'Graph' : `Steps (${steps.length})`
										)
								)
							),
						saved.targets.length === 0
							? h.p
									.class('m-auto p-6 text-sm text-muted')
									.children('Nothing planned yet.')
							: model.tab === 'graph'
								? PlanGraph(h, plan, targets)
								: StepList(h, steps.toReversed(), index, saved)
					)
				)
			},
		}),
})

/** Crafts in an order where every ingredient is made before it is used. */
function StepList<M extends PlannerMessage>(
	h: Html.H<M>,
	steps: ReadonlyArray<PlanNode>,
	index: RecipeIndex,
	saved: SavedPlan
) {
	return h.ol.class('flex flex-col gap-2 overflow-y-auto p-4').children(
		steps.map((step, position) => {
			const recipe = step.recipe
			if (!recipe) return null
			const options = index.get(step.item) ?? []
			return h.li
				.class(
					'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-panel px-4 py-3'
				)
				.children(
					h.span.class('w-6 text-sm text-muted').children(`${position + 1}.`),
					h.div
						.class('min-w-48 flex-1')
						.children(
							h.p
								.class('text-sm')
								.children(
									'Craft ',
									h.b(`${formatQty(step.crafts)}×`),
									` ${step.item}`,
									h.span
										.class('text-muted')
										.children(
											` → ${formatQty(step.crafts * recipe.output.qty)}`,
											step.surplus > 0
												? `, ${formatQty(step.surplus)} spare`
												: ''
										)
								),
							h.p
								.class('text-xs text-muted')
								.children(
									recipe.inputs
										.map(
											(input) =>
												`${formatQty(input.qty * step.crafts)} ${input.item}`
										)
										.join(' · ')
								)
						),
					options.length > 1
						? h.select
								.attr('aria-label', `Recipe for ${step.item}`)
								.value(recipe.id)
								.on(
									'change',
									({ value }) =>
										PlannerMessage.PickedRecipe({
											item: step.item,
											recipeId: value,
										}) as M
								)
								.class(
									'rounded-md border border-line bg-bg px-2 py-1.5 text-sm'
								)
								.children(
									options.map((option) =>
										h.option
											.attr('value', option.id)
											.children(recipeLabel(option))
									)
								)
						: h.span.class('text-sm text-muted').children(recipeLabel(recipe)),
					h.label.class('flex items-center gap-2 text-xs text-muted').children(
						'Have',
						QtyInput(h, {
							label: `${step.item} owned`,
							value: saved.inventory[step.item] ?? 0,
							onInput: (value) =>
								PlannerMessage.UpdatedOwned({ item: step.item, value }) as M,
						})
					),
					Button(h)
						.on(
							'click',
							PlannerMessage.ClickedGatherInstead({ item: step.item }) as M
						)
						.children('Gather instead')
				)
		})
	)
}
