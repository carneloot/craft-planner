import { Effect } from 'effect'
import { Command, Flag } from 'effect/cli'

import { importDontStarveTogether } from './import-dont-starve-together.ts'
import { importEnshroudedNames } from './import-enshrouded-item-names.ts'
import { importEnshroudedWiki } from './import-enshrouded.ts'
import { importGrounded } from './import-grounded.ts'
import { importGrounded2 } from './import-grounded2.ts'
import { runImport } from './lib/importer.ts'

// Local copies still undergo the same checksum validation as downloads.
const sourceFiles = {
	catalog: Flag.optional(Flag.String('catalog')),
	names: Flag.optional(Flag.String('names')),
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
				"Don't Starve Together, from pinned game scripts. Requires Lua 5.4 (`mise install`)."
			)
		),
		Command.make('enshrouded', sourceFiles, (files) =>
			Effect.andThen(importEnshroudedWiki, importEnshroudedNames(files))
		).pipe(
			Command.withDescription(
				'Enshrouded, from the live wiki, then resolves item names.'
			)
		),
		Command.make('enshrouded-names', sourceFiles, importEnshroudedNames).pipe(
			Command.withDescription(
				'Re-resolves Enshrouded item names without contacting the wiki.'
			)
		),
	])
)

runImport(Command.run(importer, { version: '0.1.0' }))
