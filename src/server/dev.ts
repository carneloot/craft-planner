import { createRoomRuntime } from './local'

const runtime = await createRoomRuntime('.amp/rooms-state', 8787)
console.log(`Room backend listening at ${await runtime.ready}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, async () => {
		await runtime.dispose()
		process.exit(0)
	})
}
