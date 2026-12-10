import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Effect, FileSystem, Layer, Schema, Stream } from 'effect'
import {
	FetchHttpClient,
	HttpClient,
	HttpClientRequest,
	HttpClientResponse,
} from 'effect/http'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { fileURLToPath } from 'node:url'

/** The source no longer matches what an importer verified. */
export class ImportError extends Schema.TaggedError<ImportError>()(
	'ImportError',
	{ message: Schema.String }
) {}

/**
 * A client for one source host: requests take paths relative to `baseUrl`,
 * fail on non-2xx responses, and identify the importer.
 */
export const sourceClient = (baseUrl: string, userAgent: string) =>
	Effect.map(HttpClient.HttpClient, (client) =>
		client.pipe(
			HttpClient.filterStatusOk,
			HttpClient.mapRequest((request) =>
				request.pipe(
					HttpClientRequest.prependUrl(baseUrl),
					HttpClientRequest.setHeader('User-Agent', userAgent)
				)
			)
		)
	)

/** Encodes `value` with `schema` and writes it as tab-indented JSON. */
export const writeJson = Effect.fn('writeJson')(function* <
	S extends Schema.Constraint,
>(file: URL, schema: S, value: S['Type']) {
	// oxfmt keeps short objects on one line unless the input breaks them, so
	// indent every level here to match the committed files.
	const json = yield* Schema.encodeEffect(
		Schema.fromJsonString(schema, { space: '\t' })
	)(value)
	const fs = yield* FileSystem.FileSystem
	const path = fileURLToPath(file)
	yield* fs.writeFileString(path, `${json}\n`)
	// Match the repository's formatting, so regenerated files diff cleanly.
	yield* runProcess(
		fileURLToPath(new URL('../../node_modules/.bin/oxfmt', import.meta.url)),
		[path]
	)
})

/**
 * Runs a command to completion and returns its standard output. A non-zero
 * exit fails with the command's standard error.
 */
export const runProcess = Effect.fn('runProcess')(function* (
	command: string,
	args: ReadonlyArray<string>,
	stdin?: string
) {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const result = yield* Effect.scoped(
		Effect.gen(function* () {
			const handle = yield* spawner.spawn(
				ChildProcess.make(
					command,
					[...args],
					stdin === undefined
						? {}
						: { stdin: Stream.make(new TextEncoder().encode(stdin)) }
				)
			)
			return yield* Effect.all(
				{
					stdout: Stream.mkString(Stream.decodeText(handle.stdout)),
					stderr: Stream.mkString(Stream.decodeText(handle.stderr)),
					exitCode: handle.exitCode,
				},
				{ concurrency: 'unbounded' }
			)
		})
	)
	if (result.exitCode !== 0)
		return yield* new ImportError({
			message: result.stderr || `${command} exited with ${result.exitCode}`,
		})
	return result.stdout
})

export const readText = Effect.fn('readText')(function* (file: URL | string) {
	const fs = yield* FileSystem.FileSystem
	return yield* fs.readFileString(
		typeof file === 'string' ? file : fileURLToPath(file)
	)
})

const WikiRevision = Schema.Struct({
	query: Schema.Struct({
		pages: Schema.Tuple([
			Schema.Struct({
				title: Schema.String,
				revisions: Schema.Tuple([
					Schema.Struct({
						revid: Schema.Number,
						content: Schema.String,
						timestamp: Schema.String,
					}),
				]),
			}),
		]),
	}),
})

/**
 * Downloads one pinned MediaWiki revision and checks it is the page asked for.
 * `client` is a `sourceClient` for the wiki's host.
 */
export const wikiRevision = Effect.fn('wikiRevision')(function* (
	client: HttpClient.HttpClient,
	title: string,
	revid: number
) {
	const body = yield* client
		.get('/api.php', {
			urlParams: {
				action: 'query',
				prop: 'revisions',
				revids: String(revid),
				rvprop: 'ids|content|timestamp',
				format: 'json',
				formatversion: '2',
			},
		})
		.pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(WikiRevision)))
	const [page] = body.query.pages
	const [revision] = page.revisions
	if (page.title !== title || revision.revid !== revid)
		return yield* new ImportError({
			message: `${title}: missing pinned revision`,
		})
	return revision
})

/** Runs a command with Bun's file system, child processes, and fetch. */
export const runImport = <A, E>(
	program: Effect.Effect<A, E, HttpClient.HttpClient | BunServices.BunServices>
) =>
	program.pipe(
		Effect.provide(Layer.mergeAll(FetchHttpClient.layer, BunServices.layer)),
		BunRuntime.runMain
	)
