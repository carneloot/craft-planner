import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Console, Effect, FileSystem, Stream } from 'effect'
import { Zip } from 'effect/encoding'
import { fileURLToPath } from 'node:url'

const source = new URL('../mods/enshrouded-inventory/', import.meta.url)
const output = new URL('../public/downloads/', import.meta.url)
const files = [
	'mod.json',
	'main.lua',
	'companion.py',
	'start-companion.cmd',
	'README.md',
	'API.md',
	'export/README.txt',
]

const program = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const entries = yield* Effect.forEach(
		files,
		(name) =>
			Effect.map(fs.readFile(fileURLToPath(new URL(name, source))), (content) =>
				Zip.file(`planner_inventory/${name}`, content)
			),
		{ concurrency: 'unbounded' }
	)
	yield* fs.makeDirectory(fileURLToPath(output), { recursive: true })
	// Entries keep Zip's fixed default timestamp, so the archive is reproducible.
	yield* Stream.fromIterable(entries).pipe(
		Stream.pipeThroughChannel(Zip.encode()),
		Stream.run(
			fs.sink(fileURLToPath(new URL('enshrouded-inventory.zip', output)))
		)
	)
	yield* Console.log('Packaged host-only inventory mod')
})

program.pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
