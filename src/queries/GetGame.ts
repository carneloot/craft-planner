import { GameData, GameNotFound } from '#domain/Recipe'
import { Effect } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { Query } from 'effect/ui'

/** A game's imported recipes, served from `public/games/<id>.json`. */
export class GetGame extends Query.Service<GetGame>()('games/GetGame', {
	args: { id: GameData.fields.id },
	success: GameData,
	error: GameNotFound,
	staleTime: 'Infinity',
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const client = (yield* HttpClient.HttpClient).pipe(
				HttpClient.filterStatusOk
			)
			return ({ id }) =>
				client.get(`${import.meta.env.BASE_URL}games/${id}.json`).pipe(
					Effect.flatMap(HttpClientResponse.schemaBodyJson(GameData)),
					Effect.mapError(() => new GameNotFound({ id }))
				)
		})
	)
}
