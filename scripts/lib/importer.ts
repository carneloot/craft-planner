import { BunRuntime, BunServices } from '@effect/platform-bun'
import {
	Config,
	Effect,
	FileSystem,
	Layer,
	Option,
	Redacted,
	Schema,
	Stream,
} from 'effect'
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

const LatestRevisions = Schema.Struct({
	query: Schema.Struct({
		pages: Schema.Array(
			Schema.Struct({
				title: Schema.String,
				revisions: Schema.optionalKey(
					Schema.Tuple([Schema.Struct({ revid: Schema.Number })])
				),
			})
		),
	}),
})

/**
 * Lists the pinned MediaWiki pages that have newer revisions, as Markdown
 * lines linking each change since the pin. `client` is a `sourceClient` for
 * the wiki's host at `wiki`.
 */
export const newerWikiRevisions = Effect.fn('newerWikiRevisions')(function* (
	client: HttpClient.HttpClient,
	wiki: string,
	pins: Readonly<Record<string, number>>
) {
	const titles = Object.keys(pins)
	const lines: string[] = []
	// The API accepts up to 50 titles per request.
	for (let start = 0; start < titles.length; start += 50) {
		const body = yield* client
			.get('/api.php', {
				urlParams: {
					action: 'query',
					prop: 'revisions',
					rvprop: 'ids',
					titles: titles.slice(start, start + 50).join('|'),
					format: 'json',
					formatversion: '2',
				},
			})
			.pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(LatestRevisions)))
		for (const page of body.query.pages) {
			const pinned = pins[page.title]
			const latest = page.revisions?.[0].revid
			if (pinned === undefined)
				return yield* new ImportError({
					message: `${page.title}: not a pinned page`,
				})
			if (latest === undefined)
				lines.push(`- ${page.title}: the page no longer exists`)
			else if (latest > pinned)
				lines.push(
					`- [${page.title}](${wiki}/index.php?${new URLSearchParams({ title: page.title, diff: String(latest), oldid: String(pinned) })}): revision ${pinned} → ${latest}`
				)
		}
	}
	return lines
})

/**
 * A client for the GitHub API. It uses `GITHUB_TOKEN` when set, since
 * anonymous requests share a small hourly limit.
 */
export const githubClient = (userAgent: string) =>
	Effect.gen(function* () {
		const client = yield* sourceClient('https://api.github.com', userAgent)
		const token = yield* Config.option(Config.Redacted('GITHUB_TOKEN'))
		return Option.match(token, {
			onNone: () => client,
			onSome: (token) =>
				client.pipe(
					HttpClient.mapRequest(
						HttpClientRequest.bearerToken(Redacted.value(token))
					)
				),
		})
	})

const Commits = Schema.Array(
	Schema.Struct({
		sha: Schema.String,
		commit: Schema.Struct({
			committer: Schema.Struct({ date: Schema.String }),
		}),
	})
)

/**
 * The newest commit on `branch` of `repo` that changed any of `paths`. The
 * files read the same there as at the branch head, and the commit only moves
 * when they change. Importers download from it and record it, so a catalog
 * names the exact version it came from. `client` is a `githubClient`.
 */
export const latestCommit = Effect.fn('latestCommit')(function* (
	client: HttpClient.HttpClient,
	repo: string,
	branch: string,
	paths: ReadonlyArray<string>
) {
	const newest = yield* Effect.forEach(
		paths,
		(path) =>
			client
				.get(`/repos/${repo}/commits`, {
					urlParams: { sha: branch, path, per_page: '1' },
				})
				.pipe(
					Effect.flatMap(HttpClientResponse.schemaBodyJson(Commits)),
					Effect.flatMap(([commit]) =>
						commit
							? Effect.succeed(commit)
							: new ImportError({
									message: `${repo}: ${path} is not on ${branch}`,
								})
					)
				),
		{ concurrency: 'unbounded' }
	)
	const [latest] = newest.sort((a, b) =>
		b.commit.committer.date.localeCompare(a.commit.committer.date)
	)
	return { sha: latest!.sha, date: latest!.commit.committer.date }
})

/** Runs a command with Bun's file system, child processes, and fetch. */
export const runImport = <A, E>(
	program: Effect.Effect<A, E, HttpClient.HttpClient | BunServices.BunServices>
) =>
	program.pipe(
		Effect.provide(Layer.mergeAll(FetchHttpClient.layer, BunServices.layer)),
		BunRuntime.runMain
	)
