import { emptyInventorySync, type InventorySnapshot } from '#domain/inventory'
import { GetGame } from '#queries/GetGame'
import { closeGameLink, gameLinkSettings, sendGameLink } from '#state/gameLink'
import { readLiveInventory, type InventoryFolder } from '#state/inventoryLive'
import { emptyRoom, roomLiveSync, roomState, roomWriter } from '#state/Rooms'
import { localPlans, SavedPlans, splitPlan } from '#state/SavedPlans'
import { afterEach, expect, it, layer, vi } from '@effect/vitest'
import { DateTime, Deferred, Effect, Exit, Scope } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import { TestClock } from 'effect/testing'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { App } from '../../src/App.ts'
import { AppRoute } from '../../src/routes.ts'
import { follow, game, helmetPlan, uiLayer } from '../fixtures.ts'
import {
	asRoomId,
	baseId,
	containerId,
	engineRecipeId,
	exportItemId,
	itemId,
	recipeId,
} from '../ids.ts'

afterEach(() => vi.unstubAllGlobals())

const saved = { ...helmetPlan, inventory: { Wood: 91, 'progress:flame:3': 1 } }
const button = (name: string | RegExp) => HtmlLocator.role('button', { name })
const link = (name: string | RegExp) => HtmlLocator.role('link', { name })
type Driver = {
	readonly click: (locator: Locator.Locator) => Effect.Effect<void, unknown>
}
/** Closes the live sync details dialog, if open, so the page takes input again. */
const closeDetails = (p: Driver) =>
	p.click(button('Close live sync details')).pipe(Effect.exit, Effect.asVoid)
/** Opens the live sync details dialog, which makes the page behind inert. */
const details = (p: Driver) =>
	closeDetails(p).pipe(
		Effect.andThen(p.click(button('Details')).pipe(Effect.exit, Effect.asVoid))
	)
const snapshot: InventorySnapshot = {
	version: 1,
	game: game.id,
	exportedAt: '1970-01-01T00:00:00.000Z',
	language: 'en_us',
	radius: 25,
	live: { session: 'world-a:load-1', sequence: 1 },
	containers: [
		{
			id: containerId('bag'),
			name: 'Host bag',
			kind: 'backpack',
			items: [{ id: exportItemId('Ore'), name: 'Minerai', qty: 2 }],
		},
		{
			id: containerId('chest'),
			name: 'Base chest',
			kind: 'chest',
			items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 7 }],
		},
		{
			id: containerId('excluded'),
			name: 'Other chest',
			kind: 'chest',
			items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 100 }],
		},
	],
}

it.effect.each([
	['NotAllowedError', '', 'folder access was denied'],
	['NotFoundError', '', 'inventory-live.json was not found'],
	['', '{', 'incomplete or invalid'],
	['', '{"disabled":true}', 'disabled or restarting'],
	[
		'',
		JSON.stringify({ ...snapshot, exportedAt: 'invalid' }),
		'incomplete or invalid',
	],
	['', ' '.repeat(5 * 1024 * 1024 + 1), 'exceeds 5 MB'],
	[
		'',
		JSON.stringify({ ...snapshot, exportedAt: '1970-01-01T00:00:06Z' }),
		'ahead of this PC',
	],
	[
		'',
		JSON.stringify({ ...snapshot, exportedAt: '1969-12-31T23:59:49Z' }),
		'No fresh game update',
	],
] as const)('explains live export failures: case %#', ([name, body, reason]) =>
	Effect.gen(function* () {
		const folder: InventoryFolder = {
			name: 'export',
			getFileHandle: async () => {
				if (name) throw new DOMException('test failure', name)
				return { getFile: async () => new File([body], 'inventory-live.json') }
			},
		}
		const error = yield* readLiveInventory(
			{ kind: 'folder', folder },
			game.id
		).pipe(Effect.flip)
		expect(error).toContain(reason)
	})
)

it.effect(
	'reads the newest snapshot the game link pushes, and sends commands',
	() =>
		Effect.gen(function* () {
			/** A browser WebSocket the test opens, feeds and closes by hand. */
			class FakeSocket extends EventTarget {
				readyState = 0
				sent: Array<string> = []
				closed: Array<number | undefined> = []
				url: string
				constructor(url: string) {
					super()
					this.url = url
					sockets.push(this)
				}
				send(text: string) {
					this.sent.push(text)
				}
				close(code?: number) {
					this.closed.push(code)
					this.end()
				}
				open() {
					this.readyState = 1
					this.dispatchEvent(new Event('open'))
				}
				receive(value: unknown) {
					this.dispatchEvent(
						new MessageEvent('message', { data: JSON.stringify(value) })
					)
				}
				end() {
					this.readyState = 3
					this.dispatchEvent(Object.assign(new Event('close'), { code: 1006 }))
				}
			}
			const sockets: Array<FakeSocket> = []
			vi.stubGlobal('WebSocket', FakeSocket)
			// Lets the link's fiber handle what the socket just did.
			const settle = Effect.promise(
				() => new Promise((resolve) => setTimeout(resolve, 0))
			)
			const read = readLiveInventory({ kind: 'link' }, game.id).pipe(
				Effect.flip
			)
			expect(yield* read).toContain('Cannot reach the game')
			yield* settle
			expect(sockets.map((socket) => socket.url)).toEqual([
				'ws://127.0.0.1:43190/v1/link',
			])
			const game1 = sockets[0]!
			game1.open()
			yield* settle
			// Commands before the game answers are dropped, not queued for a stale game.
			yield* sendGameLink('sync')
			game1.receive({ link: 'hello', version: '0.2.0' })
			yield* settle
			expect(yield* read).toContain('Waiting for its first update')
			// An older inventory mod leaves its missing setting out; a bad value is not a snapshot or settings.
			expect(yield* gameLinkSettings).toBeNull()
			game1.receive({ link: 'settings', radius: 25, showHud: true })
			game1.receive({ link: 'settings', radius: 0, showHud: true })
			yield* settle
			expect(yield* gameLinkSettings).toEqual({ radius: 25, showHud: true })
			expect(yield* read).toContain('Waiting for its first update')
			const live = {
				...snapshot,
				live: { session: 'world-a:load-1', sequence: 4, transport: 'link' },
			}
			game1.receive({ ...live, live: { ...live.live, sequence: 3 } })
			game1.receive(live)
			yield* settle
			const result = yield* readLiveInventory({ kind: 'link' }, game.id)
			expect(result.live?.sequence).toBe(4)
			game1.receive({ ...live, live: { ...live.live, transport: 'folder' } })
			yield* settle
			expect(yield* read).toContain('different connection method')
			yield* sendGameLink('altar nearby')
			expect(game1.sent).toEqual(['altar nearby'])
			game1.receive({
				link: 'settings',
				radius: 40,
				liveInterval: 5,
				friendBackpacks: true,
				showHud: false,
				hudPlace: 'bottom left',
			})
			yield* settle
			expect(yield* gameLinkSettings).toEqual({
				radius: 40,
				liveInterval: 5,
				friendBackpacks: true,
				showHud: false,
				hudPlace: 'bottom left',
			})
			// A game that closes is reopened by the next read.
			game1.end()
			yield* settle
			expect(yield* gameLinkSettings).toBeNull()
			expect(yield* read).toContain('Cannot reach the game')
			yield* settle
			expect(sockets).toHaveLength(2)
			// Closing the link closes the socket normally.
			sockets[1]!.open()
			yield* settle
			yield* closeGameLink
			expect(sockets[1]!.closed).toEqual([1000])
		})
)

layer(uiLayer(saved, '/enshrouded'), { buildPerTest: true })(
	'Altar-wide live inventory',
	(it) => {
		it.effect(
			'resumes newer mod reloads in the same world and base without losing backpack preferences',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						base: { id: baseId('main-altar'), name: 'Main altar' },
						live: {
							session: '2a6987588ee01d23-1:1:10:folder:1:source:3',
							sequence: 204,
						},
						containers: snapshot.containers.slice(0, 2),
					}
					let disabled = false
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File(
										[JSON.stringify(disabled ? { disabled: true } : current)],
										'inventory-live.json'
									),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* follow(p, link('Inventory'))
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* details(p)
					const backpack = HtmlLocator.role('checkbox', {
						name: 'Include backpack',
					})
					yield* p.change(backpack, { checked: false })
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(7)
					// A reload may first publish a tombstone, then reset both sequence and source generation.
					const complete = current
					disabled = true
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					disabled = false
					for (const [generation, sequence, qty] of [
						[12, 0, 13],
						[12, 1, 17],
						[13, 1, 5],
					] as const) {
						current = {
							...complete,
							exportedAt: DateTime.formatIso(yield* DateTime.now),
							live: {
								session: `2a6987588ee01d23-1:1:${generation}:folder:1:source:1`,
								sequence,
							},
							containers: [
								snapshot.containers[0]!,
								{
									id: containerId('replacement'),
									name: 'Replacement chest',
									kind: 'chest',
									items: [{ id: exportItemId('Ore'), name: 'Ore', qty }],
								},
							],
						}
						yield* TestClock.adjust('2 seconds')
						yield* p.expect(Locator.text('Live sync connected')).toExist()
						expect(
							registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
						).toBe(qty)
						yield* p.expect(backpack).toBeChecked(false)
					}
					// A late file from an earlier reload must not roll back the accepted inventory.
					current = { ...complete, exportedAt: '1970-01-01T00:00:08Z' }
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Reconnect required.')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(5)
				})
		)

		it.effect.each([
			[
				'different process',
				'different-process:1:12:folder:1:source:1',
				'main-altar',
			],
			[
				'different world',
				'2a6987588ee01d23-1:2:12:folder:1:source:1',
				'main-altar',
			],
			[
				'different base',
				'2a6987588ee01d23-1:1:12:folder:1:source:1',
				'other-altar',
			],
			[
				'different transport',
				'2a6987588ee01d23-1:1:12:api:1:source:1',
				'main-altar',
			],
			[
				'source change without reload',
				'2a6987588ee01d23-1:1:10:folder:1:source:4',
				'main-altar',
			],
			[
				'older reload',
				'2a6987588ee01d23-1:1:9:folder:1:source:1',
				'main-altar',
			],
			['unknown session format', 'world-a:load-2', 'main-altar'],
			[
				'unsafe reload counter',
				'2a6987588ee01d23-1:1:9007199254740992:folder:1:source:1',
				'main-altar',
			],
		] as const)('requires reconnecting for %s', ([, session, base]) =>
			Effect.gen(function* () {
				const registry = yield* AtomRegistry.AtomRegistry
				let current: InventorySnapshot = {
					...snapshot,
					base: { id: baseId('main-altar'), name: 'Main altar' },
					live: {
						session: '2a6987588ee01d23-1:1:10:folder:1:source:3',
						sequence: 1,
					},
				}
				vi.stubGlobal(
					'showDirectoryPicker',
					async (): Promise<InventoryFolder> => ({
						name: 'export',
						getFileHandle: async () => ({
							getFile: async () =>
								new File([JSON.stringify(current)], 'inventory-live.json'),
						}),
					})
				)
				const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
				yield* follow(p, link('Inventory'))
				yield* p.click(button('Set up live sync'))
				// The game link is the default; these tests read a folder.
				yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
				yield* p.click(button('Choose export folder'))
				yield* p.click(button('OK'))
				current = {
					...current,
					base: { id: baseId(base), name: 'Altar' },
					live: { session, sequence: 0 },
					containers: [],
				}
				yield* TestClock.adjust('2 seconds')
				yield* p.expect(Locator.text('Reconnect required.')).toExist()
				expect(
					registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
				).toBe(109)
			})
		)

		it.effect.each(['base', 'radius'])(
			'automatically follows current %s storage and keeps the backpack optional without accepting changed sources',
			(mode) =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						...(mode === 'base'
							? { base: { id: baseId('main-altar'), name: 'Main altar base' } }
							: {}),
						containers: snapshot.containers.slice(0, 2),
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p
						.expect(
							HtmlLocator.role('checkbox', { name: 'Include Base chest' })
						)
						.toBeAbsent()
					yield* p.expect(button('Match items')).toBeAbsent()
					expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
					yield* p.click(button('OK'))
					yield* details(p)
					yield* p.change(
						HtmlLocator.role('checkbox', { name: 'Include backpack' }),
						{ checked: false }
					)
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(7)
					const station: InventorySnapshot['containers'][number] = {
						id: containerId('new-smelter'),
						name: 'New smelter',
						kind: 'workstation',
						items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 13 }],
						workstation: { state: 'running' },
					}
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: [...snapshot.containers, station],
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(120)
					yield* details(p)
					yield* p.expect(Locator.text('New smelter')).toExist()
					// Missing storage leaves the totals instead of freezing the entire connection.
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: snapshot.containers,
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(107)
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					yield* p.expect(Locator.text('New smelter')).toBeAbsent()
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 4 },
						containers: [
							...snapshot.containers.map((c) =>
								c.id === 'chest'
									? {
											...c,
											id: containerId('replacement-chest'),
											items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 3 }],
										}
									: c
							),
							station,
						],
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(116)
					yield* p.expect(Locator.text('New smelter')).toExist()
					// Even a malformed producer retaining its session cannot silently switch bases.
					current = {
						...current,
						base: { id: baseId('other-altar'), name: 'Other base' },
						live: { session: 'world-a:load-1', sequence: 5 },
						containers: [],
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(116)
					yield* p.expect(Locator.text('The inventory base changed')).toExist()
				})
		)

		it.effect.each(['empty', 'unmapped'])(
			'connects to an %s export and clears absent items without pausing',
			(kind) =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						containers:
							kind === 'empty'
								? []
								: [
										{
											id: containerId('unknown-chest'),
											name: 'Unknown chest',
											kind: 'chest',
											items: [
												{
													id: exportItemId('unknown-item'),
													name: 'Unknown item',
													qty: 17,
												},
											],
										},
									],
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* follow(p, link('Inventory'))
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						'progress:flame:3': 1,
					})
					current = {
						...snapshot,
						live: { session: 'world-a:load-1', sequence: 2 },
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(109)
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: [],
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						'progress:flame:3': 1,
					})
				})
		)
	}
)

layer(uiLayer(saved, '/enshrouded'), { buildPerTest: true })(
	'Live inventory with settings',
	(it) => {
		it.effect.each(['solo', 'room'])(
			'keeps %s polling and ownership across settings and plan tabs',
			(mode) =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					const router = yield* Router.Router
					if (mode === 'room') {
						registry.set(roomState(game.id), {
							...emptyRoom,
							id: asRoomId('a'.repeat(32)),
							status: 'connected',
							inventory: saved.inventory,
						})
						registry.set(roomLiveSync(game.id), (active) =>
							Effect.sync(() => {
								registry.set(roomState(game.id), {
									...registry.get(roomState(game.id)),
									liveSync: active,
									hosting: active,
								})
								return null
							})
						)
						registry.set(roomWriter(game.id), (changes) => {
							const room = registry.get(roomState(game.id))
							registry.set(roomState(game.id), {
								...room,
								inventory: { ...room.inventory, ...changes },
							})
						})
					}
					let current: InventorySnapshot = {
						...snapshot,
						containers: snapshot.containers.slice(0, 1),
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(2)
					const url = router.location().url
					yield* p.click(button('Settings'))
					yield* p.click(
						HtmlLocator.role('combobox', { name: 'Workshop Production Speed' })
					)
					yield* p.click(HtmlLocator.role('option', { name: '150%' }))
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: current.containers.map((c) => ({
							...c,
							items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 4 }],
						})),
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(4)
					if (mode === 'room') {
						expect(registry.get(roomState(game.id)).hosting).toBe(true)
						expect(registry.get(roomState(game.id)).liveSync).toBe(true)
						expect(router.location().url).toBe(url)
					}
					yield* p.click(button('Close settings'))
					yield* p.click(button('New plan'))
					yield* p.expect(Locator.text('Nothing planned yet.')).toExist()
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: current.containers.map((c) => ({
							...c,
							items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 1 }],
						})),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(1)
					const changed = Locator.attr(
						'aria-description',
						'Plan changed after inventory update'
					)
					yield* p.expect(changed).toHaveText('Plan 1')
					yield* closeDetails(p)
					yield* p.click(HtmlLocator.role('tab', { name: 'Plan 1' }))
					yield* p.expect(changed).toBeAbsent()
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Helmet quantity' }))
						.toHaveValue('2')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(1)
					if (mode === 'room') {
						expect(registry.get(roomState(game.id)).hosting).toBe(true)
						expect(registry.get(localPlans(game.id))).toEqual(
							splitPlan(saved)[1]
						)
					}
				})
		)
	}
)

layer(uiLayer(saved, '/enshrouded'), { buildPerTest: true })(
	'Live inventory',
	(it) => {
		it.effect.each(['folder', 'api'] as const)(
			'syncs %s flame progress at connection and on later polls without changing altar progress',
			(transport) =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					registry.set(localPlans(game.id), {
						...saved,
						inventory: { ...saved.inventory, 'progress:altar:2': 1 },
					})
					let current: InventorySnapshot = {
						...snapshot,
						live: { session: 'world-a:load-1', sequence: 1, transport },
						diagnostics: { serverProgress: { '1024': { level: 9 } } },
					}
					vi.stubGlobal(
						'fetch',
						async () =>
							new Response(JSON.stringify(current), {
								headers: { 'Content-Type': 'application/json' },
							})
					)
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute)).pipe(
						Effect.provide(
							GetGame.toLayer(() =>
								Effect.succeed({
									...game,
									recipes: [
										...game.recipes,
										...[3, 4, 9, 10].map((level) => ({
											id: recipeId(`flame-${level}`),
											output: {
												item: itemId(`progress:flame:${level}`),
												qty: 1,
											},
											inputs: [],
											stations: [],
										})),
									],
								})
							)
						)
					)
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					if (transport === 'api') {
						yield* p.click(HtmlLocator.role('radio', { name: 'Companion API' }))
						yield* p.type(
							HtmlLocator.label('Pairing token'),
							'test-pairing-token'
						)
						yield* p.click(button('Connect to companion'))
					} else {
						yield* p.click(button('Choose export folder'))
					}
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[
							itemId('progress:flame:9')
						]
					).toBeUndefined()
					yield* p.click(button('OK'))
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Ore: 109,
						'progress:flame:3': 1,
						'progress:flame:4': 1,
						'progress:flame:9': 1,
						'progress:altar:2': 1,
					})
					current = {
						...current,
						exportedAt: '1970-01-01T00:00:02Z',
						live: { session: 'world-a:load-1', sequence: 2, transport },
						diagnostics: { serverProgress: { '1024': { level: 4 } } },
					}
					yield* TestClock.adjust('2 seconds')
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Ore: 109,
						'progress:flame:3': 1,
						'progress:flame:4': 1,
						'progress:altar:2': 1,
					})
					current = {
						...current,
						exportedAt: '1970-01-01T00:00:04Z',
						live: { session: 'world-a:load-1', sequence: 3, transport },
						diagnostics: { serverProgress: {} },
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[
							itemId('progress:flame:4')
						]
					).toBe(1)
				})
		)

		it.effect(
			'distinguishes owned storage from accessible stock on graph and steps, then clears on collection',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						containers: [
							{
								id: containerId('bag'),
								name: 'Host bag',
								kind: 'backpack',
								items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 2 }],
							},
							{
								id: containerId('normal'),
								name: 'Normal chest',
								kind: 'chest',
								craftingAccessible: false,
								items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 3 }],
							},
							{
								id: containerId('magic'),
								name: 'Magic chest',
								kind: 'chest',
								craftingAccessible: true,
								items: [],
							},
							{
								id: containerId('station'),
								name: 'Base smelter',
								kind: 'workstation',
								workstation: {
									state: 'running',
									recipeId: engineRecipeId('12345'),
								},
								items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 3 }],
							},
						],
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(8)
					const graphHelmet = button(/^Helmet,.*Collect from storage/)
					yield* p.expect(graphHelmet).toExist()
					yield* p
						.expect(button(/^Bars,.*Crafting.*Collect from storage/))
						.toExist()
					yield* p.keydown(graphHelmet, 'Enter')
					yield* p
						.expect(
							Locator.text('6 Bars from Normal chest (3), Base smelter (3)')
						)
						.toExist()
					yield* p.click(button('Close'))
					yield* closeDetails(p)
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					const helmetNotice = HtmlLocator.role('note', {
						name: 'Helmet collection needed',
					})
					yield* p.expect(helmetNotice).toExist()
					yield* p
						.expect(
							HtmlLocator.role('note', { name: 'Bars collection needed' })
						)
						.toExist()
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: current.containers.filter((c) => c.id !== 'normal'),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(5)
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: [
							{
								id: containerId('bag'),
								name: 'Host bag',
								kind: 'backpack',
								items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 3 }],
							},
							{
								id: containerId('normal'),
								name: 'Normal chest',
								kind: 'chest',
								craftingAccessible: false,
								items: [],
							},
							{
								id: containerId('magic'),
								name: 'Magic chest',
								kind: 'chest',
								craftingAccessible: true,
								items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 5 }],
							},
							{
								id: containerId('station'),
								name: 'Base smelter',
								kind: 'workstation',
								workstation: {
									state: 'running',
									recipeId: engineRecipeId('12345'),
								},
								items: [],
							},
						],
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(helmetNotice).toBeAbsent()
					yield* p
						.expect(
							HtmlLocator.role('note', { name: 'Bars collection needed' })
						)
						.toBeAbsent()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(8)
					// One below the boundary must not claim collecting existing stock is sufficient.
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 4 },
						containers: current.containers.map((c) =>
							c.id === 'magic'
								? {
										...c,
										craftingAccessible: false,
										items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 4 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(helmetNotice).toBeAbsent()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(7)
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					yield* p.click(button('Disconnect live sync'))
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* p.expect(helmetNotice).toBeAbsent()
				})
		)

		it.effect(
			'syncs selected workstation storage and production states without inventing output',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						containers: [
							...snapshot.containers.slice(0, 1),
							{
								id: containerId('station'),
								name: 'Base smelter',
								kind: 'workstation',
								items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 3 }],
								workstation: {
									state: 'running',
									recipeId: engineRecipeId('12345'),
								},
							},
							{
								id: containerId('unrelated'),
								name: 'Carpentry station',
								kind: 'workstation',
								items: [{ id: exportItemId('Wood'), name: 'Wood', qty: 7 }],
								workstation: {
									state: 'running',
									recipeId: engineRecipeId('98765'),
								},
							},
							{
								id: containerId('unknown'),
								name: 'Unknown station',
								kind: 'workstation',
								items: [],
								workstation: {
									state: 'running',
									recipeId: engineRecipeId('45678'),
								},
							},
							{
								id: containerId('backup'),
								name: 'Backup smelter',
								kind: 'workstation',
								items: [],
								workstation: {
									state: 'paused',
									recipeId: engineRecipeId('12345'),
								},
							},
						],
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* details(p)
					yield* p
						.expect(Locator.text('Crafting Bars · In this plan'))
						.toExist()
					yield* details(p)
					yield* p
						.expect(Locator.text('Crafting Barstool · Not in this plan'))
						.toExist()
					yield* p
						.expect(Locator.text('Crafting · Unknown recipe 45678'))
						.toExist()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Ore: 2,
						Bars: 3,
						Wood: 7,
						'progress:flame:3': 1,
					})
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* p.expect(Locator.text('· 3 crafting')).toExist()
					const barsCard = button(/^Bars, 8 needed/)
					yield* p
						.expect(barsCard)
						.toHaveAccessibleName(
							'Bars, 8 needed. Craft 1× · Smelter. Crafting'
						)
					yield* p
						.expect(
							HtmlLocator.role('group', { name: 'Bars workstation activity' })
						)
						.toExist()
					yield* p.keydown(barsCard, 'Enter')
					yield* p.expect(Locator.text('Crafting at Base smelter')).toExist()
					yield* p.expect(Locator.text('Paused at Backup smelter')).toExist()
					yield* p.click(button(/^Close$/))
					yield* p
						.expect(
							HtmlLocator.role('group', {
								name: 'Barstool workstation activity',
							})
						)
						.toBeAbsent()
					yield* closeDetails(p)
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* p.expect(Locator.text('Crafting at Base smelter')).toExist()
					yield* p.expect(Locator.text('Progress unknown')).toBeAbsent()
					yield* p.expect(Locator.text('Paused at Backup smelter')).toExist()
					yield* p
						.expect(
							HtmlLocator.role('group', { name: 'Bars workstation activity' })
						)
						.toExist()
					const livePlan = registry.get(SavedPlans.family(game.id))
					registry.set(SavedPlans.family(game.id), {
						...livePlan,
						targets: [{ item: itemId('Barstool'), qty: 1 }],
					})
					yield* p
						.expect(Locator.text('Crafting at Carpentry station'))
						.toExist()
					yield* p.expect(Locator.text('Crafting ≈3')).toExist()
					yield* p.expect(Locator.text('Barstool: in progress')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[
							itemId('Barstool')
						]
					).toBeUndefined()
					yield* p.expect(Locator.text('Crafting at Base smelter')).toBeAbsent()
					registry.set(SavedPlans.family(game.id), {
						...livePlan,
						recipeChoice: { Bars: 'bars-furnace' },
					})
					yield* p.expect(Locator.text('Crafting at Base smelter')).toExist()
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: current.containers.map((c) =>
							c.id === 'station'
								? {
										...c,
										workstation: {
											state: 'paused',
											recipeId: engineRecipeId('12345'),
										},
									}
								: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Paused at Base smelter')).toExist()
					yield* p.expect(Locator.text('Progress unknown')).toBeAbsent()
					yield* p.expect(Locator.text('Crafting at Base smelter')).toBeAbsent()
					const good = current
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: current.containers.filter((c) => c.id !== 'station'),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Paused at Base smelter')).toBeAbsent()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(undefined)
					current = {
						...good,
						live: { session: 'world-a:load-1', sequence: 4 },
						containers: good.containers.map((c) =>
							c.id === 'station'
								? {
										...c,
										workstation: { state: 'output-full' },
										items: [{ id: exportItemId('Bars'), name: 'Bars', qty: 8 }],
									}
								: c.id === 'backup'
									? { ...c, workstation: { state: 'idle' } }
									: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('· 2 crafting')).toExist()
					yield* p
						.expect(
							HtmlLocator.role('group', { name: 'Bars workstation activity' })
						)
						.toBeAbsent()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(8)
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					yield* p.expect(Locator.text('Output full')).toExist()
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 5 },
						containers: current.containers.filter((c) => c.id !== 'station'),
					}
					yield* TestClock.adjust('2 seconds')
					yield* details(p)
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					yield* p
						.expect(Locator.text('Base smelter', { exact: true }))
						.toBeAbsent()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Bars')]
					).toBe(undefined)
					current = {
						...good,
						live: { session: 'world-a:load-1', sequence: 6 },
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Paused Bars · In this plan')).toExist()
					yield* details(p)
					yield* p.click(button('Disconnect live sync'))
					yield* p.expect(Locator.text('Selected workstations')).toBeAbsent()
					yield* p
						.expect(
							HtmlLocator.role('group', { name: 'Bars workstation activity' })
						)
						.toBeAbsent()
				})
		)

		it.effect(
			'shares game counts, hosts again after the room reconnects, and unlocks on unmount',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					registry.set(roomState(game.id), {
						...emptyRoom,
						id: asRoomId('a'.repeat(32)),
						status: 'connected',
						inventory: { [itemId('Ore')]: 23 },
					})
					registry.set(roomLiveSync(game.id), (active) =>
						Effect.sync(() => {
							registry.set(roomState(game.id), {
								...registry.get(roomState(game.id)),
								liveSync: active,
								hosting: active,
								inventorySync: null,
							})
							return null
						})
					)
					registry.set(
						roomWriter(game.id),
						(changes, _source, inventorySync) => {
							const room = registry.get(roomState(game.id))
							registry.set(roomState(game.id), {
								...room,
								inventory: { ...room.inventory, ...changes },
								inventorySync: inventorySync ?? room.inventorySync,
							})
						}
					)
					let current: InventorySnapshot = {
						...snapshot,
						containers: [
							...snapshot.containers.slice(0, 2),
							{
								id: containerId('station'),
								name: 'Base smelter',
								kind: 'workstation',
								items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 4 }],
								workstation: {
									state: 'running',
									recipeId: engineRecipeId('12345'),
								},
							},
						],
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const scope = yield* Scope.make()
					yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute)).pipe(
						Scope.provide(scope)
					)
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(13)
					yield* details(p)
					yield* p
						.expect(Locator.text('Crafting Bars · In this plan'))
						.toExist()
					expect(
						registry.get(roomState(game.id)).inventorySync?.stations[0]?.state
					).toBe('running')
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: current.containers.map((c) =>
							c.kind === 'workstation'
								? {
										...c,
										workstation: {
											state: 'paused',
											recipeId: engineRecipeId('12345'),
										},
									}
								: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(13)
					expect(
						registry.get(roomState(game.id)).inventorySync?.stations[0]?.state
					).toBe('paused')
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toBeDisabled()
					expect(registry.get(localPlans(game.id))).toEqual(splitPlan(saved)[1])
					const backpack = HtmlLocator.role('checkbox', {
						name: 'Include backpack',
					})
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: current.containers.map((c) =>
							c.kind === 'backpack'
								? {
										...c,
										items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 5 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(16)
					yield* details(p)
					yield* p.change(backpack, { checked: false })
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(11)
					expect(registry.get(localPlans(game.id))).toEqual(splitPlan(saved)[1])
					const complete = current
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 4 },
						containers: current.containers.filter(
							(c) => c.kind !== 'workstation'
						),
					}
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(7)
					expect(registry.get(roomState(game.id)).inventorySync?.paused).toBe(
						false
					)
					expect(
						registry.get(roomState(game.id)).inventorySync?.stations
					).toEqual([])
					current = complete
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						status: 'disconnected',
						hosting: false,
					})
					yield* details(p)
					yield* p.expect(Locator.text('Room disconnected.')).toExist()
					yield* p
						.expect(Locator.text('Live sync resumes when the room reconnects.'))
						.toExist()
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(7)
					current = {
						...complete,
						exportedAt: DateTime.formatIso(yield* DateTime.now),
						live: { session: 'world-a:load-1', sequence: 5 },
					}
					// The server released the lock when the socket closed.
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						status: 'connected',
						liveSync: false,
						inventorySync: null,
					})
					yield* TestClock.adjust('2 seconds')
					expect(registry.get(roomState(game.id)).hosting).toBe(true)
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(11)
					yield* p.expect(button('Disconnect live sync')).toExist()
					yield* Scope.close(scope, Exit.void)
					expect(registry.get(roomState(game.id)).liveSync).toBe(false)
					expect(
						registry.get(roomState(game.id)).inventory[itemId('Ore')]
					).toBe(11)
					const next = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(next)
					yield* follow(next, link('Inventory'))
					yield* closeDetails(next)
					yield* next.expect(button('Import inventory')).toBeDisabled(false)
					yield* closeDetails(next)
					yield* next.expect(button('Set up live sync')).toBeDisabled(false)
				})
		)

		it.effect(
			'shares all live observations and locks inventory for a non-host room member',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					registry.set(roomState(game.id), {
						...emptyRoom,
						id: asRoomId('a'.repeat(32)),
						status: 'connected',
						inventory: { [itemId('Ore')]: 23 },
						liveSync: true,
						inventorySync: {
							...emptyInventorySync,
							stations: [
								{
									id: containerId('smelter'),
									name: 'Shared smelter',
									state: 'running',
									recipeId: engineRecipeId('12345'),
								},
							],
							paused: false,
						},
					})
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* p
						.expect(
							HtmlLocator.role('group', { name: 'Bars workstation activity' })
						)
						.toExist()
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore owned' }))
						.toBeDisabled()
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* p
						.expect(Locator.text('A room member is hosting live sync.'))
						.toExist()
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toBeDisabled()
					yield* closeDetails(p)
					yield* p.expect(button('Clear inventory')).toBeDisabled()
					yield* closeDetails(p)
					yield* p.expect(button('Import inventory')).toBeDisabled()
					yield* closeDetails(p)
					yield* p.expect(button('Set up live sync')).toBeDisabled()
					yield* details(p)
					yield* p.expect(button('Disconnect live sync')).toBeAbsent()
					yield* details(p)
					yield* p.expect(Locator.text('Shared smelter')).toExist()
					yield* details(p)
					yield* p
						.expect(Locator.text('Crafting Bars · In this plan'))
						.toExist()
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* closeDetails(p)
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* closeDetails(p)
					yield* p.expect(button('Record Bars')).toBeDisabled()
					const status = registry.get(roomState(game.id)).inventorySync
					if (!status) throw new Error('Expected shared workstations')
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						inventorySync: {
							...status,
							access: {
								Ore: {
									accessible: 0,
									stored: [{ name: 'Shared chest', qty: 23 }],
								},
							},
						},
					})
					yield* p
						.expect(Locator.text('6 Ore from Shared chest (23)'))
						.toExist()
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						inventorySync: {
							...status,
							access: { Ore: { accessible: 23, stored: [] } },
						},
					})
					yield* p
						.expect(
							HtmlLocator.role('note', { name: 'Bars collection needed' })
						)
						.toBeAbsent()
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						inventorySync: {
							...status,
							paused: true,
							error: 'The host cannot read its export folder.',
						},
					})
					yield* p
						.expect(Locator.text('Sync paused · Last known craft'))
						.toExist()
					yield* p
						.expect(Locator.text('The host cannot read its export folder.'))
						.toExist()
					yield* closeDetails(p)
					yield* follow(p, link(/^Inventory, /))
					yield* details(p)
					yield* p
						.expect(Locator.text('The room host manages this connection.'))
						.toExist()
					yield* details(p)
					yield* p
						.expect(Locator.text('Retrying automatically.', { exact: true }))
						.toBeAbsent()
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						inventorySync: {
							...emptyInventorySync,
							stations: [
								{
									id: containerId('smelter'),
									name: 'Shared smelter',
									state: 'output-full',
								},
							],
							paused: false,
						},
					})
					yield* p
						.expect(
							HtmlLocator.role('group', { name: 'Bars workstation activity' })
						)
						.toBeAbsent()
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					yield* p.expect(Locator.text('Output full')).toExist()
					registry.set(roomState(game.id), {
						...registry.get(roomState(game.id)),
						liveSync: false,
						inventorySync: null,
					})
					yield* details(p)
					yield* p.expect(Locator.text('Shared smelter')).toBeAbsent()
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* closeDetails(p)
					yield* p.expect(button('Record Bars')).toBeDisabled(false)
				})
		)

		it.effect(
			'follows the advertised interval, accepts slow heartbeats, and adapts live without reconnecting',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						containers: snapshot.containers.slice(0, 2),
						live: {
							session: 'world-a:load-1',
							sequence: 1,
							intervalSeconds: 60,
						},
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					current = {
						...current,
						live: {
							session: 'world-a:load-1',
							sequence: 2,
							intervalSeconds: 60,
						},
						containers: current.containers.map((c) =>
							c.kind === 'backpack'
								? {
										...c,
										items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 3 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('59 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(9)
					yield* TestClock.adjust('1 second')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(10)
					yield* TestClock.adjust('59 seconds')
					current = {
						...current,
						exportedAt: '1970-01-01T00:01:59Z',
						live: {
							session: 'world-a:load-1',
							sequence: 3,
							intervalSeconds: 1,
						},
						containers: current.containers.map((c) =>
							c.kind === 'backpack'
								? {
										...c,
										items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 4 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('1 second')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(11)
					current = {
						...current,
						exportedAt: '1970-01-01T00:02:00Z',
						live: {
							session: 'world-a:load-1',
							sequence: 4,
							intervalSeconds: 1,
						},
						containers: current.containers.map((c) =>
							c.kind === 'backpack'
								? {
										...c,
										items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 5 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('1 second')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(12)
					yield* TestClock.adjust('10 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(12)
				})
		)

		it.effect(
			'pairs with the companion, polls without folder access, and retains counts across API outages',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let status = 401
					let current: InventorySnapshot = {
						...snapshot,
						live: {
							session: 'world-a:load-1',
							sequence: 1,
							transport: 'folder',
						},
					}
					let hanging = false
					vi.stubGlobal('showDirectoryPicker', undefined)
					vi.stubGlobal(
						'fetch',
						async (url: string | URL, options: RequestInit) => {
							expect(String(url)).toBe('http://127.0.0.1:43189/v1/inventory')
							expect(new Headers(options.headers).get('Authorization')).toBe(
								'Bearer test-pairing-token'
							)
							expect([...new Headers(options.headers).keys()]).toEqual([
								'authorization',
							])
							expect(options.credentials).toBe('omit')
							expect(options.redirect).toBe('error')
							if (hanging) return new Promise<Response>(() => {})
							return new Response(
								status === 200 ? JSON.stringify(current) : null,
								{
									status,
									headers: {
										'Content-Type': 'application/json; charset=utf-8',
									},
								}
							)
						}
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(HtmlLocator.role('radio', { name: 'Companion API' }))
					yield* p.type(
						HtmlLocator.label('Pairing token'),
						'test-pairing-token'
					)
					yield* p.click(button('Connect to companion'))
					yield* p
						.expect(HtmlLocator.role('alert'))
						.toHaveText(/Pairing token rejected/)
					expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
					status = 200
					yield* p.click(button('Connect to companion'))
					yield* p
						.expect(HtmlLocator.role('alert'))
						.toHaveText(/different connection method/)
					expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
					current = {
						...snapshot,
						live: { session: 'world-a:load-1', sequence: 1, transport: 'api' },
						containers: snapshot.containers.slice(0, 2),
					}
					yield* p.click(button('Connect to companion'))
					yield* p.click(button('OK'))
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('9')
					yield* closeDetails(p)
					yield* p.expect(button('Clear inventory')).toBeDisabled()
					yield* closeDetails(p)
					yield* p.expect(button('Import inventory')).toBeDisabled()
					yield* details(p)
					yield* p.change(
						HtmlLocator.role('checkbox', { name: 'Include backpack' }),
						{ checked: false }
					)
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('7')
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					status = 503
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(7)
					status = 200
					current = {
						...snapshot,
						exportedAt: '1970-01-01T00:00:04Z',
						live: { session: 'world-a:load-1', sequence: 2, transport: 'api' },
						containers: current.containers.map((c) =>
							c.id === 'chest'
								? {
										...c,
										items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 3 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Ore: 3,
						'progress:flame:3': 1,
					})
					hanging = true
					yield* TestClock.adjust('7 seconds')
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* p
						.expect(
							Locator.text('The companion did not respond within five seconds.')
						)
						.toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(3)
					yield* closeDetails(p)
					yield* p.expect(button('Clear inventory')).toBeDisabled()
					yield* details(p)
					yield* p.click(button('Disconnect live sync'))
					yield* closeDetails(p)
					yield* p.expect(button('Clear inventory')).toBeDisabled(false)
					yield* closeDetails(p)
					yield* p.click(button('Clear inventory'))
					yield* p.click(button('Keep inventory'))
					current = { ...snapshot, exportedAt: '1970-01-01T00:00:06Z' }
					yield* TestClock.adjust('2 seconds')
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(3)
					expect(
						localStorage.getItem(`craft-planner:2:${game.id}`)
					).not.toContain('test-pairing-token')
				})
		)

		it.effect(
			'toggles backpack counts, follows disappearing containers, and stops on session changes',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						containers: snapshot.containers.slice(0, 2),
					}
					let malformed = false
					const folder: InventoryFolder = {
						name: 'export',
						getFileHandle: async () => ({
							getFile: async () =>
								new File(
									[malformed ? '{' : JSON.stringify(current)],
									'inventory-live.json'
								),
						}),
					}
					vi.stubGlobal('showDirectoryPicker', async () => folder)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
					yield* p.click(button('OK'))
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('9')
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toBeDisabled()
					expect(registry.get(SavedPlans.family(game.id))).toEqual({
						...saved,
						inventory: { Ore: 9, 'progress:flame:3': 1 },
					})
					const backpack = HtmlLocator.role('checkbox', {
						name: 'Include backpack',
					})
					yield* details(p)
					yield* p.expect(backpack).toBeChecked()
					yield* details(p)
					yield* p.change(backpack, { checked: false })
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('7')
					yield* details(p)
					yield* p.change(backpack, { checked: true })
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('9')
					yield* details(p)
					yield* p.change(backpack, { checked: false })
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('7')
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore owned' }))
						.toBeDisabled()
					yield* closeDetails(p)
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* closeDetails(p)
					yield* p.expect(button('Record Bars')).toBeDisabled()
					current = {
						...current,
						exportedAt: '1970-01-01T00:00:02Z',
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: current.containers.map((c) =>
							c.id === 'chest'
								? {
										...c,
										items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 3 }],
									}
								: c
						),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore owned' }))
						.toHaveValue('3')
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					yield* p.expect(backpack).toBeChecked(false)
					yield* details(p)
					yield* p.change(backpack, { checked: true })
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('5')
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					const good = current
					current = {
						...current,
						live: { session: 'world-a:load-1', sequence: 3 },
						containers: current.containers.filter((c) => c.id !== 'chest'),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(2)
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					yield* p.change(backpack, { checked: false })
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBeUndefined()
					yield* details(p)
					yield* p.change(backpack, { checked: true })
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					current = {
						...good,
						exportedAt: '1970-01-01T00:00:06Z',
						live: { session: 'world-a:load-1', sequence: 4 },
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					malformed = true
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					yield* p
						.expect(Locator.text('The live export is incomplete or invalid.'))
						.toExist()
					yield* closeDetails(p)
					yield* follow(p, link(/^Inventory, /))
					yield* details(p)
					yield* p.expect(Locator.text('Retrying automatically.')).toExist()
					yield* details(p)
					yield* p.expect(Locator.text('Last accepted update')).toExist()
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(5)
					malformed = false
					// Reading the same still-fresh heartbeat again must clear a transient pause.
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(5)
					malformed = true
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					malformed = false
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					current = {
						...good,
						exportedAt: '1970-01-01T00:00:10Z',
						live: { session: 'world-a:load-1', sequence: 5 },
						containers: good.containers.map((c) => ({ ...c, items: [] })),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						'progress:flame:3': 1,
					})
					current = {
						...snapshot,
						exportedAt: '1970-01-01T00:00:12Z',
						live: { session: 'world-b:load-1', sequence: 1 },
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.expect(Locator.text('The game session changed.')).toExist()
					yield* p.expect(Locator.text('Reconnect required.')).toExist()
					yield* details(p)
					yield* p
						.expect(Locator.inside(Locator.tag('details'), Locator.tag('li')))
						.toHaveCount(5)
					yield* details(p)
					yield* p
						.expect(Locator.text('Retrying automatically.', { exact: true }))
						.toBeAbsent()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						'progress:flame:3': 1,
					})
					yield* details(p)
					yield* p.click(button('Disconnect live sync'))
					yield* closeDetails(p)
					yield* p.expect(button('Import inventory')).toBeDisabled(false)
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* closeDetails(p)
					yield* p.expect(button('Record Bars')).toBeDisabled(false)
					yield* TestClock.adjust('2 seconds')
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						'progress:flame:3': 1,
					})
				})
		)

		it.effect(
			'times out a stalled folder read, retries, and ignores its late result',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current = snapshot
					let pending: Promise<File> | null = null
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									pending ??
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					const result = yield* Deferred.make<File>()
					pending = Effect.runPromise(Deferred.await(result))
					yield* TestClock.adjust('7 seconds')
					yield* p
						.expect(Locator.text('Reading the export folder timed out'))
						.toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(109)
					pending = null
					current = {
						...snapshot,
						exportedAt: '1970-01-01T00:00:07Z',
						live: { session: 'world-a:load-1', sequence: 2 },
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					yield* Deferred.succeed(
						result,
						new File(
							[JSON.stringify({ ...current, containers: [] })],
							'inventory-live.json'
						)
					)
					yield* Effect.yieldNow
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Ore')]
					).toBe(109)
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					const events = Locator.inside(
						Locator.tag('details'),
						Locator.tag('li')
					)
					yield* p.expect(events).toHaveCount(2)
					yield* details(p)
					yield* p
						.expect(
							Locator.inside(
								Locator.tag('details'),
								Locator.text('Live sync resumed.')
							)
						)
						.toExist()
					yield* details(p)
					yield* p
						.expect(
							Locator.inside(
								Locator.tag('details'),
								Locator.text('Reading the export folder timed out')
							)
						)
						.toExist()
				})
		)

		it.effect(
			'can toggle the backpack without bypassing backwards-sequence protection',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current: InventorySnapshot = {
						...snapshot,
						containers: snapshot.containers.slice(0, 2),
					}
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () =>
									new File([JSON.stringify(current)], 'inventory-live.json'),
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('OK'))
					const backpack = HtmlLocator.role('checkbox', {
						name: 'Include backpack',
					})
					yield* details(p)
					yield* p.change(backpack, { checked: false })
					yield* p.expect(backpack).toBeChecked(false)
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('7')
					yield* details(p)
					yield* p.change(backpack, { checked: true })
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Ore inventory' }))
						.toHaveValue('9')
					current = {
						...snapshot,
						live: { session: 'world-a:load-1', sequence: 0 },
					}
					yield* details(p)
					yield* p.change(backpack, { checked: false })
					yield* p
						.expect(Locator.text('The live export moved backwards.'))
						.toExist()
					yield* details(p)
					yield* p.expect(backpack).toBeDisabled()
					expect(registry.get(SavedPlans.family(game.id)).inventory).toEqual({
						Ore: 9,
						'progress:flame:3': 1,
					})
				})
		)

		it.effect(
			'waits for an explicit folder choice, reports denial and ignores selection after cancellation',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					vi.stubGlobal('showDirectoryPicker', async () => {
						throw new DOMException('denied', 'NotAllowedError')
					})
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.expect(HtmlLocator.role('alert')).toBeAbsent()
					yield* p.expect(button('Choose export folder')).toBeDisabled(false)
					yield* p.click(button('Choose export folder'))
					yield* p
						.expect(HtmlLocator.role('alert'))
						.toHaveText(/Folder access was not granted/)
					const pending = yield* Deferred.make<InventoryFolder>()
					vi.stubGlobal('showDirectoryPicker', () =>
						Effect.runPromise(Deferred.await(pending))
					)
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('Cancel live sync'))
					const now = yield* DateTime.now
					yield* Deferred.succeed(pending, {
						name: 'export',
						getFileHandle: async () => ({
							getFile: async () =>
								new File(
									[
										JSON.stringify({
											...snapshot,
											exportedAt: DateTime.formatIso(now),
										}),
									],
									'inventory-live.json'
								),
						}),
					})
					yield* p.expect(button('Details')).toBeAbsent()
					expect(registry.get(SavedPlans.family(game.id))).toEqual(saved)
				})
		)

		it.effect(
			'retains manual matches, freezes stale or unreadable files, and discards an in-flight read after disconnect',
			() =>
				Effect.gen(function* () {
					const registry = yield* AtomRegistry.AtomRegistry
					let current = snapshot
					let denied = false
					let pending: Promise<File> | null = null
					const entered = yield* Deferred.make<void>()
					vi.stubGlobal(
						'showDirectoryPicker',
						async (): Promise<InventoryFolder> => ({
							name: 'export',
							getFileHandle: async () => ({
								getFile: async () => {
									if (denied)
										throw new DOMException('denied', 'NotAllowedError')
									if (pending) {
										Effect.runSync(Deferred.succeed(entered, undefined))
										return pending
									}
									return new File(
										[JSON.stringify(current)],
										'inventory-live.json'
									)
								},
							}),
						})
					)
					const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
					yield* closeDetails(p)
					yield* p.click(HtmlLocator.role('tab', { name: /^Steps/ }))
					yield* closeDetails(p)
					yield* p.click(button('Record Bars'))
					yield* p.click(button(/^Record$/))
					yield* p.expect(button('Undo')).toExist()
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* closeDetails(p)
					yield* p.click(button('Set up live sync'))
					// The game link is the default; these tests read a folder.
					yield* p.click(HtmlLocator.role('radio', { name: 'Export folder' }))
					yield* p.click(button('Choose export folder'))
					yield* p.click(button('Item matches (optional)'))
					yield* p.click(button('Adjust item matches'))
					yield* p.type(
						HtmlLocator.role('combobox', { name: 'Match Ore' }),
						'Wood'
					)
					yield* p.click(HtmlLocator.role('option', { name: /^Wood$/ }))
					yield* p.click(button('OK'))
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Wood inventory' }))
						.toHaveValue('109')
					yield* closeDetails(p)
					yield* follow(p, link('Planner'))
					yield* p.expect(button('Undo')).toBeAbsent()
					yield* TestClock.adjust('12 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Wood')]
					).toBe(109)
					const now = yield* DateTime.now
					current = {
						...snapshot,
						exportedAt: DateTime.formatIso(now),
						live: { session: 'world-a:load-1', sequence: 2 },
						containers: snapshot.containers.map((c) => ({
							...c,
							items: [{ id: exportItemId('Ore'), name: 'Ore', qty: 1 }],
						})),
					}
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync connected')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Wood')]
					).toBe(3)
					denied = true
					yield* TestClock.adjust('2 seconds')
					yield* p.expect(Locator.text('Live sync paused')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Wood')]
					).toBe(3)
					denied = false
					const result = yield* Deferred.make<File>()
					pending = Effect.runPromise(Deferred.await(result))
					yield* TestClock.adjust('2 seconds')
					yield* Deferred.await(entered)
					yield* closeDetails(p)
					yield* follow(p, link('Inventory'))
					yield* details(p)
					yield* p.click(button('Disconnect live sync'))
					yield* Deferred.succeed(
						result,
						new File([JSON.stringify(snapshot)], 'inventory-live.json')
					)
					yield* closeDetails(p)
					yield* p.expect(button('Set up live sync')).toExist()
					expect(
						registry.get(SavedPlans.family(game.id)).inventory[itemId('Wood')]
					).toBe(3)
					yield* p
						.expect(HtmlLocator.role('spinbutton', { name: 'Wood inventory' }))
						.toBeDisabled(false)
				})
		)
	}
)
