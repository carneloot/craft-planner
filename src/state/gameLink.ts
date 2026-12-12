import { Effect, Fiber, Option, Schema } from 'effect'
import { Socket } from 'effect/socket'

/** The planner_link DLL in the running game listens here, on this PC only. */
export const GAME_LINK_URL = 'ws://127.0.0.1:43190/v1/link'

/** The link's own messages, such as its greeting, as opposed to snapshots. */
const LinkMessage = Schema.Struct({ link: Schema.String })
const parseJson = Schema.decodeUnknownEffect(
	Schema.fromJsonString(Schema.Unknown)
)

/**
 * The page's one connection to the game. The game pushes each snapshot; the
 * planner keeps only the newest and reads it on its own schedule, the same way
 * it reads the folder or companion. Like folder handles, it lives in memory.
 */
interface Connection {
	fiber: Fiber.Fiber<void> | null
	writer: Socket.Writer | null
	/** Whether the game greeted this connection. */
	connected: boolean
	latest: unknown
}
let current: Connection | null = null

/** Runs one connection until the game closes it or the page closes the link. */
const run = (connection: Connection) =>
	Effect.gen(function* () {
		const socket = yield* Socket.makeWebSocket(GAME_LINK_URL, {
			openTimeout: '5 seconds',
		})
		const reader = yield* socket.reader
		connection.writer = yield* socket.writer
		yield* reader.pull.pipe(
			Effect.flatMap((frames) =>
				Effect.forEach(
					frames,
					(frame) =>
						typeof frame === 'string'
							? parseJson(frame).pipe(
									Effect.option,
									Effect.map(
										Option.map((value) => {
											if (Schema.is(LinkMessage)(value)) {
												if (value.link === 'hello') connection.connected = true
											} else connection.latest = value
										})
									)
								)
							: Effect.void,
					{ discard: true }
				)
			),
			Effect.forever
		)
	}).pipe(
		Effect.scoped,
		Effect.provide(Socket.layerWebSocketConstructorGlobal),
		Effect.ignore,
		// The next read opens it again, so a restarted game reconnects by itself.
		Effect.ensuring(
			Effect.sync(() => {
				connection.connected = false
				connection.writer = null
				if (current === connection) current = null
			})
		)
	)

/**
 * The newest snapshot from the game, or why there is none. Opening the link
 * asks the browser for local network access the first time.
 */
export const readGameLink = Effect.gen(function* () {
	if (!current) {
		const connection: Connection = {
			fiber: null,
			writer: null,
			connected: false,
			latest: null,
		}
		current = connection
		connection.fiber = yield* Effect.forkDetach(run(connection))
	}
	if (!current.connected)
		return yield* Effect.fail(
			'Cannot reach the game. Install the planner link mod, host your world, and allow local network access if your browser asks. Last good counts are retained.'
		)
	if (current.latest === null)
		return yield* Effect.fail(
			'Connected to the game. Waiting for its first update…'
		)
	return current.latest
})

/** Sends one command, such as `sync`, `altar <id>`, `interval 5` or `hud\n<lines>`. */
export const sendGameLink = (command: string) =>
	Effect.suspend(() =>
		current?.connected && current.writer
			? current.writer.write(command).pipe(Effect.ignore)
			: Effect.void
	)

/** Closes the link; the game then removes the plan list from its screen. */
export const closeGameLink = Effect.suspend(() => {
	const closing = current
	current = null
	return closing?.fiber ? Fiber.interrupt(closing.fiber) : Effect.void
})
