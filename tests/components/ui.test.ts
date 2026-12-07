import { expect, it, layer } from '@effect/vitest'
import { Duration, Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestHost } from 'effect/ui/testing'

import {
	Button,
	formatCraftTime,
	QtyInput,
	SectionTitle,
} from '../../src/components/ui.ts'
import { viewComponent } from '../view.ts'

it.each([
	[0, '0s'],
	[0.25, '<1s'],
	[1.49, '1s'],
	[1.5, '2s'],
	[59.6, '1m'],
	[137.142857143, '2m 17s'],
	[3599.6, '1h'],
])('formats %s seconds as %s', (seconds, expected) => {
	expect(formatCraftTime(Duration.seconds(seconds))).toBe(expected)
})

const Controls = viewComponent('UIControls', (h, value) =>
	h.div.children(
		SectionTitle(h).children('Resources'),
		QtyInput(h, {
			label: 'Ore owned',
			value: Number(value),
			onInput: (value) => value,
		}),
		Button(h, 'Clear', '0')
	)
)

layer(TestHost.layer(), { buildPerTest: true })('UI helpers', (it) => {
	it.effect(
		'labels sections and quantity fields, and treats zero as empty',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(Controls, {})
				const qty = HtmlLocator.role('spinbutton', { name: 'Ore owned' })
				yield* p
					.expect(HtmlLocator.role('heading', { name: 'Resources', level: 2 }))
					.toExist()
				yield* p.expect(qty).toHaveValue('')
				yield* p.expect(qty).toHaveAttributes({ min: '0', placeholder: '0' })
				yield* p.type(qty, '12')
				yield* p.expect(qty).toHaveValue('12')
				yield* p.click(HtmlLocator.role('button', { name: 'Clear' }))
				yield* p.expect(qty).toHaveValue('')
				expect(p.root.emitted).toEqual(['12', '0'])
			})
	)
})
