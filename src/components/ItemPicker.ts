import type { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import Fuse from 'fuse.js'

import { Combobox } from '../fluid/components/combobox'
import { Input } from '../fluid/components/input'

const MAX_MATCHES = 30

const Scope = Schema.Literals(['craftable', 'all'])
type Scope = typeof Scope.Type

const itemMatchers = new WeakMap<GameData, Record<Scope, Fuse<string>>>()

/** Items with a recipe, or every item any recipe makes or takes, by name. */
function matcherFor(game: GameData, scope: Scope) {
	let matchers = itemMatchers.get(game)
	if (!matchers) {
		const craftable = new Set(game.recipes.map((recipe) => recipe.output.item))
		const all = new Set(craftable)
		for (const recipe of game.recipes)
			for (const input of recipe.inputs) all.add(input.item)
		const options = {
			threshold: 0.4,
			useTokenSearch: true,
			tokenMatch: 'all',
		} as const
		matchers = {
			craftable: new Fuse([...craftable].sort(), options),
			all: new Fuse([...all].sort(), options),
		}
		itemMatchers.set(game, matchers)
	}
	return matchers[scope]
}

/** Rank fuzzy matches by relevance, requiring every query word in any order. */
function matchesFor(
	game: AsyncResult.AsyncResult<GameData, unknown>,
	scope: Scope,
	query: string
): ReadonlyArray<string> {
	const needle = query.trim()
	if (!needle || !AsyncResult.isSuccess(game)) return []
	return matcherFor(game.value, scope)
		.search(needle, { limit: MAX_MATCHES })
		.map(({ item }) => item)
}

const ItemPickerMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Closed: {},
	UpdatedQty: { value: Schema.String },
	Picked: { item: Schema.String },
})

export const ItemPickerEvents = UiSchema.TaggedEnum({
	Picked: { item: Schema.String, qty: Schema.Number },
})

const empty = { query: '', qty: 1 }

/** Our ranking already filtered the rows, so the combobox shows them all. */
const keepAll = () => true

/**
 * Searches a game's items and reports the one picked. `craftable` lists
 * items with a recipe and asks how many; `all` also lists base resources.
 */
export const ItemPicker = Html.component({
	name: 'ItemPicker',
	props: Schema.Struct({
		gameId: Schema.String,
		scope: Scope,
		label: Schema.String,
	}),
	model: Schema.Struct({ query: Schema.String, qty: Schema.Number }),
	message: ItemPickerMessage,
	events: ItemPickerEvents,
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
	},
}).make({
	init: () => empty,
	update: ($, message) =>
		ItemPickerMessage.match(message, {
			Typed: ({ text }) => $.evolve({ query: text }),
			Closed: () => $.evolve({ query: '' }),
			UpdatedQty: ({ value }) => $.evolve({ qty: Number(value) || 1 }),
			Picked: ({ item }) =>
				$.set({ ...empty, qty: $.model.qty }).emit(
					ItemPickerEvents.Picked({ item, qty: Math.max(1, $.model.qty) })
				),
		}),
	view: (h, model) => {
		const matches = matchesFor(h.queries.game, h.props.scope, model.query)
		return h.div.class('flex gap-2').children(
			h.div.class('min-w-0 flex-1').children(
				Combobox(h, {
					key: `item-picker-${h.props.scope}`,
					props: {
						label: h.props.label,
						placeholder: `${h.props.label}…`,
						emptyLabel: model.query.trim()
							? 'No matching items'
							: 'Type to search',
						// Always empty, so the field clears after each pick.
						value: '',
						items: matches.map((item) => ({ value: item, label: item })),
						filter: keepAll,
					},
					onType: (text) => ItemPickerMessage.Typed({ text }),
					onOpenChange: (open) =>
						open ? undefined : ItemPickerMessage.Closed(),
					onPick: (item) =>
						item ? ItemPickerMessage.Picked({ item }) : undefined,
				})
			),
			h.props.scope === 'craftable' &&
				h.span.class('w-24 shrink-0').children(
					Input(h, {
						id: 'item-picker-qty',
						type: 'number',
						min: 1,
						ariaLabel: 'Quantity',
						value: String(model.qty),
						onInput: (value) => ItemPickerMessage.UpdatedQty({ value }),
					})
				)
		)
	},
})
