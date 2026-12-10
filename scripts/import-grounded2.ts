import { Console, Effect, Schema } from 'effect'

import { GameData } from '../src/domain/Recipe.ts'
import {
	ImportError,
	newerWikiRevisions,
	sourceClient,
	wikiRevision,
	writeJson,
} from './lib/importer.ts'

// Grounded 2 only. The original game lives in Template:Recipe.
const WIKI = 'https://grounded.wiki.gg'
const REVISIONS = {
	'Template:Recipe/G2': 61247,
	'Template:Recipe:Smoothie/G2': 58067,
	'Smoothie Station': 59923,
	'Smithing Station': 57068,
	'Template:Augment Crafting/G2': 53538,
	'Template:Armor Upgrade/G2': 55577,
	'Weapons & Tools (Grounded 2)': 61376,
	'Damage Augments': 61035,
	'Template:Armor Set/Grounded 2/Autofill': 60630,
	'Template:Armor Piece/Head/G2': 59322,
	'Template:Armor Piece/Legs/G2': 58245,
} as const
const USER_AGENT = 'craft-planner/0.1 (Grounded 2 recipe importer)'
type Cost = { name: string; qty: number }

// The source pads some names with doubled spaces.
const clean = (name: string) => name.replace(/\s+/g, ' ').trim()
const positiveInteger = Effect.fnUntraced(function* (
	value: string | undefined,
	context: string
) {
	// Raw Science costs are written in thousands, such as 2.5K.
	const thousands = value?.match(/^(\d+(?:\.\d+)?)K$/)
	const qty = thousands ? Number(thousands[1]) * 1000 : Number(value)
	if (
		!value ||
		(!thousands && !/^[1-9]\d*$/.test(value)) ||
		!Number.isSafeInteger(qty) ||
		qty < 1
	)
		return yield* new ImportError({
			message: `Invalid quantity for ${context}: ${value}`,
		})
	return qty
})
const costs = Effect.fnUntraced(function* (
	text: string,
	first: number,
	last: number
) {
	const rows = [
		...text.matchAll(
			/\|\s*style="text-align:center"?\s*\|\s*([1-9]\d*)\s*\n\|\s*(\d+) \{\{Icon\|([^|]+)\|/g
		),
	]
	if (
		rows.length !== last - first + 1 ||
		rows.some((row, i) => Number(row[1]) !== first + i)
	)
		return yield* new ImportError({
			message: `Unparsed equipment upgrade costs for levels ${first}–${last}`,
		})
	const result: Cost[] = []
	for (const row of rows)
		result.push({
			name: row[3]!,
			qty: yield* positiveInteger(row[2], 'upgrade'),
		})
	return result
})
const paths = Effect.fnUntraced(function* (text: string) {
	const result: Record<string, Cost[]> = {}
	for (const match of text.matchAll(
		/^([A-Za-z]+)=\n([\s\S]*?)(?=^[A-Za-z]+=\n|<\/tabber>)/gm
	))
		result[match[1]!] = yield* costs(match[2]!, 4, 5)
	return result
})

/** Imports Grounded 2's catalog from pinned Grounded Wiki revisions. */
export const importGrounded2 = Effect.gen(function* () {
	const client = yield* sourceClient(WIKI, USER_AGENT)
	const download = (title: keyof typeof REVISIONS) =>
		wikiRevision(client, title, REVISIONS[title])
	const [source, smoothie, smoothieStation] = yield* Effect.all(
		[
			download('Template:Recipe/G2'),
			download('Template:Recipe:Smoothie/G2'),
			download('Smoothie Station'),
		],
		{ concurrency: 'unbounded' }
	)
	// The station page names the effect of each base. Grub Sludge is the plain one.
	const bases = [
		{ prefix: '', item: 'Grub Sludge', label: 'Normal Smoothie' },
		{ prefix: 'Chunky ', item: 'Chocolate Chunk', label: 'Chunky Smoothie' },
		{ prefix: 'Sticky ', item: 'Gum Nugget', label: 'Sticky Smoothie' },
		{ prefix: 'Beefy ', item: "Pumpin' Seed", label: 'Beefy Smoothie' },
	]
	const stationBases = smoothieStation.content.split('Grounded 2 =')[1] ?? ''
	for (const base of bases) {
		if (
			!smoothie.content.includes(`[[File:${base.item}.png|`) ||
			!stationBases.includes(`{{Icon|${base.item}|50px|4=bottom}}`) ||
			!stationBases.includes(`'''${base.label}'''`)
		)
			return yield* new ImportError({
				message: `Unverified smoothie base: ${base.item}`,
			})
	}

	const items: Record<string, { name: string }> = {}
	const recipes: {
		id: string
		output: { item: string; qty: number }
		inputs: { item: string; qty: number }[]
		stations: string[]
		explicitOnly?: boolean
		upgrade?: { base: string; previous: string; level: number; path: string }
	}[] = []
	// Wiki identities, not native engine IDs. Display labels stay separate.
	// Names are checked once below, before anything is written.
	const itemId = (raw: string) => {
		const name = clean(raw)
		const id = `wiki:${name}`
		items[id] = { name }
		return id
	}
	const entries = [
		...source.content.matchAll(
			/^\|\s*([^=\n]+?)\s*=\s*\{\{(Recipe:(?:Item|Smoothie)\/G2)\|([^{}]+)\}\}/gm
		),
	]
	if (entries.length !== [...source.content.matchAll(/\{\{Recipe:/g)].length)
		return yield* new ImportError({ message: 'Unparsed recipe templates' })
	// Known source typos, keyed by recipe key and the parameter as written.
	const strayParameters = new Set([
		'Stuffed Northern Scorpion|Northern Scorpion Stinger',
	])
	const fieldAliases: Record<string, string> = {
		Materia3Quantity: 'Material3Quantity',
	}
	const seen = new Map<string, string>()
	for (const [, rawKey, template, body] of entries) {
		const key = clean(rawKey!)
		const fields: Record<string, string> = {}
		for (const parameter of body!.split('|')) {
			const separator = parameter.indexOf('=')
			if (separator < 1) {
				if (strayParameters.has(`${key}|${parameter.trim()}`)) continue
				return yield* new ImportError({
					message: `${key}: unsupported parameter ${parameter}`,
				})
			}
			const raw = parameter.slice(0, separator).trim()
			let name = fieldAliases[raw] ?? raw
			// Discord repeats its Material3 pair; Weapons & Tools lists it as the 4th.
			if (
				key === 'Discord' &&
				name.startsWith('Material3') &&
				Object.hasOwn(fields, name)
			)
				name = name.replace('3', '4')
			if (
				!/^(Item|Amount|Station|Smoothie|Ingredient[1-3]|Material[1-5](Quantity)?)$/.test(
					name
				) ||
				Object.hasOwn(fields, name)
			)
				return yield* new ImportError({
					message: `${key}: unsupported or repeated field ${raw}`,
				})
			fields[name] = parameter.slice(separator + 1).trim()
		}
		const signature = JSON.stringify(fields)
		if (seen.has(key)) {
			// MediaWiki's #switch uses the first matching case.
			if (seen.get(key) !== signature)
				yield* Console.warn(
					`${key}: ignoring shadowed duplicate, as the wiki does`
				)
			continue
		}
		seen.set(key, signature)
		const isSmoothie = template === 'Recipe:Smoothie/G2'
		let name = clean(fields.Item ?? fields.Smoothie ?? '')
		if (!name)
			return yield* new ImportError({ message: `${key}: missing output` })
		// Omni-tool tiers share a name in the source but unlock separately.
		const tier = key.match(/^(Omni-\w+) T(\d)$/)
		if (tier) {
			if (tier[1] !== name)
				return yield* new ImportError({
					message: `${key}: unexpected tier output`,
				})
			name = `${name} (Tier ${tier[2]})`
		}
		// This key names its own roof, but its Item repeats a different recipe's.
		if (key === 'Feather Quarter Flat Roof') name = key
		const station = fields.Station ?? (isSmoothie ? 'Smoothie Station' : '')
		if (!station)
			return yield* new ImportError({ message: `${key}: missing station` })
		const amount = fields.Amount?.match(/^\(x([1-9]\d*)\)$/)
		if (fields.Amount && !amount)
			return yield* new ImportError({ message: `${key}: unsupported yield` })
		const qty = fields.Amount ? yield* positiveInteger(amount?.[1], key) : 1
		const inputs: { item: string; qty: number }[] = []
		for (let slot = 1; slot <= 5; slot++) {
			const material = fields[`Material${slot}`] ?? fields[`Ingredient${slot}`]
			const quantity = fields[`Material${slot}Quantity`]
			if (!material && !quantity) continue
			if (!material)
				return yield* new ImportError({
					message: `${key}: missing material ${slot}`,
				})
			inputs.push({
				item: itemId(material),
				qty: isSmoothie
					? 1
					: yield* positiveInteger(quantity, `${key} material ${slot}`),
			})
		}
		if (!inputs.length)
			return yield* new ImportError({ message: `${key}: no ingredients` })
		// Smoothie bases change the product's effects, so they are separate items.
		for (const base of isSmoothie ? bases : [undefined]) {
			recipes.push({
				id: `wiki:${key}${base?.prefix ? `:${base.prefix.trim().toLowerCase()}` : ''}`,
				output: { item: itemId(`${base?.prefix ?? ''}${name}`), qty },
				inputs: [
					...inputs,
					...(base ? [{ item: itemId(base.item), qty: 1 }] : []),
				],
				stations: [station],
				// Keep gathering fiber as the default over grinding plants into it.
				...(name === 'Plant Fiber' ? { explicitOnly: true } : {}),
			})
		}
	}

	// Every level is a distinct item. Consuming the preceding level preserves the
	// irreversible path choice and lets inventory skip upgrades already paid for.
	const [
		smithing,
		augments,
		armorUpgrades,
		weapons,
		elements,
		armorSets,
		head,
		legs,
	] = yield* Effect.all(
		[
			download('Smithing Station'),
			download('Template:Augment Crafting/G2'),
			download('Template:Armor Upgrade/G2'),
			download('Weapons & Tools (Grounded 2)'),
			download('Damage Augments'),
			download('Template:Armor Set/Grounded 2/Autofill'),
			download('Template:Armor Piece/Head/G2'),
			download('Template:Armor Piece/Legs/G2'),
		],
		{ concurrency: 'unbounded' }
	)
	const smithingG2 = smithing.content.split('Grounded 2 =')[1]!
	const standard = yield* costs(
		smithingG2.split('===Weapon Enhancement===')[1]!.split('After level 3')[0]!,
		1,
		3
	)
	const plating = yield* costs(
		smithingG2.split('===Armor Enhancements===')[1]!.split('After level 3')[0]!,
		1,
		3
	)
	const weaponPaths = yield* paths(augments.content)
	const armorPaths = yield* paths(armorUpgrades.content)
	for (const [table, expected] of [
		[weaponPaths, ['Mighty', 'Fresh', 'Salty', 'Sour', 'Spicy']],
		[armorPaths, ['Bulky', 'Sleek']],
	] as const)
		if (
			JSON.stringify(Object.keys(table).sort()) !==
			JSON.stringify([...expected].sort())
		)
			return yield* new ImportError({
				message: `Unexpected upgrade paths: ${Object.keys(table)}`,
			})
	const addUpgrades = (
		name: string,
		baseCosts: Cost[],
		branches: Record<string, Cost[]>
	) => {
		const addLevel = (level: number, cost: Cost, path = '') => {
			const label = (n: number) =>
				n === 0
					? name
					: `${name} (${n > baseCosts.length ? `${path} ` : ''}+${n})`
			const output = itemId(label(level))
			recipes.push({
				id: output,
				output: { item: output, qty: 1 },
				inputs: [
					{ item: itemId(label(level - 1)), qty: 1 },
					{ item: itemId(cost.name), qty: cost.qty },
				],
				stations: ['Smithing Station'],
				upgrade: {
					base: itemId(name),
					previous: itemId(label(level - 1)),
					level,
					path,
				},
			})
		}
		baseCosts.forEach((cost, i) => addLevel(i + 1, cost))
		for (const [path, branchCosts] of Object.entries(branches))
			branchCosts.forEach((cost, i) =>
				addLevel(i + baseCosts.length + 1, cost, path)
			)
	}
	// Pre-augmented weapons keep their element and can only follow Mighty.
	const preAugmented = new Set(
		[
			...elements.content
				.split('Grounded 2 =')[1]!
				.split('==Pre-Augmented Weapons==')[1]!
				.split('==Manual Augmentation==')[0]!
				.matchAll(/\{\{Icon(?:\/G2)?\|([^|]+)\|/g),
		].map((match) => match[1]!)
	)
	if (!preAugmented.has('Ice Sickles'))
		return yield* new ImportError({ message: 'Unparsed pre-augmented list' })
	const smithingMightyOnly = ['Crimson Reapers', 'Dusk Blades', 'Pinch Whacker']
	for (const name of smithingMightyOnly)
		if (!smithingG2.includes(`[[${name}]]`))
			return yield* new ImportError({
				message: `${name}: unverified Mighty-only weapon`,
			})
	const sections = weapons.content.split(/^==+\s*([^=\n]+?)\s*==+\s*$/gm)
	const upgradable = new Set<string>()
	for (let i = 1; i < sections.length; i += 2) {
		const category = sections[i]!
		if (category.startsWith('Turret Ammo') || category === 'Mechanics') continue
		// Bows and greatbows are ranged weapons. Staves take every path unless
		// they are pre-augmented.
		const ranged = /Bow/.test(category)
		for (const row of sections[i + 1]!.matchAll(
			/^\|\{\{Icon\|([^|]+)\|50px/gm
		)) {
			const name = row[1]!
			// Ammunition and the Splotcher paint tool are not upgradable.
			if (/Arrow|Shot$|Bolt$/.test(name) || name === 'Splotcher') continue
			upgradable.add(name)
			addUpgrades(
				name,
				standard,
				ranged || preAugmented.has(name) || smithingMightyOnly.includes(name)
					? { Mighty: weaponPaths.Mighty! }
					: weaponPaths
			)
		}
	}
	const armor = new Set([
		...[
			...armorSets.content.matchAll(
				/^\|\s*(?:headpiece|upperpiece|lowerpiece)\s*=\s*(.+?)\s*$/gm
			),
		].map((match) => match[1]!),
		...[head, legs].flatMap((page) =>
			[...page.content.matchAll(/\{\{Icon\|([^|]+)\|100px\|4=bottom/g)].map(
				(match) => match[1]!
			)
		),
	])
	for (const name of armor) {
		upgradable.add(name)
		addUpgrades(name, plating, armorPaths)
	}
	const uncraftable = [...upgradable].filter(
		(name) =>
			!recipes.some(({ output }) => output.item === `wiki:${clean(name)}`)
	)
	if (uncraftable.length)
		yield* Console.warn(
			`Upgradable without a recipe: ${uncraftable.join(', ')}`
		)

	for (const { name } of Object.values(items))
		if (!name || /[{}[\]<>|]/.test(name))
			return yield* new ImportError({
				message: `Unsupported item name: ${name}`,
			})
	// Prefer the ordinary recipe over an alternate listed earlier in the source.
	recipes.sort(
		(a, b) => Number(b.id === b.output.item) - Number(a.id === a.output.item)
	)
	if (new Set(recipes.map(({ id }) => id)).size !== recipes.length)
		return yield* new ImportError({ message: 'Duplicate generated recipe IDs' })
	const game = yield* Schema.decodeUnknownEffect(GameData)({
		id: 'grounded-2',
		name: 'Grounded 2',
		source: {
			name: 'Grounded Wiki',
			url: `${WIKI}/wiki/Template:Recipe/G2?oldid=${REVISIONS['Template:Recipe/G2']}`,
			license: 'CC BY-SA 4.0',
		},
		importedAt: source.timestamp,
		items: Object.fromEntries(
			Object.entries(items).sort(([a], [b]) => a.localeCompare(b, 'en'))
		),
		recipes,
	})
	yield* writeJson(
		new URL('../public/games/grounded-2.json', import.meta.url),
		GameData,
		game
	)
	const upgrades = recipes.filter(({ upgrade }) => upgrade).length
	yield* Console.log(
		`Imported ${recipes.length} Grounded 2 recipes (${recipes.length - upgrades} crafts, ${upgrades} upgrade steps) and ${Object.keys(items).length} items`
	)
})

/** Pinned wiki pages that have changed since the pin. */
export const outdatedGrounded2 = Effect.gen(function* () {
	const client = yield* sourceClient(WIKI, USER_AGENT)
	return yield* newerWikiRevisions(client, WIKI, REVISIONS)
})
