import { productionSpeeds } from '#domain/time'
import { Settings, Theme, ThemeChoice } from '#state/Settings'
import { Schema, type Scope } from 'effect'
import { type View, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Select } from '../fluid/components/select'
import { SectionTitle } from './ui.ts'

const SettingsMessage = UiSchema.TaggedEnum({
	PickedProductionSpeed: { value: Schema.String },
	PickedTheme: { theme: ThemeChoice },
})

const themes: ReadonlyArray<{ value: ThemeChoice; label: string }> = [
	{ value: 'system', label: 'System' },
	{ value: 'light', label: 'Light' },
	{ value: 'dark', label: 'Dark' },
]

/** One setting: its name and help on the left, its control on the right. */
function SettingRow<M>(
	h: Html.H<M>,
	options: {
		readonly title: string
		readonly help: string
		readonly control: View.Content<M, Scope.Scope>
	}
) {
	return h.div
		.class(
			'flex items-center justify-between gap-4 rounded-lg border border-border bg-surface-3 p-4'
		)
		.children(
			h.span
				.class('flex flex-col gap-1')
				.children(
					h.span.class('text-sm font-medium').children(options.title),
					h.span.class('text-xs text-muted-foreground').children(options.help)
				),
			options.control
		)
}

/** How the app looks, and the world settings that change a game's numbers. */
export const SettingsPage = Html.component({
	name: 'SettingsPage',
	props: Schema.Struct({ gameId: Schema.String }),
	model: Schema.Struct({}),
	message: SettingsMessage,
	reads: {
		settings: { provider: Settings, select: (_model, props) => props.gameId },
		theme: Theme,
	},
}).make({
	init: () => ({}),
	update: ($, message) =>
		SettingsMessage.match(message, {
			PickedProductionSpeed: ({ value }) =>
				$.run(
					Settings.set($.props.gameId, {
						...$.reads.settings,
						productionSpeed: Number(value) || 100,
					})
				),
			PickedTheme: ({ theme }) => $.run(Theme.set(theme)),
		}),
	view: (h) =>
		h.main.class('mx-auto flex w-full max-w-xl flex-col gap-6 p-6').children(
			h.div.children(
				h.h2.class('text-lg font-semibold').children('Settings'),
				h.p
					.class('text-sm text-muted-foreground')
					.children('Saved in this browser.')
			),
			h.section.class('flex flex-col gap-3').children(
				SectionTitle(h).children('Appearance'),
				SettingRow(h, {
					title: 'Theme',
					help: 'System follows your device’s light or dark mode.',
					control: Select(h, {
						key: 'theme',
						props: {
							label: 'Theme',
							value: h.reads.theme,
							items: themes,
						},
						onPick: (value) =>
							SettingsMessage.PickedTheme({
								theme: Schema.decodeUnknownSync(ThemeChoice)(value),
							}),
					}),
				})
			),
			h.section.class('flex flex-col gap-3').children(
				SectionTitle(h).children('World'),
				SettingRow(h, {
					title: 'Workshop Production Speed',
					help: 'Match your world. How fast workshops such as the Smelter or Kiln craft; 200% halves every craft time. Applies to every plan for this game.',
					control: Select(h, {
						key: 'production-speed',
						props: {
							label: 'Workshop Production Speed',
							value: String(h.reads.settings.productionSpeed),
							items: productionSpeeds.map((option) => ({
								value: String(option),
								label: `${option}%`,
							})),
						},
						onPick: (value) => SettingsMessage.PickedProductionSpeed({ value }),
					}),
				})
			)
		),
})
