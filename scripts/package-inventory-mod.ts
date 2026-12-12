import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Console, Effect, FileSystem, Stream } from 'effect'
import { Zip } from 'effect/encoding'
import { fileURLToPath } from 'node:url'

const source = new URL('../mods/enshrouded-inventory/', import.meta.url)
const link = new URL('../mods/planner-link/', import.meta.url)
const compiler = 'x86_64-w64-mingw32-g++'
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

/**
 * Cross-compiles the planner link DLL. CI must ship it; a local build without
 * MinGW-w64 packages the Lua mod alone.
 */
const buildLink = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	if (!Bun.which(compiler)) {
		if (process.env.CI)
			return yield* Effect.die(
				`${compiler} is required to package the link DLL`
			)
		yield* Console.warn(
			`Skipping the planner link DLL: install MinGW-w64 (${compiler}) to include it`
		)
		return []
	}
	const dir = yield* fs.makeTempDirectoryScoped()
	const dll = `${dir}/planner_link.dll`
	const result = Bun.spawnSync(
		[
			compiler,
			'-std=c++17',
			'-O2',
			'-Wall',
			'-Wextra',
			'-Werror',
			'-shared',
			'-static',
			'-s',
			'-o',
			dll,
			fileURLToPath(new URL('src/dll.cpp', link)),
			fileURLToPath(new URL('src/link_server.cpp', link)),
			'-lws2_32',
		],
		{ stderr: 'inherit', stdout: 'inherit' }
	)
	if (!result.success)
		return yield* Effect.die('Building the planner link DLL failed')
	return [
		Zip.file('planner_link/planner_link.dll', yield* fs.readFile(dll)),
		Zip.file(
			'planner_link/mod.json',
			yield* fs.readFile(fileURLToPath(new URL('mod.json', link)))
		),
	]
}).pipe(Effect.scoped)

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
	entries.push(...(yield* buildLink))
	yield* fs.makeDirectory(fileURLToPath(output), { recursive: true })
	// Entries keep Zip's fixed default timestamp, so the archive is reproducible.
	yield* Stream.fromIterable(entries).pipe(
		Stream.pipeThroughChannel(Zip.encode()),
		Stream.run(
			fs.sink(fileURLToPath(new URL('enshrouded-inventory.zip', output)))
		)
	)
	yield* Console.log('Packaged host-only inventory mod and planner link')
})

program.pipe(Effect.provide(BunServices.layer), BunRuntime.runMain)
