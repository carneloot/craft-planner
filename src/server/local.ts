import { build } from 'esbuild'
import { Miniflare } from 'miniflare'

/** The same bundled Worker and SQLite-backed DO used by dev and integration tests. */
export async function createRoomRuntime(persist: string, port = 0) {
	const bundle = await build({
		stdin: {
			contents: `
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import { makeDurableObjectBridge, makeWorkerBridge } from '@alchemy.run/cloudflare/Bridge'
import entrypoint from './worker.ts'
const meta = { entrypoint, stack: { name: 'CraftPlanner', stage: 'local' } }
export default makeWorkerBridge(WorkerEntrypoint, meta)
export const InventoryRoom = makeDurableObjectBridge(DurableObject, meta)('InventoryRoom')
`,
			resolveDir: new URL('.', import.meta.url).pathname,
			loader: 'ts',
		},
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'node',
		// Optional development imports reached before tree-shaking Alchemy's
		// dependency graph. None remains in the resulting runtime bundle.
		external: [
			'cloudflare:*',
			'node:*',
			'@vitejs/devtools/config',
			'react-devtools-core',
			'lightningcss',
			'fsevents',
		],
		define: { 'globalThis.__ALCHEMY_RUNTIME__': 'true' },
		target: 'es2022',
	})
	const output = bundle.outputFiles[0]
	if (!output) throw new Error('Worker bundle was not emitted')
	const runtime = new Miniflare({
		name: 'craft-planner-rooms',
		modules: true,
		script: output.text,
		compatibilityDate: '2026-07-30',
		compatibilityFlags: ['nodejs_compat'],
		host: '127.0.0.1',
		port,
		durableObjects: {
			InventoryRoom: { className: 'InventoryRoom', useSQLite: true },
		},
		durableObjectsPersist: persist,
	})
	await runtime.ready
	return runtime
}
