import { ThemeChoice } from '#state/Settings'
import { Effect, Stream } from 'effect'
import { Component, Mount } from 'effect/ui'

const apply = (theme: ThemeChoice) => {
	const root = document.documentElement
	root.classList.toggle('light', theme === 'light')
	root.classList.toggle('dark', theme === 'dark')
}

/**
 * Puts the theme on `<html>` as fff expects: a `light` or `dark` class, or
 * neither to follow the device.
 */
export const ApplyTheme = Mount.make(
	'ApplyTheme',
	{ args: { theme: ThemeChoice } },
	(_node, _args, changes) =>
		changes.pipe(
			Stream.runForEach(({ theme }) => Effect.sync(() => apply(theme))),
			Effect.as(Component.noop)
		)
)
