import {
	type LiveWorkstation,
	workstationLabels,
	workstationOutput,
} from '#domain/inventory'
import type { GameData } from '#domain/Recipe'
import { Schema } from 'effect'
import type { Html } from 'effect/ui/html'

/** Display-only activity. It never contributes a quantity to the plan. */
export const CraftingActivity = Schema.Struct({
	label: Schema.String,
	detail: Schema.String,
	running: Schema.Boolean,
})
export type CraftingActivity = typeof CraftingActivity.Type

export function craftingActivities(
	stations: ReadonlyArray<typeof LiveWorkstation.Type>,
	game: GameData,
	stale: boolean
): Record<string, CraftingActivity> {
	const byItem = new Map<string, Array<typeof LiveWorkstation.Type>>()
	for (const station of stations) {
		const output = workstationOutput(station, game)
		if (output) byItem.set(output, [...(byItem.get(output) ?? []), station])
	}
	return Object.fromEntries(
		[...byItem].map(([item, matches]) => {
			const running = matches.some((station) => station.state === 'running')
			return [
				item,
				{
					label: stale
						? 'Sync paused · Last known craft'
						: running
							? 'Crafting'
							: 'Paused',
					detail: matches
						.map((station) => {
							const state = workstationLabels[station.state]
							return `${stale ? `Last seen ${state.toLowerCase()}` : state} at ${station.name}`
						})
						.join('; '),
					running: running && !stale,
				},
			]
		})
	)
}

/** A static striped activity rail, not a measured completion percentage. */
export function ActivityBar<M>(
	h: Html.H<M>,
	item: string,
	activity: CraftingActivity | undefined,
	compact = false
) {
	if (!activity) return null
	return h.div
		.attrs({
			role: 'group',
			'aria-label': `${item} workstation activity`,
			title: `${activity.detail}. Matched by output item, not recipe variant. Unfinished output is not owned.`,
		})
		.class(
			'flex min-w-0 flex-col',
			compact ? 'gap-0.5 text-[10px] leading-3' : 'gap-1 text-xs',
			activity.running ? 'text-intermediate' : 'text-muted-foreground'
		)
		.children(
			h.p.class(compact ? 'truncate' : '').children(activity.label),
			!compact &&
				h.p
					.class('break-words text-muted-foreground')
					.children(activity.detail),
			h.div
				.attr('aria-hidden', 'true')
				.class('rounded-full', compact ? 'h-0.5' : 'h-1')
				.style({
					backgroundImage:
						'repeating-linear-gradient(135deg, currentColor 0 3px, transparent 3px 6px)',
					backgroundColor: 'color-mix(in oklch, currentColor 12%, transparent)',
				})
		)
}
