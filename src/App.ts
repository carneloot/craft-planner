import { GetGame } from '#queries/GetGame'
import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Html } from 'effect/ui/html'

import { Planner } from './components/Planner.ts'
import { formatQty } from './components/ui.ts'

/** Games with an imported recipe file under `public/games/`. */
export const games = [{ id: 'enshrouded', name: 'Enshrouded' }] as const

export const App = Html.component({
	name: 'App',
	model: Schema.Struct({ gameId: Schema.String }),
	message: Schema.Never,
	queries: {
		game: { query: GetGame, args: ({ model }) => ({ id: model.gameId }) },
	},
}).make({
	init: () => ({ gameId: games[0].id }),
	update: ($) => $.model,
	view: (h, model) => {
		const name =
			games.find((game) => game.id === model.gameId)?.name ?? model.gameId
		const game = h.queries.game
		return h.div.class('flex h-full flex-col').children(
			h.header
				.class(
					'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3'
				)
				.children(
					h.h1
						.class('text-base font-semibold')
						.children(
							'Craft Planner ',
							h.span.class('text-muted').children(`· ${name}`)
						),
					AsyncResult.isSuccess(game) &&
						h.p.class('text-xs text-muted').children(
							`${formatQty(game.value.recipes.length)} recipes from the `,
							h.a
								.attrs({
									href: game.value.source.url,
									target: '_blank',
									rel: 'noreferrer',
								})
								.class('underline hover:text-text')
								.children(game.value.source.name),
							` (${game.value.source.license}), ${game.value.importedAt}`
						)
				),
			Planner(h, { key: model.gameId, props: { gameId: model.gameId } })
		)
	},
})
