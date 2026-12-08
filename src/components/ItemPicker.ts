import { groupMembers } from '#domain/ingredients'
import { type GameData, itemName } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import Fuse from 'fuse.js'
import { Search } from 'lucide'

import { Button } from '../fluid/components/button'
import { Combobox } from '../fluid/components/combobox'
import { Icon } from '../fluid/components/icons'
import { Input } from '../fluid/components/input'

const MAX_MATCHES = 30

const Scope = Schema.Literals(['craftable', 'all'])
type Scope = typeof Scope.Type

const itemMatchers = new WeakMap<
	GameData,
	Record<Scope, Fuse<{ id: string; name: string }>>
>()

/** Items with a recipe, or every item any recipe makes or takes, by name. */
function matcherFor(game: GameData, scope: Scope) {
	let matchers = itemMatchers.get(game)
	if (!matchers) {
		const craftable = new Set(game.recipes.map((recipe) => recipe.output.item))
		const all = new Set(craftable)
		for (const recipe of game.recipes)
			for (const input of recipe.inputs) all.add(input.item)
		for (const item of all)
			for (const member of groupMembers(game.ingredientGroups?.[item]))
				all.add(member)
		const options = {
			keys: ['name'],
			threshold: 0.4,
			useTokenSearch: true,
			tokenMatch: 'all' as const,
		}
		const entries = (items: Set<string>) =>
			[...items]
				.map((id) => ({ id, name: itemName(game, id) }))
				.sort((a, b) => a.name.localeCompare(b.name))
		matchers = {
			craftable: new Fuse(entries(craftable), options),
			all: new Fuse(entries(all), options),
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
		.map(({ item }) => item.id)
}

const ItemPickerMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Opened: {},
	Closed: {},
	Cancelled: {},
	UpdatedQty: { value: Schema.String },
	Picked: { item: Schema.String },
	Selected: { items: Schema.Array(Schema.String) },
	Added: {},
})

export const ItemPickerEvents = UiSchema.TaggedEnum({
	Picked: { item: Schema.String, qty: Schema.Number },
	Added: { items: Schema.Array(Schema.String), qty: Schema.Number },
})

const empty = { query: '', qty: 1, selected: [], open: false }

/**
 * Stages craftable items for adding together at one quantity. `all` also
 * lists base resources and reports a single item for browsing its uses.
 */
export const ItemPicker = Html.component({
	name: 'ItemPicker',
	props: Schema.Struct({
		gameId: Schema.String,
		scope: Scope,
		label: Schema.String,
		/** Shorter text for the empty field; defaults to the label. */
		placeholder: Schema.optional(Schema.String),
	}),
	model: Schema.Struct({
		query: Schema.String,
		qty: Schema.Number,
		selected: Schema.Array(Schema.String),
		open: Schema.Boolean,
	}),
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
			Opened: () => $.evolve({ open: true }),
			Closed: () =>
				$.props.scope === 'craftable'
					? $.evolve({ open: false })
					: $.set({ ...empty, qty: $.model.qty }),
			Cancelled: () => $.set({ ...empty, qty: $.model.qty }),
			UpdatedQty: ({ value }) => $.evolve({ qty: Number(value) || 1 }),
			Selected: ({ items }) => $.evolve({ selected: items }),
			Added: () =>
				$.model.selected.length === 0
					? $.model
					: $.set({ ...empty, qty: $.model.qty }).emit(
							ItemPickerEvents.Added({
								items: $.model.selected,
								qty: Math.max(1, $.model.qty),
							})
						),
			Picked: ({ item }) =>
				$.set({ ...empty, qty: $.model.qty }).emit(
					ItemPickerEvents.Picked({ item, qty: Math.max(1, $.model.qty) })
				),
		}),
	view: (h, model) => {
		const matches = matchesFor(h.queries.game, h.props.scope, model.query)
		const game = AsyncResult.isSuccess(h.queries.game)
			? h.queries.game.value
			: undefined
		const multiple = h.props.scope === 'craftable'
		const entry = (item: string) => ({
			value: item,
			label: itemName(game, item),
		})
		return h.div.class('flex gap-2').children(
			h.div.class('min-w-0 flex-1').children(
				Combobox(h, {
					key: `item-picker-${h.props.scope}`,
					props: {
						open: model.open,
						inputValue: model.query,
						label: h.props.label,
						placeholder: h.props.placeholder ?? `${h.props.label}…`,
						emptyLabel: model.query.trim()
							? 'No matching items'
							: 'Type to search',
						value: '',
						values: multiple ? model.selected : undefined,
						items: [...new Set([...matches, ...model.selected])].map(entry),
						filteredItems: matches.map(entry),
					},
					icon: Icon(Search),
					onType: (text, reason) =>
						multiple && reason === 'input-clear'
							? undefined
							: ItemPickerMessage.Typed({ text }),
					onOpenChange: (open, reason) =>
						open
							? ItemPickerMessage.Opened()
							: reason === 'escape-key'
								? ItemPickerMessage.Cancelled()
								: ItemPickerMessage.Closed(),
					onChange: (items) => ItemPickerMessage.Selected({ items }),
					onPick: (item) =>
						item ? ItemPickerMessage.Picked({ item }) : undefined,
					footer: multiple
						? h.div
								.class(
									'flex shrink-0 items-center justify-between gap-2 border-t border-border p-2'
								)
								.children(
									h.span
										.class('text-xs text-muted-foreground')
										.children(`${model.selected.length} selected`),
									h.div.class('flex gap-2').children(
										Button(h, {
											children: 'Cancel',
											variant: 'tertiary',
											onPress: ItemPickerMessage.Cancelled(),
										}),
										Button(h, {
											children: 'Add',
											disabled: model.selected.length === 0,
											onPress: ItemPickerMessage.Added(),
										})
									)
								)
						: undefined,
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
