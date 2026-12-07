import { Duration } from 'effect'
import type { Html } from 'effect/ui/html'

import { Button as FluidButton } from '../fluid/components/button'
import type { Variant } from '../fluid/components/button/classes'
import { Input } from '../fluid/components/input'

const numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export const formatQty = (qty: number) => numbers.format(qty)

/** Display whole seconds without rounding the underlying craft calculations. */
export const formatCraftTime = (time: Duration.Duration) =>
	Duration.isZero(time)
		? '0s'
		: Duration.toSeconds(time) < 1
			? '<1s'
			: Duration.format(Duration.seconds(Math.round(Duration.toSeconds(time))))

/** Parses a quantity field; an empty or invalid entry counts as 0. */
export const parseQty = (value: string) => Math.max(0, Number(value) || 0)

export function SectionTitle<M>(h: Html.H<M>) {
	return h.h2.class(
		'text-[length:var(--fs-caption)] leading-[var(--lh-caption)] font-medium text-muted-foreground'
	)
}

/** A compact Fluid button with a text label. */
export function Button<M>(
	h: Html.H<M>,
	label: string,
	onPress: M,
	variant: Variant = 'tertiary'
) {
	return FluidButton(h, { children: label, onPress, variant, size: 'compact' })
}

/** A compact Fluid number field that shows 0 as empty, so typing replaces it. */
export function QtyInput<M>(
	h: Html.H<M>,
	options: {
		readonly label: string
		readonly value: number
		readonly onInput: (value: string) => M
	}
) {
	return h.span.class('w-28 shrink-0').children(
		Input(h, {
			id: `qty-${options.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
			type: 'number',
			size: 'compact',
			min: 0,
			placeholder: '0',
			ariaLabel: options.label,
			value: options.value ? String(options.value) : '',
			onInput: options.onInput,
		})
	)
}
