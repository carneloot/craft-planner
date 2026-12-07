import { Schema } from 'effect'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

import { GameData } from '../src/domain/Recipe.ts'

// Join Kiln's item and recipe catalog with its English game labels by numeric ID.
// Pinned sources make this reproducible. See README.md for attribution.
const BUILD = '1287369'
const REVISION = '0baad56e7a150d0adb8ce415fe1bfe9dafe8f7ea'
const OUTPUT = new URL('../public/games/enshrouded.json', import.meta.url)
const sources = [
	{
		url: `https://raw.githubusercontent.com/frostdev-ops/frostdev.io/${REVISION}/public/projects/kiln/datapack-index.json`,
		hash: '3a3c39098de5fe86d9d786309e4179dada1b0eaf',
		algorithm: 'sha1',
	},
	{
		url: `https://assets.kiln.nexus/v1/names/${BUILD}/en-us.json`,
		hash: 'f779e4f1925f81fd6da57fcf6e52376e1b9883f5a61a8c03cbb990321639f304',
		algorithm: 'sha256',
	},
]
const [catalogText, namesText] = await Promise.all(
	sources.map(async ({ url, hash, algorithm }) => {
		const response = await fetch(url)
		if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
		const text = await response.text()
		const digest = createHash(algorithm)
		if (algorithm === 'sha1') digest.update(`blob ${Buffer.byteLength(text)}\0`)
		if (digest.update(text).digest('hex') !== hash)
			throw new Error(`${url}: source checksum changed`)
		return text
	})
)
const catalog = Schema.decodeUnknownSync(
	Schema.Struct({
		format: Schema.Literal(1),
		kind: Schema.Literal('kiln.catalog'),
		game: Schema.Struct({ build: Schema.Literal(BUILD) }),
		sections: Schema.Struct({
			items: Schema.Array(
				Schema.Struct({ name: Schema.NonEmptyString, id: Schema.String })
			),
			recipes: Schema.Array(
				Schema.Struct({
					id: Schema.String.check(Schema.isPattern(/^0x[0-9a-f]{8}$/i)),
					outputs: Schema.Array(Schema.Struct({ item: Schema.NonEmptyString })),
				})
			),
		}),
	})
)(JSON.parse(catalogText ?? ''))
const names = Schema.decodeUnknownSync(
	Schema.Struct({
		format: Schema.Literal(1),
		kind: Schema.Literal('names'),
		build: Schema.Literal(BUILD),
		language: Schema.Literal('en-us'),
		names: Schema.Struct({
			items: Schema.Record(Schema.String, Schema.NonEmptyString),
		}),
	})
)(JSON.parse(namesText ?? ''))
const itemNames: Record<string, string> = {}
for (const item of catalog.sections.items) {
	const name = names.names.items[String(Number(item.id))]
	if (name) itemNames[item.name] = name
}
const game = Schema.decodeUnknownSync(GameData)(
	JSON.parse(await readFile(OUTPUT, 'utf8'))
)
const plannerNames = new Map(
	game.recipes.map((recipe) => [
		recipe.output.item.toLowerCase(),
		recipe.output.item,
	])
)
const recipeOutputs: Record<string, string> = {}
for (const recipe of catalog.sections.recipes) {
	// Zero-output upgrades and multi-output recipes have no single output to name or match.
	if (recipe.outputs.length !== 1) continue
	const output = recipe.outputs[0]
	const name = output && itemNames[output.item]
	if (name)
		recipeOutputs[String(Number(recipe.id))] =
			plannerNames.get(name.toLowerCase()) ?? name
}
await writeFile(
	OUTPUT,
	`${JSON.stringify(Schema.encodeSync(GameData)({ ...game, itemNames, recipeOutputs }), null, '\t')}\n`
)
console.log(
	`Wrote ${Object.keys(itemNames).length} item names and ${Object.keys(recipeOutputs).length} recipe outputs, build ${BUILD}`
)
