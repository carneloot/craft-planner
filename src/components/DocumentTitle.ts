import { Effect, Schema, Stream } from 'effect'
import { Component, Mount } from 'effect/ui'

/** Sets the browser tab's title while the page that mounts it is open. */
export const DocumentTitle = Mount.make(
	'DocumentTitle',
	{ args: { title: Schema.String } },
	(_node, _args, changes) =>
		changes.pipe(
			Stream.runForEach(({ title }) =>
				Effect.sync(() => {
					document.title = title
				})
			),
			Effect.as(Component.noop)
		)
)
