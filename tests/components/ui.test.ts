import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { TestHost } from 'effect/ui/testing'

import { Button, QtyInput, SectionTitle } from '../../src/components/ui.ts'
import { viewComponent } from '../view.ts'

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
