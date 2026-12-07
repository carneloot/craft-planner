import { NodePosition } from '#state/SavedPlans'
import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'

export const RoutingInput = Schema.Struct({
	nodes: Schema.Array(
		Schema.Struct({ item: Schema.String, x: Schema.Number, y: Schema.Number })
	),
	edges: Schema.Array(
		Schema.Struct({ from: Schema.String, to: Schema.String })
	),
})
export type RoutingInput = typeof RoutingInput.Type

export const RoutedGraph = Schema.Struct({
	key: Schema.String,
	/** Null keeps the existing connections if the worker cannot route. */
	routes: Schema.NullOr(Schema.Array(Schema.Array(NodePosition))),
})
export type RoutedGraph = typeof RoutedGraph.Type

export const GraphRoutingRpc = RpcGroup.make(
	Rpc.make('Route', {
		payload: { graph: RoutingInput },
		success: Schema.Array(Schema.Array(NodePosition)),
		error: Schema.String,
	})
)
