import type { GameData } from '#domain/Recipe'
import { GetGame } from '#queries/GetGame'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

const MAX_MATCHES = 8

const craftableItems = new WeakMap<GameData, ReadonlyArray<string>>()

/** Items with a recipe, sorted by name. */
function craftable(game: GameData) {
	let items = craftableItems.get(game)
	if (!items) {
		items = [
			...new Set(game.recipes.map((recipe) => recipe.output.item)),
		].sort()
		craftableItems.set(game, items)
	}
	return items
}

/** Prefix matches first, then shorter names. */
function matchesFor(
	game: AsyncResult.AsyncResult<GameData, unknown>,
	query: string
): ReadonlyArray<string> {
	const needle = query.trim().toLowerCase()
	if (!needle || !AsyncResult.isSuccess(game)) return []
	return craftable(game.value)
		.filter((item) => item.toLowerCase().includes(needle))
		.sort(
			(a, b) =>
				Number(!a.toLowerCase().startsWith(needle)) -
					Number(!b.toLowerCase().startsWith(needle)) || a.length - b.length
		)
		.slice(0, MAX_MATCHES)
}

const ItemPickerMessage = UiSchema.TaggedEnum({
	UpdatedQuery: { query: Schema.String },
	UpdatedQty: { value: Schema.String },
	PressedKey: { key: Schema.String },
	HoveredMatch: { index: Schema.Number },
	ClickedMatch: { item: Schema.String },
})

export const ItemPickerEvents = UiSchema.TaggedEnum({
	Picked: { item: Schema.String, qty: Schema.Number },
})

const empty = { query: '', qty: 1, active: 0 }

/** Searches a game's craftable items and reports the one picked. */
export const ItemPicker = Html.component({
	name: 'ItemPicker',
	props: Schema.Struct({ gameId: Schema.String }),
	model: Schema.Struct({
		query: Schema.String,
		qty: Schema.Number,
		active: Schema.Number,
	}),
	message: ItemPickerMessage,
	events: ItemPickerEvents,
	queries: {
		game: { query: GetGame, args: ({ props }) => ({ id: props.gameId }) },
	},
}).make({
	init: () => empty,
	update: ($, message) => {
		const pick = (item: string | undefined) =>
			item === undefined
				? $.model
				: $.set(empty).emit(
						ItemPickerEvents.Picked({ item, qty: Math.max(1, $.model.qty) })
					)
		return ItemPickerMessage.match(message, {
			UpdatedQuery: ({ query }) => $.evolve({ query, active: 0 }),
			UpdatedQty: ({ value }) => $.evolve({ qty: Number(value) || 1 }),
			HoveredMatch: ({ index }) => $.evolve({ active: index }),
			ClickedMatch: ({ item }) => pick(item),
			PressedKey: ({ key }) => {
				const matches = matchesFor($.queries.game, $.model.query)
				if (key === 'Enter') return pick(matches[$.model.active])
				if (key === 'Escape') return $.evolve({ query: '', active: 0 })
				const step = key === 'ArrowDown' ? 1 : -1
				return $.evolve({
					active: (active) =>
						Math.min(Math.max(active + step, 0), matches.length - 1),
				})
			},
		})
	},
	view: (h, model) => {
		const matches = matchesFor(h.queries.game, model.query)
		return h.div.class('relative').children(
			h.div.class('flex gap-2').children(
				h.input
					.attrs({
						type: 'search',
						role: 'combobox',
						'aria-label': 'Item to craft',
						'aria-expanded': matches.length > 0 ? 'true' : 'false',
						'aria-controls': 'item-picker-matches',
						'aria-autocomplete': 'list',
						placeholder: 'Search an item to craft…',
					})
					.value(model.query)
					.on('input', ({ value }) =>
						ItemPickerMessage.UpdatedQuery({ query: value })
					)
					.on(
						'keydown',
						({ key }) =>
							['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(key)
								? ItemPickerMessage.PressedKey({ key })
								: undefined,
						{ preventDefault: true }
					)
					.class(
						'min-w-0 flex-1 rounded-md border border-line bg-bg px-3 py-2 text-base outline-none placeholder:text-muted focus:border-ember sm:text-sm'
					),
				h.input
					.attrs({
						type: 'number',
						min: '1',
						inputmode: 'numeric',
						'aria-label': 'Quantity',
					})
					.value(String(model.qty))
					.on('input', ({ value }) => ItemPickerMessage.UpdatedQty({ value }))
					.class(
						'w-16 rounded-md border border-line bg-bg px-2 py-2 text-right text-base outline-none focus:border-ember sm:text-sm'
					)
			),
			matches.length > 0 &&
				h.ul
					.attrs({ id: 'item-picker-matches', role: 'listbox' })
					.class(
						'absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-md border border-line bg-raised py-1 shadow-xl'
					)
					.children(
						matches.map((item, index) =>
							h.li
								.attrs({
									role: 'option',
									'aria-selected': index === model.active ? 'true' : 'false',
								})
								.on('pointerenter', ItemPickerMessage.HoveredMatch({ index }))
								.on('click', ItemPickerMessage.ClickedMatch({ item }))
								.class(
									'cursor-pointer px-3 py-1.5 text-sm',
									index === model.active && 'bg-line'
								)
								.children(item)
						)
					)
		)
	},
})
