import { MissingGroupCost } from '#domain/ingredients'
import { Plan, planCrafting } from '#domain/plan'
import { gameCatalog } from '#domain/planning/catalog'
import { PlanRequest, planOptions } from '#domain/planning/request'
import { GameData, GameNotFound, ItemId } from '#domain/Recipe'
import { Effect, Schema } from 'effect'
import { Query } from 'effect/ui'

import { GetGame } from './GetGame.ts'

/**
 * A saved plan's crafting plan. The planner is pure, so an entry never goes
 * stale: new targets, choices, stock, or active batches are new arguments.
 */
export class GetPlan extends Query.Service<GetPlan>()('plans/GetPlan', {
	args: {
		gameId: GameData.fields.id,
		request: PlanRequest,
		/** Active batch output, which counts toward demand but is not owned. */
		inProgress: Schema.optionalKey(Schema.Record(ItemId, Schema.Number)),
	},
	success: Plan,
	error: Schema.Union([GameNotFound, MissingGroupCost]),
	staleTime: 'Infinity',
}) {
	static readonly layer = this.toLayer(({ gameId, request, inProgress }) =>
		GetGame.get({ id: gameId }).pipe(
			Effect.flatMap((game) =>
				Effect.fromResult(
					planCrafting(
						gameCatalog(game),
						request.targets,
						planOptions(request, inProgress)
					)
				)
			)
		)
	)
}
