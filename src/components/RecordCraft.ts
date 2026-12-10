import { craftChange } from '#domain/craft'
import {
	allocateIngredients,
	ingredientOptions,
	recipeIngredients,
} from '#domain/ingredients'
import type { Plan } from '#domain/plan'
import { recipeShares, stockForCraft } from '#domain/planning/views'
import {
	type GameData,
	GameId,
	ItemId,
	itemName,
	RecipeId,
} from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { GetPlan } from '#queries/GetPlan'
import { Rooms } from '#state/Rooms'
import { type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Record as Rec, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Button as FluidButton } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { catalogFor, kindsFor, planArgs } from './plans.ts'
import { formatQty, ItemName } from './ui.ts'

const Unit = Schema.Literals(['crafts', 'items'])

const RecordCraftMessage = UiSchema.TaggedEnum({
	UpdatedAmount: { value: Schema.String },
	PickedUnit: { unit: Unit },
	ClickedRecord: {},
	ClickedCancel: {},
})

export const RecordCraftEvents = UiSchema.TaggedEnum({
	/** `change` is what the craft adds and uses, for the planner to save and undo. */
	Recorded: {
		item: ItemId,
		qty: Schema.Number,
		change: Schema.Record(ItemId, Schema.Number),
	},
	Cancelled: {},
})

/**
 * Records a craft done in the game: adds what it made and takes away its
 * ingredients. Opens on the crafts still to do, so recording the rest of a
 * step is one press.
 */
export const RecordCraft = Html.component({
	name: 'RecordCraft',
	props: Schema.Struct({
		gameId: GameId,
		item: ItemId,
		/** One recipe of a split item; the item's main recipe otherwise. */
		recipe: Schema.optionalKey(RecipeId),
		cancellable: Schema.Boolean,
		disabled: Schema.optionalKey(Schema.Boolean),
	}),
	model: Schema.Struct({
		/** What the user typed; null shows the crafts still to do. */
		amount: Schema.NullOr(Schema.String),
		unit: Unit,
	}),
	message: RecordCraftMessage,
	events: RecordCraftEvents,
	reads: {
		saved: { provider: SavedPlans, select: (_model, props) => props.gameId },
		room: { provider: Rooms, select: (_model, props) => props.gameId },
	},
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
		plan: {
			query: GetPlan,
			args: ({ props, reads }) => planArgs(props.gameId, reads.saved),
		},
	},
}).make({
	init: () => ({ amount: null, unit: 'crafts' as const }),
	update: ($, message) =>
		RecordCraftMessage.match(message, {
			UpdatedAmount: ({ value }) => $.evolve({ amount: value }),
			PickedUnit: ({ unit }) => $.evolve({ unit, amount: null }),
			ClickedCancel: () =>
				$.evolve({ amount: null }).emit(RecordCraftEvents.Cancelled()),
			ClickedRecord: () => {
				if (
					$.props.disabled ||
					$.reads.room.liveSync ||
					($.reads.room.id !== null &&
						($.reads.room.status !== 'connected' || $.reads.room.pending))
				)
					return $.model
				const form = formFor(
					$.queries.game,
					$.queries.plan,
					$.reads.saved,
					$.props,
					$.model
				)
				return form && form.qty > 0
					? $.evolve({ amount: null }).emit(
							RecordCraftEvents.Recorded({
								item: $.props.item,
								qty: form.qty,
								change: form.change,
							})
						)
					: $.model
			},
		}),
	view: (h, model) => {
		if (h.props.disabled || h.reads.room.liveSync)
			return h.p
				.class('text-xs text-muted-foreground')
				.children(
					'Live inventory controls these counts. Disconnect it in Inventory to record crafts manually.'
				)
		const form = formFor(
			h.queries.game,
			h.queries.plan,
			h.reads.saved,
			h.props,
			model
		)
		if (!form) return h.div
		const game = AsyncResult.isSuccess(h.queries.game)
			? h.queries.game.value
			: undefined
		const { recipe, qty } = form
		const batched = recipe.output.qty > 1
		const kindOf =
			AsyncResult.isSuccess(h.queries.game) &&
			AsyncResult.isSuccess(h.queries.plan)
				? kindsFor(
						catalogFor(h.queries.game.value),
						h.queries.plan.value,
						h.reads.saved.targets
					)
				: () => 'intermediate' as const
		return h.div.class('flex flex-col gap-2').children(
			h.div.class('flex flex-wrap items-center gap-2').children(
				h.span.class('w-24 shrink-0').children(
					Input(h, {
						id: `record-${h.props.item.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
						type: 'number',
						size: 'compact',
						min: 1,
						ariaLabel: `${itemName(game, h.props.item)} ${model.unit === 'crafts' && batched ? 'crafts' : 'items'} to record`,
						value: model.amount ?? String(form.amount),
						onInput: (value) => RecordCraftMessage.UpdatedAmount({ value }),
					})
				),
				batched &&
					(['crafts', 'items'] as const).map((unit) =>
						FluidButton(h, {
							children: unit === 'crafts' ? 'Crafts' : 'Items',
							variant: model.unit === unit ? 'secondary' : 'ghost',
							size: 'compact',
							active: model.unit === unit,
							onPress: RecordCraftMessage.PickedUnit({ unit }),
						})
					),
				batched &&
					h.span
						.class('text-xs text-muted-foreground')
						.children(`${formatQty(recipe.output.qty)} per craft`)
			),
			h.p.class('text-xs text-muted-foreground').children(
				'Adds ',
				h.span
					.class('text-foreground')
					.children(
						`${formatQty(qty)} `,
						ItemName(h, itemName(game, h.props.item), kindOf(h.props.item))
					),
				' · Uses ',
				recipe.inputs.flatMap((input, i) => {
					const used = Math.ceil(qty / recipe.output.qty) * input.qty
					const owned = form.allocated.get(input.item)?.qty ?? 0
					return [
						i > 0 ? ', ' : '',
						`${formatQty(used)} `,
						ItemName(h, itemName(game, input.item), kindOf(input.item)),
						game?.ingredientGroups?.[input.item]
							? ` (${ingredientOptions(input, game.ingredientGroups)
									.map(
										(alternative) =>
											`${formatQty(alternative.qty)} ${itemName(game, alternative.item)}`
									)
									.join(' or ')} per craft)`
							: '',
						used > owned ? ` (you have ${formatQty(owned)})` : '',
					]
				})
			),
			recipe.inputs.some((input) => game?.ingredientGroups?.[input.item]) &&
				h.p.class('text-xs text-muted-foreground').children(
					'Takes from inventory: ',
					Rec.toEntries(form.change)
						.filter(([, amount]) => amount < 0)
						.map(
							([item, amount]) =>
								`${formatQty(-amount)} ${itemName(game, item)}`
						)
						.join(', ') || 'none'
				),
			h.div.class('flex gap-2').children(
				FluidButton(h, {
					children: 'Record',
					variant: 'primary',
					size: 'compact',
					disabled:
						qty <= 0 ||
						(h.reads.room.id !== null &&
							(h.reads.room.status !== 'connected' || h.reads.room.pending)),
					onPress: RecordCraftMessage.ClickedRecord(),
				}),
				h.props.cancellable &&
					FluidButton(h, {
						children: 'Cancel',
						variant: 'tertiary',
						size: 'compact',
						onPress: RecordCraftMessage.ClickedCancel(),
					})
			)
		)
	},
})

/** The recipe, the amount shown, and what recording it would change. */
function formFor(
	game: AsyncResult.AsyncResult<GameData, unknown>,
	planned: AsyncResult.AsyncResult<Plan, unknown>,
	saved: SavedPlan,
	{
		item,
		recipe: recipeId,
	}: { readonly item: ItemId; readonly recipe?: RecipeId },
	model: { readonly amount: string | null; readonly unit: 'crafts' | 'items' }
) {
	if (!AsyncResult.isSuccess(game) || !AsyncResult.isSuccess(planned))
		return undefined
	const plan = planned.value
	const node = plan.nodes.find((node) => node.item === item)
	if (node?.kind !== 'craft') return undefined
	const share = recipeShares(node).find(
		(share) => share.recipe.id === (recipeId ?? node.recipe.id)
	)
	if (!share) return undefined
	const recipe = share.recipe
	const perCraft = recipe.output.qty
	const inCrafts = model.unit === 'crafts' || perCraft === 1
	const crafts = Math.max(1, share.crafts)
	const amount = inCrafts ? crafts : crafts * perCraft
	const typed =
		model.amount === null ? amount : Math.floor(Number(model.amount) || 0)
	const qty = Math.max(0, inCrafts ? typed * perCraft : typed)
	const inputs = recipeIngredients(recipe, Math.ceil(qty / perCraft))
	const available = stockForCraft(plan, node, inputs, saved.inventory)
	return {
		recipe,
		amount,
		qty,
		allocated: allocateIngredients(
			inputs,
			available,
			game.value.ingredientGroups
		),
		change: craftChange(recipe, qty, available, game.value.ingredientGroups),
	}
}
