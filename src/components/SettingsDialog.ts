import { GameId } from '#domain/Recipe'
import { productionSpeeds } from '#domain/time'
import { ConfirmLeave, Settings, Theme, ThemeChoice } from '#state/Settings'
import { Schema, type Scope } from 'effect'
import { type View, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Dialog } from 'effect/ui/kit'
import { Settings as SettingsIcon } from 'lucide'

import { Icon } from '../fluid/components/icons'
import { Select } from '../fluid/components/select'
import { railButton } from './AppRail.ts'
import { SectionTitle } from './ui.ts'

const SettingsMessage = UiSchema.TaggedEnum({
	Opened: {},
	Closed: {},
	PickedProductionSpeed: { value: Schema.String },
	PickedTheme: { theme: ThemeChoice },
	ToggledConfirmLeave: { checked: Schema.Boolean },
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
			'flex flex-col gap-4 rounded-lg border border-border bg-surface-3 p-4 sm:flex-row sm:items-center sm:justify-between'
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
export const SettingsDialog = Html.component({
	name: 'SettingsDialog',
	props: Schema.Struct({ gameId: GameId }),
	model: Schema.Struct({ open: Schema.Boolean }),
	restore: false,
	message: SettingsMessage,
	reads: {
		settings: { provider: Settings, select: (_model, props) => props.gameId },
		theme: Theme,
		confirmLeave: ConfirmLeave,
	},
}).make({
	init: () => ({ open: false }),
	update: ($, message) =>
		SettingsMessage.match(message, {
			Opened: () => $.evolve({ open: true }),
			Closed: () => $.evolve({ open: false }),
			PickedProductionSpeed: ({ value }) =>
				$.run(
					Settings.set($.props.gameId, {
						...$.reads.settings,
						productionSpeed: Number(value) || 100,
					})
				),
			PickedTheme: ({ theme }) => $.run(Theme.set(theme)),
			ToggledConfirmLeave: ({ checked }) => $.run(ConfirmLeave.set(checked)),
		}),
	view: (h, model) => {
		const controls = h.div
			.class('flex flex-col gap-6 overflow-y-auto p-5')
			.children(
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
					SectionTitle(h).children('Rooms and live sync'),
					SettingRow(h, {
						title: 'Ask before leaving a game',
						help: 'Leaving a game page ends its room connection and stops live sync. Applies to every game.',
						control: h.label
							.class(
								'relative inline-flex shrink-0 cursor-pointer items-center'
							)
							.children(
								h.input
									.attrs({
										type: 'checkbox',
										role: 'switch',
										'aria-label': 'Ask before leaving a game',
									})
									.class('peer sr-only')
									.checked(h.reads.confirmLeave)
									.on('change', (event) =>
										SettingsMessage.ToggledConfirmLeave({
											checked: event.checked,
										})
									),
								h.span
									.attr('aria-hidden', 'true')
									.class(
										'relative h-6 w-10 rounded-full bg-surface-5 peer-checked:bg-ember peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ember after:absolute after:top-1 after:left-1 after:size-4 after:rounded-full after:bg-foreground after:transition-transform peer-checked:after:translate-x-4 motion-reduce:after:transition-none'
									)
							),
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
							onPick: (value) =>
								SettingsMessage.PickedProductionSpeed({ value }),
						}),
					})
				)
			)
		return Dialog(h, {
			props: { open: model.open, modal: true },
			onEmit: {
				RequestedOpen: () => SettingsMessage.Opened(),
				RequestedClose: () => SettingsMessage.Closed(),
				Settled: () => undefined,
			},
			view: (dialog) =>
				h.div.children(
					dialog
						.trigger(h.button)
						.attrs({
							type: 'button',
							'aria-label': 'Settings',
							title: 'Settings',
						})
						.class(railButton)
						.children(Icon(SettingsIcon, { className: 'size-5' })),
					dialog.portal(h.div)?.children(
						dialog.backdrop(h.div.class('fixed inset-0 bg-black/50')),
						dialog
							.viewport(
								h.div.class('fixed inset-0 grid place-items-center p-4 sm:p-8')
							)
							.children(
								dialog
									.popup(
										h.div.class(
											'flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-xl'
										)
									)
									.children(
										h.header
											.class(
												'flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4'
											)
											.children(
												h.div.children(
													dialog
														.title(h.h2.class('text-lg font-semibold'))
														.children('Settings'),
													dialog
														.description(
															h.p.class('mt-1 text-sm text-muted-foreground')
														)
														.children('Saved in this browser.')
												),
												dialog
													.close(
														h.button.class(
															'min-h-11 cursor-pointer rounded-md px-3 text-sm hover:bg-hover focus-visible:outline-2 focus-visible:outline-ember'
														)
													)
													.attrs({
														type: 'button',
														'aria-label': 'Close settings',
													})
													.children('Close')
											),
										controls
									)
							)
					)
				),
		})
	},
})
