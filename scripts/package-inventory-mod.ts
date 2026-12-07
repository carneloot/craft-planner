import { zipSync } from 'fflate'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const source = new URL('../mods/enshrouded-inventory/', import.meta.url)
const output = new URL('../public/downloads/', import.meta.url)
const files = await Promise.all(
	[
		'mod.json',
		'main.lua',
		'companion.py',
		'start-companion.cmd',
		'README.md',
		'API.md',
		'export/README.txt',
	].map(
		async (name) =>
			[
				`planner_inventory/${name}`,
				new Uint8Array(await readFile(new URL(name, source))),
			] as const
	)
)
await mkdir(output, { recursive: true })
await writeFile(
	new URL('enshrouded-inventory.zip', output),
	zipSync(Object.fromEntries(files))
)
console.log('Packaged host-only inventory mod')
