import { Schema, type Scope } from 'effect'
import type { View } from 'effect/ui'
import { Html } from 'effect/ui/html'

/** A parent for testing view functions through their public callbacks. */
export const viewComponent = (
	name: string,
	view: (h: Html.H<string>, value: string) => View.Content<string, Scope.Scope>
) =>
	Html.component({
		name,
		model: Schema.String,
		message: Schema.String,
		events: Schema.String,
	}).make({
		init: () => '',
		update: ($, value) => $.set(value).emit(value),
		view,
	})
