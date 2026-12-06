import type { Html } from 'effect/ui/html'

const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export const formatQty = (qty: number) => numbers.format(qty)

/** Parses a quantity field; an empty or invalid entry counts as 0. */
export const parseQty = (value: string) => Math.max(0, Number(value) || 0)

export function SectionTitle<M>(h: Html.H<M>) {
	return h.h2.class('text-xs font-semibold tracking-wide text-muted uppercase')
}

export function Button<M>(h: Html.H<M>) {
	return h.button
		.attr('type', 'button')
		.class(
			'cursor-pointer rounded-md border border-line px-2 py-1 text-xs text-muted hover:bg-raised hover:text-text focus-visible:outline-2 focus-visible:outline-ember'
		)
}

/** A number field that shows 0 as empty, so typing replaces it. */
export function QtyInput<M>(
	h: Html.H<M>,
	options: {
		readonly label: string
		readonly value: number
		readonly onInput: (value: string) => M
	}
) {
	return h.input
		.attrs({
			type: 'number',
			min: '0',
			inputmode: 'numeric',
			placeholder: '0',
			'aria-label': options.label,
		})
		.value(options.value ? String(options.value) : '')
		.on('input', ({ value }) => options.onInput(value))
		.class(
			'w-16 rounded-md border border-line bg-bg px-2 py-1 text-right text-base outline-none placeholder:text-muted/60 focus:border-ember sm:text-sm'
		)
}
