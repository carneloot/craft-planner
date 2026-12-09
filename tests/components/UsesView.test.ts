import { it } from '@effect/vitest'
import { Effect, Schema } from 'effect'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { UsesView } from '../../src/components/UsesView.ts'
import { game } from '../fixtures.ts'
import { itemId } from '../ids.ts'

const Uses = Html.component({
	name: 'UsesViewTest',
	props: Schema.Struct({ item: Schema.String }),
	model: Schema.String,
	message: Schema.String,
	events: Schema.String,
}).make({
	init: ({ props }) => props.item,
	update: ($, item) => (item.startsWith('plan:') ? $.emit(item) : $.set(item)),
	view: (h, item) =>
		UsesView(h, {
			game,
			item: itemId(item),
			onShowUses: (item) => item,
			onPlan: (item) => `plan:${item}`,
		}),
})

it.effect(
	'UsesView shows direct and further uses, navigates, and requests a plan',
	() =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(Uses, { item: 'Ore' })
			s.expect(Locator.text('3 Ore → 5'))
				.toExist()
				.expect(Locator.text('2 crafts away · 1'))
				.toExist()
				.click(HtmlLocator.role('button', { name: 'Bars' }))
				.expect(HtmlLocator.role('heading', { name: 'Bars' }))
				.toExist()
				.click(HtmlLocator.role('button', { name: 'Plan 1' }))
				.emitted('plan:Helmet')
				.click(HtmlLocator.role('button', { name: 'Helmet' }))
				.expect(Locator.text('No recipe uses this item.'))
				.toExist()
		})
)
