import { expect, layer } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { Minus } from 'lucide'

import { Button } from '../../src/fluid/components/button'
import { Combobox } from '../../src/fluid/components/combobox'
import { Icon } from '../../src/fluid/components/icons'
import { Input } from '../../src/fluid/components/input'
import { KeyCap, KeyCaps } from '../../src/fluid/components/key-cap'
import { RowContent } from '../../src/fluid/components/popup'
import { ScrollArea } from '../../src/fluid/components/scroll-area'
import { Select } from '../../src/fluid/components/select'
import { Tabs } from '../../src/fluid/components/tabs'
import { viewComponent } from '../view.ts'

const items = [
	{ value: 'ore', label: 'Ore' },
	{ value: 'wood', label: 'Wood', disabled: true },
	{ value: 'coal', label: 'Coal' },
]

const Buttons = viewComponent('Buttons', (h) =>
	h.div.children(
		Button(h, { children: 'Save', onPress: 'saved', shortcut: ['Ctrl', 'S'] }),
		Button(h, { children: 'Disabled', onPress: 'disabled', disabled: true }),
		Button(h, { children: 'Loading', onPress: 'loading', loading: true })
	)
)

const Inputs = viewComponent('Inputs', (h, value) =>
	h.div.children(
		Input(h, { id: 'name', ariaLabel: 'Name', value, onInput: (text) => text }),
		Input(h, {
			id: 'locked',
			ariaLabel: 'Locked',
			value: 'fixed',
			readOnly: true,
			onInput: (text) => text,
		}),
		Input(h, { id: 'disabled', ariaLabel: 'Disabled', disabled: true }),
		Input(h, {
			id: 'file',
			ariaLabel: 'Recipe file',
			type: 'file',
			onFiles: (files) => files.map((file) => file.name).join(','),
		})
	)
)

const SelectView = viewComponent('SelectTest', (h, value) =>
	Select(h, {
		props: { label: 'Resource', items, value },
		onPick: (value) => value,
	})
)

const ComboboxView = viewComponent('ComboboxTest', (h, value) =>
	Combobox(h, {
		props: { label: 'Resource', items, value, clearable: true },
		onPick: (value) => value,
	})
)

const MultipleCombobox = viewComponent('MultipleComboboxTest', (h, value) =>
	Combobox(h, {
		props: { label: 'Resources', items, values: value ? value.split(',') : [] },
		onChange: (values) => values.join(','),
	})
)

const TabView = viewComponent('TabsTest', (h, value) =>
	Tabs(h, {
		label: 'Views',
		value: value || 'first',
		onSelect: (value) => value,
		items: [
			{ value: 'first', label: 'First', content: 'First panel' },
			{ value: 'disabled', label: 'Disabled', disabled: true },
			{ value: 'last', label: 'Last', content: 'Last panel' },
		],
	})
)

const Decorations = viewComponent('Decorations', (h) =>
	h.div.children(
		ScrollArea(h, {
			label: 'Resources',
			orientation: 'both',
			children: [h.p.children('Ore and coal')],
		}),
		KeyCap(h, 'Enter'),
		KeyCaps(h, { keys: ['Ctrl', 'K'] }),
		h.button.children(
			RowContent(h, {
				label: 'Remove',
				check: true,
				destructive: true,
				shortcut: ['Ctrl', 'D'],
				icon: Icon(Minus).attr('data-testid', 'resource-icon'),
			})
		)
	)
)

layer(TestHost.layer(), { buildPerTest: true })('Fluid components', (it) => {
	it.effect(
		'Button emits presses and exposes disabled and loading states',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(Buttons, {})
				yield* p.click(HtmlLocator.role('button', { name: 'Save' }))
				expect(p.root.emitted).toEqual(['saved'])
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Save' }))
					.toHaveAttributes({ 'aria-keyshortcuts': 'Control+S' })
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Disabled' }))
					.toBeDisabled()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Loading' }))
					.toBeDisabled()
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Loading' }))
					.toHaveAttributes({ 'aria-busy': 'true' })
			})
	)

	it.effect(
		'Input controls text, respects readonly and disabled, and emits chosen files',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(Inputs, {})
				yield* p.type(HtmlLocator.role('textbox', { name: 'Name' }), 'Copper')
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Name' }))
					.toHaveValue('Copper')
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Locked' }))
					.toHaveAttributes({ readonly: '' })
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Locked' }))
					.toHaveValue('fixed')
				yield* p
					.expect(HtmlLocator.role('textbox', { name: 'Disabled' }))
					.toBeDisabled()
				yield* p.change(Locator.attr('id', 'file'), {
					files: [new File(['{}'], 'recipes.json')],
				})
				expect(p.root.emitted).toEqual(['Copper', 'recipes.json'])
			})
	)

	it.effect('Select opens, picks an enabled option, and closes', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(SelectView, {})
			const trigger = HtmlLocator.role('combobox', { name: 'Resource' })
			yield* p.click(trigger)
			yield* p
				.expect(HtmlLocator.role('option', { name: 'Wood' }))
				.toHaveAttributes({ 'aria-disabled': 'true' })
			yield* p.click(HtmlLocator.role('option', { name: 'Coal' }))
			yield* p.expect(trigger).toHaveText(/Coal/)
			yield* p.expect(trigger).toHaveAttributes({ 'aria-expanded': 'false' })
			expect(p.root.emitted).toEqual(['coal'])
		})
	)

	it.effect('Combobox filters, selects with the keyboard, and clears', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(ComboboxView, {})
			const input = HtmlLocator.role('combobox', { name: 'Resource' })
			yield* p.type(input, 'coa')
			yield* p.expect(HtmlLocator.role('option', { name: 'Ore' })).toBeAbsent()
			yield* p.keydown(input, 'Enter')
			yield* p.expect(input).toHaveValue('Coal')
			yield* p.click(HtmlLocator.role('button', { name: 'Clear' }))
			yield* p.expect(input).toHaveValue('')
			expect(p.root.emitted).toEqual(['coal', ''])
		})
	)

	it.effect(
		'multiple Combobox keeps selections when another item is picked',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(MultipleCombobox, {})
				const input = HtmlLocator.role('combobox', { name: 'Resources' })
				yield* p.type(input, 'ore')
				yield* p.click(HtmlLocator.role('option', { name: 'Ore' }))
				yield* p.type(input, 'coal')
				yield* p.click(HtmlLocator.role('option', { name: 'Coal' }))
				expect(p.root.emitted).toEqual(['ore', 'ore,coal'])
			})
	)

	it.effect('Tabs switches accessible selection and panel content', () =>
		Effect.gen(function* () {
			const p = yield* HtmlPlay.make(TabView, {})
			yield* p.expect(HtmlLocator.role('tabpanel')).toHaveText('First panel')
			yield* p
				.expect(HtmlLocator.role('tab', { name: 'Disabled' }))
				.toHaveAttributes({ 'aria-disabled': 'true' })
			yield* p.click(HtmlLocator.role('tab', { name: 'Last' }))
			yield* p
				.expect(HtmlLocator.role('tab', { name: 'Last' }))
				.toHaveAttributes({ 'aria-selected': 'true' })
			yield* p
				.expect(HtmlLocator.role('tab', { name: 'First' }))
				.toHaveAttributes({ 'aria-selected': 'false' })
			yield* p.expect(HtmlLocator.role('tabpanel')).toHaveText('Last panel')
			expect(p.root.emitted).toEqual(['last'])
		})
	)

	it.effect(
		'ScrollArea, KeyCap, KeyCaps, Icon, and popup RowContent preserve accessible content',
		() =>
			Effect.gen(function* () {
				const p = yield* HtmlPlay.make(Decorations, {})
				yield* p
					.expect(HtmlLocator.role('region', { name: 'Resources' }))
					.toHaveText('Ore and coal')
				yield* p
					.expect(HtmlLocator.role('region', { name: 'Resources' }))
					.toHaveAttributes({ tabindex: '0' })
				expect(
					p.root.all(Locator.attr('data-slot', 'scroll-area-scrollbar'))
				).toHaveLength(2)
				expect(p.root.all(Locator.tag('kbd')).map(Locator.textOf)).toEqual([
					'Enter',
					'Ctrl',
					'K',
					'Ctrl',
					'D',
				])
				yield* p
					.expect(HtmlLocator.role('button', { name: 'Remove' }))
					.toExist()
				yield* p
					.expect(Locator.testId('resource-icon'))
					.toHaveAttributes({ 'aria-hidden': 'true', viewBox: '0 0 24 24' })
			})
	)
})
