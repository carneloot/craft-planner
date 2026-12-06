import { productionSpeeds } from '#domain/time'
import { Settings } from '#state/Settings'
import { Schema } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { SectionTitle } from './ui.ts'

const SettingsMessage = UiSchema.TaggedEnum({
	PickedProductionSpeed: { value: Schema.String },
})

/** World settings that change the plan's numbers, for one game. */
export const SettingsPage = Html.component({
	name: 'SettingsPage',
	props: Schema.Struct({ gameId: Schema.String }),
	model: Schema.Struct({}),
	message: SettingsMessage,
	reads: {
		settings: { provider: Settings, select: (_model, props) => props.gameId },
	},
}).make({
	init: () => ({}),
	update: ($, message) =>
		$.run(
			Settings.set($.props.gameId, {
				...$.reads.settings,
				productionSpeed: Number(message.value) || 100,
			})
		),
	view: (h) =>
		h.main.class('mx-auto flex w-full max-w-xl flex-col gap-6 p-6').children(
			h.div.children(
				h.h2.class('text-lg font-semibold').children('Settings'),
				h.p
					.class('text-sm text-muted')
					.children(
						'Match these to your world. They apply to every plan and are saved in this browser.'
					)
			),
			h.section.class('flex flex-col gap-3').children(
				SectionTitle(h).children('World'),
				h.label
					.class(
						'flex items-center justify-between gap-4 rounded-lg border border-line bg-panel p-4'
					)
					.children(
						h.span
							.class('flex flex-col gap-1')
							.children(
								h.span
									.class('text-sm font-medium')
									.children('Workshop Production Speed'),
								h.span
									.attr('id', 'production-speed-help')
									.class('text-xs text-muted')
									.children(
										'How fast workshops such as the Smelter or Kiln craft. 200% halves every craft time.'
									)
							),
						h.select
							.attrs({
								'aria-label': 'Workshop Production Speed',
								'aria-describedby': 'production-speed-help',
							})
							.value(String(h.reads.settings.productionSpeed))
							.on('change', ({ value }) =>
								SettingsMessage.PickedProductionSpeed({ value })
							)
							.class(
								'rounded-md border border-line bg-bg px-2 py-1 text-base text-text sm:text-sm'
							)
							.children(
								productionSpeeds.map((option) =>
									h.option.attr('value', String(option)).children(`${option}%`)
								)
							)
					)
			)
		),
})
