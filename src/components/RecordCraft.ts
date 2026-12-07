import { craftChange } from '#domain/craft'
import {
	allocateIngredients,
	ingredientOptions,
	recipeIngredients,
} from '#domain/ingredients'
import { type GameData, itemName } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { Rooms } from '#state/Rooms'
import { type SavedPlan, SavedPlans } from '#state/SavedPlans'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Button as FluidButton } from '../fluid/components/button'
import { Input } from '../fluid/components/input'
import { indexFor, kindsFor, planFor } from './plans.ts'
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
		item: Schema.String,
		qty: Schema.Number,
		change: Schema.Record(Schema.String, Schema.Number),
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
		gameId: Schema.String,
		item: Schema.String,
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
					$.reads.saved,
					$.props.item,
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
		const form = formFor(h.queries.game, h.reads.saved, h.props.item, model)
		if (!form) return h.div
		const game = AsyncResult.isSuccess(h.queries.game)
			? h.queries.game.value
			: undefined
		const { recipe, qty } = form
		const batched = recipe.output.qty > 1
		const kindOf = AsyncResult.isSuccess(h.queries.game)
			? kindsFor(
					indexFor(h.queries.game.value),
					planFor(indexFor(h.queries.game.value), h.reads.saved),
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
						game?.ingredientGroups?.[input.item]?.mode === 'batches'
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
					Object.entries(form.change)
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
	saved: SavedPlan,
	item: string,
	model: { readonly amount: string | null; readonly unit: 'crafts' | 'items' }
) {
	if (!AsyncResult.isSuccess(game)) return undefined
	const plan = planFor(indexFor(game.value), saved)
	const node = plan.nodes.find((node) => node.item === item)
	const recipe = node?.recipe
	if (!node || !recipe) return undefined
	const perCraft = recipe.output.qty
	const inCrafts = model.unit === 'crafts' || perCraft === 1
	const crafts = Math.max(1, node.crafts)
	const amount = inCrafts ? crafts : crafts * perCraft
	const typed =
		model.amount === null ? amount : Math.floor(Number(model.amount) || 0)
	const qty = Math.max(0, inCrafts ? typed * perCraft : typed)
	const inputs = recipeIngredients(recipe, Math.ceil(qty / perCraft))
	const available = { ...saved.inventory }
	// Reserve the plan's exact demand first, then other recipes' group needs.
	// A shared group can have different costs in each consuming recipe.
	for (const other of plan.nodes) {
		if (!other.inventoryUsed) {
			const ownDemand = inputs
				.filter((input) => input.item === other.item)
				.reduce((sum, input) => sum + input.qty, 0)
			available[other.item] = Math.max(
				0,
				(available[other.item] ?? 0) -
					Math.max(0, other.fromInventory - ownDemand)
			)
		}
		if (other.item !== node.item)
			for (const stock of other.groupInventory ?? [])
				available[stock.item] = Math.max(
					0,
					(available[stock.item] ?? 0) - stock.qty
				)
	}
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
