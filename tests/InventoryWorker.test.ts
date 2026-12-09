import { expect, it } from '@effect/vitest'
import { Effect, Schema } from 'effect'

import { readInventoryFile } from '../src/domain/inventory.ts'
import { InventoryRpc } from '../src/workers/inventory-rpc.ts'
import { asGameId, containerId, exportItemId } from './ids.ts'

const snapshot = {
	version: 1,
	game: 'enshrouded',
	exportedAt: '2026-12-07T12:00:00Z',
	language: 'en_us',
	radius: 100,
	containers: [
		{
			id: containerId('chest'),
			name: 'Chest',
			kind: 'chest',
			items: [{ id: exportItemId('ore'), name: 'Ore', qty: 17 }],
		},
	],
}

it.effect(
	'sends the file through the worker RPC codec without reading it on the caller',
	() =>
		Effect.gen(function* () {
			const file = new File([JSON.stringify(snapshot)], 'inventory.json')
			file.text = file.arrayBuffer = () => {
				throw new Error('The main thread must not read the file')
			}
			const rpc = InventoryRpc.requests.get('ReadInventory')
			if (!rpc) throw new Error('Missing ReadInventory RPC')
			const codec = Schema.toCodecJson(rpc.payloadSchema)
			const encoded = yield* Schema.encodeEffect(codec)({
				file,
				gameId: asGameId('enshrouded'),
			})
			const decoded = yield* Schema.decodeUnknownEffect(codec)(encoded)
			expect(decoded.file).toBe(file)
			expect(decoded.gameId).toBe('enshrouded')
		})
)

it.effect(
	'reads exports up to 5 MB and reports oversize and unreadable files',
	() =>
		Effect.gen(function* () {
			const json = JSON.stringify(snapshot)
			const atLimit = json.padEnd(5 * 1024 * 1024, ' ')
			expect(
				yield* readInventoryFile(
					new File([atLimit], 'inventory.json'),
					asGameId('enshrouded')
				)
			).toEqual(snapshot)
			expect(
				yield* readInventoryFile(
					new File([atLimit, ' '], 'too-big.json'),
					asGameId('enshrouded')
				).pipe(Effect.flip)
			).toBe(
				'This file is larger than 5 MB. Choose an inventory export, not a world save.'
			)
			const unreadable = new File([], 'unreadable.json')
			unreadable.text = () => Promise.reject(new Error('Read failed'))
			expect(
				yield* readInventoryFile(unreadable, asGameId('enshrouded')).pipe(
					Effect.flip
				)
			).toBe('Could not read this file. Choose it again.')
		})
)
