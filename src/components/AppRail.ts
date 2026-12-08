import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'
import { type IconNode, LogOut, SquareLibrary } from 'lucide'

import { Icon } from '../fluid/components/icons'
import { circle, path, svg } from '../fluid/components/svg'
import { AppRoute } from '../routes.ts'

/** Square icon buttons in the rail, such as Games, the room and Settings. */
export const railButton =
	'grid size-10 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember aria-[current=page]:bg-active aria-[current=page]:text-foreground data-popup-open:bg-active data-popup-open:text-foreground'

/** A page link in the rail, marked while its page is open. */
export function RailLink<M>(
	h: Html.H<M>,
	options: {
		readonly href: string
		readonly label: string
		readonly current: boolean
		readonly icon: IconNode
	}
) {
	return h.a
		.attrs({
			href: options.href,
			'aria-label': options.label,
			title: options.label,
			'aria-current': options.current ? 'page' : undefined,
		})
		.class(railButton)
		.children(Icon(options.icon, { className: 'size-5' }))
}

/** The app's mark: two ingredients feeding one craft. */
function Logo<M>(h: Html.H<M>) {
	return h.a
		.attrs({
			href: AppRoute.Home.href(),
			'aria-label': 'Craft Planner home',
			title: 'Craft Planner',
		})
		.class(
			'grid size-10 place-items-center rounded-md bg-ember/15 text-ember hover:bg-ember/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember'
		)
		.children(
			svg<M>()
				.attrs({
					viewBox: '0 0 24 24',
					fill: 'none',
					stroke: 'currentColor',
					'stroke-width': '2',
					'stroke-linecap': 'round',
					'aria-hidden': 'true',
				})
				.class('size-5')
				.children(
					circle<M>().attrs({ cx: '5', cy: '6', r: '2' }),
					circle<M>().attrs({ cx: '5', cy: '18', r: '2' }),
					circle<M>().attrs({ cx: '19', cy: '12', r: '2.5' }),
					path<M>().attrs({ d: 'M7 6.8 16.6 11M7 17.2l9.6-4.2' })
				)
		)
}

/** The app's navigation, the same on every page; `actions` sit at its foot. */
export function AppRail<M, R = never>(
	h: Html.H<M>,
	options: {
		readonly home: boolean
		/** What leaving the current game ends, such as its room, if anything. */
		readonly leaving?: string | null
		/** The current game's pages, under Games. */
		readonly pages?: ReadonlyArray<View.Content<M, R>>
		readonly actions?: ReadonlyArray<View.Content<M, R>>
	}
) {
	return h.nav
		.attr('aria-label', 'App')
		.class(
			'flex w-14 shrink-0 flex-col items-center gap-2 border-r border-border bg-surface-3 py-3'
		)
		.children(
			Logo(h),
			h.div.attr('aria-hidden', 'true').class('my-1 h-px w-6 bg-border'),
			h.a
				.attrs({
					href: AppRoute.Home.href(),
					'aria-label': options.leaving ? 'Games, leaves this game' : 'Games',
					'aria-description': options.leaving ?? undefined,
					title: options.leaving ? `Games · ${options.leaving}` : 'Games',
					'aria-current': options.home ? 'page' : undefined,
				})
				.class(railButton, 'relative')
				.children(
					Icon(SquareLibrary, { className: 'size-5' }),
					// An exit mark: leaving from here ends the room or live sync.
					options.leaving &&
						Icon(LogOut, {
							className:
								'absolute right-0.5 bottom-0.5 size-4 rounded-full bg-ember p-0.5 text-background',
						})
				),
			...(options.pages ?? []),
			h.div
				.class('mt-auto flex flex-col items-center gap-1')
				.children(...(options.actions ?? []))
		)
}
