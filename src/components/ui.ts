import { type GameData, type ItemId, itemName } from '#domain/Recipe'
import { Duration } from 'effect'
import type { Html } from 'effect/ui/html'
import { Check, Circle } from 'lucide'

import { Button as FluidButton } from '../fluid/components/button'
import type { Variant } from '../fluid/components/button/classes'
import { Icon } from '../fluid/components/icons'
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

/**
 * Base items are gathered, intermediates are crafted into something else,
 * and targets are what the plan makes.
 */
export type ItemKind = 'base' | 'intermediate' | 'target'

/** The text color for an item's kind; targets keep the default color. */
export const kindClass = (kind: ItemKind) =>
	kind === 'base'
		? 'text-base-item'
		: kind === 'intermediate'
			? 'text-intermediate'
			: ''

/** The SVG fill for an item's kind. */
export const kindColor = (kind: ItemKind) =>
	kind === 'base'
		? 'var(--color-base-item)'
		: kind === 'intermediate'
			? 'var(--color-intermediate)'
			: 'var(--foreground)'

/** Explains the two item colors. */
export function KindLegend<M>(h: Html.H<M>) {
	const entry = (kind: ItemKind, label: string) =>
		h.span
			.class('flex items-center gap-1.5')
			.children(
				h.span
					.attr('aria-hidden', 'true')
					.class(
						'size-2 rounded-full',
						kind === 'base' ? 'bg-base-item' : 'bg-intermediate'
					),
				h.span.class(kindClass(kind)).children(label)
			)
	return h.p
		.attrs({ 'aria-label': 'Item colors' })
		.class('flex shrink-0 items-center gap-3 text-xs')
		.children(entry('base', 'Gathered'), entry('intermediate', 'Crafted'))
}

/** An item's name in its kind's color. */
export function ItemName<M>(h: Html.H<M>, item: string, kind: ItemKind) {
	return h.span.class(kindClass(kind)).children(item)
}

/** Stacks as "4 Linen · 8 Shroud Sack", each name in its kind's color. */
export function StackList<M>(
	h: Html.H<M>,
	stacks: ReadonlyArray<{ readonly item: ItemId; readonly qty: number }>,
	kindOf: (item: ItemId) => ItemKind,
	game: GameData,
	separator = ' · '
) {
	return stacks.flatMap((stack, i) => [
		i > 0 ? separator : '',
		`${formatQty(stack.qty)} `,
		ItemName(h, itemName(game, stack.item), kindOf(stack.item)),
	])
}

/** An owned item is done once inventory covers its demand. */
export const isDone = (owned: number, needed: number) =>
	owned > 0 && owned >= needed

/** Shows whether inventory covers an item; Done follows the counts. */
export function DoneMark<M>(h: Html.H<M>, done: boolean) {
	return h.span
		.attrs({ role: 'img', 'aria-label': done ? 'Done' : 'Not done' })
		.class(
			'grid size-5 shrink-0 place-items-center text-sm',
			done ? 'text-moss' : 'text-muted-foreground'
		)
		.children(
			Icon(done ? Check : Circle, {
				className: done ? 'size-4 stroke-2' : 'size-3.5',
			})
		)
}

/** Owned against needed, as "7 / 9" over a bar. */
export function Progress<M>(h: Html.H<M>, owned: number, needed: number) {
	if (needed === 0)
		return h.span
			.class('w-24 shrink-0 text-xs text-muted-foreground')
			.children('No more needed')
	const done = isDone(owned, needed)
	const share = needed > 0 ? Math.min(1, owned / needed) : 1
	return h.span
		.class(
			'flex w-24 shrink-0 flex-col gap-1 text-xs tabular-nums',
			done ? 'text-moss' : 'text-muted-foreground'
		)
		.children(
			h.span.children(
				`${formatQty(owned)} / ${formatQty(needed)}${done ? ' · Done' : ''}`
			),
			h.span
				.attr('aria-hidden', 'true')
				.class('h-1 overflow-hidden rounded-full bg-surface-5')
				.children(
					h.span
						.class('block h-full rounded-full', done ? 'bg-moss' : 'bg-ember')
						.style({ width: `${share * 100}%` })
				)
		)
}

/** A compact Fluid number field that shows 0 as empty, so typing replaces it. */
export function QtyInput<M>(
	h: Html.H<M>,
	options: {
		readonly label: string
		readonly value: number
		readonly readOnly?: boolean
		readonly disabled?: boolean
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
			readOnly: options.readOnly,
			disabled: options.disabled,
			onInput: options.onInput,
		})
	)
}
