import { Console, Effect } from 'effect'
import { Argument, Command } from 'effect/cli'
import type { HttpClient } from 'effect/http'

import { importDontStarveTogether } from './import-dont-starve-together.ts'
import { importEnshroudedNames } from './import-enshrouded-item-names.ts'
import { importEnshroudedWiki } from './import-enshrouded.ts'
import { importGrounded, outdatedGrounded } from './import-grounded.ts'
import { importGrounded2, outdatedGrounded2 } from './import-grounded2.ts'
import { runImport } from './lib/importer.ts'

// Only wiki sources are pinned; GitHub sources follow their main branch.
const games = ['grounded', 'grounded-2'] as const
const reports: Record<
	(typeof games)[number],
	Effect.Effect<ReadonlyArray<string>, unknown, HttpClient.HttpClient>
> = {
	grounded: outdatedGrounded,
	'grounded-2': outdatedGrounded2,
}

const importer = Command.make('import').pipe(
	Command.withDescription("Regenerates a game's bundled recipe catalog."),
	Command.withSubcommands([
		Command.make('grounded', {}, () => importGrounded).pipe(
			Command.withDescription('Grounded, from pinned Grounded Wiki revisions.')
		),
		Command.make('grounded-2', {}, () => importGrounded2).pipe(
			Command.withDescription(
				'Grounded 2, from pinned Grounded Wiki revisions.'
			)
		),
		Command.make('dst', {}, () => importDontStarveTogether).pipe(
			Command.withDescription(
				"Don't Starve Together, from the script mirror's main branch. Requires Lua 5.4 (`mise install`)."
			)
		),
		Command.make('enshrouded', {}, () =>
			Effect.andThen(importEnshroudedWiki, importEnshroudedNames)
		).pipe(
			Command.withDescription(
				'Enshrouded, from the live wiki, then resolves item names.'
			)
		),
		Command.make('enshrouded-names', {}, () => importEnshroudedNames).pipe(
			Command.withDescription(
				'Re-resolves Enshrouded item names against the latest Kiln catalog, without the wiki.'
			)
		),
		Command.make(
			'outdated',
			{ game: Argument.Literals('game', games) },
			({ game }) =>
				Effect.flatMap(reports[game], (lines) =>
					Effect.forEach(lines, (line) => Console.log(line), {
						discard: true,
					})
				)
		).pipe(
			Command.withDescription(
				"Lists a Grounded game's pinned wiki pages that have newer revisions, as Markdown."
			)
		),
	])
)

runImport(Command.run(importer, { version: '0.1.0' }))
