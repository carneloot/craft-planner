import { Settings, Theme } from '#state/Settings'
import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'

import { SettingsDialog } from '../../src/components/SettingsDialog.ts'
import { game, uiLayer } from '../fixtures.ts'

layer(uiLayer(), { buildPerTest: true })('SettingsDialog', (it) => {
	it.effect(
		'updates shared theme and game production speed through the selects',
		() =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				const p = yield* HtmlPlay.make(SettingsDialog, { gameId: game.id })
				yield* p.click(HtmlLocator.role('button', { name: 'Settings' }))
				yield* p.click(HtmlLocator.role('combobox', { name: 'Theme' }))
				yield* p.click(HtmlLocator.role('option', { name: 'Light' }))
				expect(registry.get(Theme.atom)).toBe('light')
				yield* p.click(
					HtmlLocator.role('combobox', { name: 'Workshop Production Speed' })
				)
				yield* p.click(HtmlLocator.role('option', { name: '200%' }))
				expect(registry.get(Settings.family(game.id))).toEqual({
					productionSpeed: 200,
				})
				yield* p
					.expect(HtmlLocator.role('combobox', { name: 'Theme' }))
					.toHaveText(/Light/)
				yield* p
					.expect(
						HtmlLocator.role('combobox', { name: 'Workshop Production Speed' })
					)
					.toHaveText(/200%/)
			})
	)
})
