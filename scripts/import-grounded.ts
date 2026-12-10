import { Console, Effect, Schema } from 'effect'

import { GameData } from '../src/domain/Recipe.ts'
import {
	ImportError,
	newerWikiRevisions,
	sourceClient,
	wikiRevision,
	writeJson,
} from './lib/importer.ts'

// Grounded 1 only. The wiki keeps Grounded 2 in Template:Recipe/G2.
const WIKI = 'https://grounded.wiki.gg'
const REVISIONS = {
	'Template:Recipe': 53797,
	'Unimplemented/Removed Features': 55952,
	'Template:Recipe:Smoothie': 47383,
	'Smithing Station': 57068,
	'Yoking Station': 47680,
	'Template:Augment Crafting': 53535,
	'Template:Armor Upgrade': 53559,
	'Weapons & Tools (Grounded)': 54636,
	'Template:Armor Set/Autofill': 48216,
	'Template:Armor Piece/Head': 57141,
	'Template:Armor Piece/Body': 57143,
	'Template:Armor Piece/Legs': 57142,
	'Rotten Equipment': 33731,
	Canteen: 57167,
	Torch: 53427,
	'Slime Lantern': 12297,
	'Fin Flops': 58338,
	'Template:Garden Patch': 56286,
	'Template:Duplication Cost': 50878,
	'Super Duper': 27798,
	'Trinkets (Grounded)': 57249,
	'Resources (Grounded)': 50883,
	'Food & Water (Grounded)': 53384,
	'Dandelion Tuft': 48662,
} as const
const USER_AGENT = 'craft-planner/0.1 (Grounded recipe importer)'

/** Imports Grounded's catalog from pinned Grounded Wiki revisions. */
export const importGrounded = Effect.gen(function* () {
	const client = yield* sourceClient(WIKI, USER_AGENT)
	const download = (title: keyof typeof REVISIONS) =>
		wikiRevision(client, title, REVISIONS[title])

	const [source, removed, smoothie] = yield* Effect.all(
		[
			download('Template:Recipe'),
			download('Unimplemented/Removed Features'),
			download('Template:Recipe:Smoothie'),
		],
		{ concurrency: 'unbounded' }
	)
	const legacyMarker = '<!--Legacy Recipes (AKA Removed Content Recipes)-->'
	if (!source.content.includes(legacyMarker))
		return yield* new ImportError({ message: 'Missing legacy recipe boundary' })
	const current = source.content.split(legacyMarker)[0]!
	// Some removed recipes remain above the legacy boundary. The removed-content
	// page identifies these by their exact recipe keys, not their output names.
	const excluded = new Set(
		[...removed.content.matchAll(/\{\{Recipe\|([^{}|]+)\}\}/g)].map((match) =>
			match[1]!.trim()
		)
	)
	const bases = [
		{ prefix: '', item: 'Grub Sludge' },
		{ prefix: 'Beefy ', item: 'Muscle Sprout' },
		{ prefix: 'Sticky ', item: 'Gum Nugget' },
	]
	for (const base of bases) {
		if (!smoothie.content.includes(`[[${base.item}]]`))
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
	const itemId = Effect.fnUntraced(function* (name: string) {
		if (!name || /[{}[\]<>|]/.test(name))
			return yield* new ImportError({
				message: `Unsupported item name: ${name}`,
			})
		const id = `wiki:${name}`
		items[id] = { name }
		return id
	})
	const positiveInteger = Effect.fnUntraced(function* (
		value: string | undefined,
		context: string
	) {
		if (
			!value ||
			!/^[1-9]\d*$/.test(value) ||
			!Number.isSafeInteger(Number(value))
		)
			return yield* new ImportError({
				message: `Invalid quantity for ${context}: ${value}`,
			})
		return Number(value)
	})
	const entries = [
		...current.matchAll(
			/^\|([^=\n]+)=\s*\{\{(Recipe:(?:Item|Smoothie))\|([^{}]+)\}\}/gm
		),
	]
	if (entries.length !== [...current.matchAll(/\{\{Recipe:/g)].length)
		return yield* new ImportError({ message: 'Unparsed recipe templates' })
	const seen = new Map<string, string>()
	for (const [, rawKey, template, body] of entries) {
		const key = rawKey!.trim()
		if (excluded.has(key)) continue
		const fields: Record<string, string> = {}
		for (const parameter of body!.split('|')) {
			const separator = parameter.indexOf('=')
			if (separator < 1)
				return yield* new ImportError({
					message: `Unsupported parameter: ${parameter}`,
				})
			const name = parameter.slice(0, separator).trim()
			if (
				!/^(Item|Amount|Station|Smoothie|Ingredient[1-3]|Material[1-5](Quantity)?|MaterialQuantity4)$/.test(
					name
				) ||
				Object.hasOwn(fields, name)
			)
				return yield* new ImportError({
					message: `${key}: unsupported or repeated field ${name}`,
				})
			fields[name] = parameter.slice(separator + 1).trim()
		}
		const signature = JSON.stringify(fields)
		if (seen.has(key)) {
			// MediaWiki's #switch uses the first matching case. In particular,
			// Termite Delight's later Oven entry is obsolete, not an alternate.
			if (seen.get(key) !== signature)
				yield* Console.warn(
					`${key}: ignoring shadowed duplicate, as the wiki does`
				)
			continue
		}
		seen.set(key, signature)
		const name = fields.Item ?? fields.Smoothie
		if (!name)
			return yield* new ImportError({ message: `${key}: missing output` })
		const station =
			fields.Station ??
			(template === 'Recipe:Smoothie' ? 'Smoothie Station' : '')
		if (!station)
			return yield* new ImportError({ message: `${key}: missing station` })
		const amount = fields.Amount?.match(/^\(x([1-9]\d*)\)$/)
		if (fields.Amount && !amount)
			return yield* new ImportError({ message: `${key}: unsupported yield` })
		const qty = fields.Amount ? yield* positiveInteger(amount?.[1], key) : 1
		const inputs: { item: string; qty: number }[] = []
		for (let slot = 1; slot <= 5; slot++) {
			const material = fields[`Material${slot}`] ?? fields[`Ingredient${slot}`]
			// The pinned Toenail Chandelier entry spells Material4Quantity this way.
			const quantity =
				fields[`Material${slot}Quantity`] ??
				(slot === 4 ? fields.MaterialQuantity4 : undefined)
			if (!material && !quantity) continue
			if (!material)
				return yield* new ImportError({
					message: `${key}: missing material ${slot}`,
				})
			inputs.push({
				item: yield* itemId(material),
				qty:
					template === 'Recipe:Smoothie'
						? 1
						: yield* positiveInteger(quantity, `${key} material ${slot}`),
			})
		}
		if (!inputs.length)
			return yield* new ImportError({ message: `${key}: no ingredients` })
		// Smoothie bases change the product's effects, so they are separate items,
		// rather than interchangeable ingredients paying for the same output.
		for (const base of station === 'Smoothie Station' ? bases : [undefined]) {
			const outputName = `${base?.prefix ?? ''}${name}`
			recipes.push({
				id: `wiki:${key}${base?.prefix ? `:${base.prefix.trim().toLowerCase()}` : ''}`,
				output: { item: yield* itemId(outputName), qty },
				inputs: [
					...inputs,
					...(base ? [{ item: yield* itemId(base.item), qty: 1 }] : []),
				],
				stations: [station],
				// Keep gathering ordinary resources as the default. De-duplication
				// destroys valuables and also requires an explicit recipe choice.
				...(['Plant Fiber', 'Dry Grass Chunk', 'DeDuper Jelly'].includes(name)
					? { explicitOnly: true }
					: {}),
			})
		}
	}
	// BURG.L replaces these recipes with upgraded products at the same material
	// cost. The shared recipe template only names the original product.
	const upgradedEquipment = [
		'Canteen',
		'Torch',
		'Slime Lantern',
		'Fin Flops',
	] as const
	const upgradedSources = yield* Effect.forEach(upgradedEquipment, download, {
		concurrency: 'unbounded',
	})
	for (const [i, name] of upgradedEquipment.entries()) {
		const content = upgradedSources[i]!.content
		if (!/\|\s*Urecipe(?:\+|plus)\s*=/.test(content))
			return yield* new ImportError({
				message: `${name}: missing BURG.L recipe upgrade`,
			})
		const base = recipes.find(({ id }) => id === `wiki:${name}`)
		if (!base)
			return yield* new ImportError({ message: `${name}: missing base recipe` })
		const output = yield* itemId(`${name}+`)
		recipes.push({
			...base,
			id: output,
			output: { ...base.output, item: output },
		})
	}
	// Every level is a distinct item. Consuming the preceding level preserves the
	// irreversible branch choice and lets inventory skip upgrades already paid for.
	const [
		smithing,
		yoking,
		augments,
		armorUpgrades,
		weapons,
		armorSets,
		head,
		body,
		legs,
		rotten,
	] = yield* Effect.all(
		[
			download('Smithing Station'),
			download('Yoking Station'),
			download('Template:Augment Crafting'),
			download('Template:Armor Upgrade'),
			download('Weapons & Tools (Grounded)'),
			download('Template:Armor Set/Autofill'),
			download('Template:Armor Piece/Head'),
			download('Template:Armor Piece/Body'),
			download('Template:Armor Piece/Legs'),
			download('Rotten Equipment'),
		],
		{ concurrency: 'unbounded' }
	)
	const costs = Effect.fnUntraced(function* (
		text: string,
		first: number,
		last: number
	) {
		const rows = [
			...text.matchAll(
				/\|\s*style=[^\n]*\|\s*([1-9]\d*)\s*\n\|\s*(\d+) \{\{Icon\|([^|]+)\|/g
			),
		].filter((row) => Number(row[1]) >= first && Number(row[1]) <= last)
		if (
			rows.length !== last - first + 1 ||
			rows.some((row, i) => Number(row[1]) !== first + i)
		)
			return yield* new ImportError({
				message: `Unparsed equipment upgrade costs for levels ${first}–${last}`,
			})
		const result: { name: string; qty: number }[] = []
		for (const row of rows)
			result.push({
				name: row[3]!,
				qty: yield* positiveInteger(row[2], 'upgrade'),
			})
		return result
	})
	const paths = Effect.fnUntraced(function* (
		text: string,
		fusion: { name: string; qty: number }[]
	) {
		const entries: [string, { name: string; qty: number }[]][] = []
		for (const match of text.matchAll(
			/^([A-Za-z]+)=\n([\s\S]*?)(?=^[A-Za-z]+=\n|$(?![\s\S]))/gm
		))
			entries.push([match[1]!, [...(yield* costs(match[2]!, 6, 9)), ...fusion]])
		return Object.fromEntries(entries)
	})
	const [weaponYoking, armorYoking] = yoking.content.split(
		'===Armor Enhancements==='
	)
	const weaponPaths = yield* paths(
		augments.content,
		yield* costs(weaponYoking!, 10, 15)
	)
	const armorPaths = yield* paths(
		armorUpgrades.content,
		yield* costs(armorYoking!, 10, 15)
	)
	const standard = yield* costs(
		smithing.content
			.split('===Weapon Enhancement===')[1]!
			.split('After level 5')[0]!,
		1,
		5
	)
	const plating = yield* costs(
		smithing.content
			.split('===Armor Enhancements===')[1]!
			.split('After level 5')[0]!,
		1,
		5
	)
	const addUpgrades = Effect.fnUntraced(function* (
		name: string,
		baseCosts: { name: string; qty: number }[],
		branches: Record<string, { name: string; qty: number }[]>
	) {
		const addLevel = Effect.fnUntraced(function* (
			level: number,
			cost: { name: string; qty: number },
			path = ''
		) {
			const label = (n: number) =>
				n === 0 ? name : `${name} (${n > 5 ? `${path} ` : ''}+${n})`
			const output = yield* itemId(label(level))
			recipes.push({
				id: output,
				output: { item: output, qty: 1 },
				inputs: [
					{ item: yield* itemId(label(level - 1)), qty: 1 },
					{ item: yield* itemId(cost.name), qty: cost.qty },
				],
				stations: [level > 9 ? 'Yoking Station' : 'Smithing Station'],
				upgrade: {
					base: yield* itemId(name),
					previous: yield* itemId(label(level - 1)),
					level,
					path,
				},
			})
		})
		for (const [i, cost] of baseCosts.entries()) yield* addLevel(i + 1, cost)
		for (const [path, branchCosts] of Object.entries(branches))
			for (const [i, cost] of branchCosts.entries())
				yield* addLevel(i + 6, cost, path)
	})
	const sections = weapons.content.split(/^==([^=\n]+)==\s*$/gm)
	for (let i = 1; i < sections.length; i += 2) {
		const category = sections[i]!
		if (
			![
				'Melee',
				'Busting',
				'Chopping',
				'Digging',
				'Ranged',
				'Repair',
				'Underwater',
				'Uncategorized',
			].includes(category)
		)
			continue
		for (const row of sections[i + 1]!.matchAll(
			/^\|\{\{Icon\|([^|]+)\|50px[^\n]*/gm
		)) {
			const name = row[1]!
			// Ammunition and lanterns are not upgradable. The wiki lists Infused
			// ranged weapons and the two robot weapons under Uncategorized.
			if (/Arrow|Rounds|Lantern/.test(name) || name === 'Roman Candle') continue
			const mightyOnly =
				['Digging', 'Ranged', 'Repair'].includes(category) ||
				[
					'Pinch Whacker',
					'Prod Smacker',
					'Infused Bow',
					'Infused Crossbow',
					'Infused Blaster',
				].includes(name) ||
				row[0].includes('Icon/Damage Augment')
			yield* addUpgrades(
				name,
				standard,
				mightyOnly ? { Mighty: weaponPaths.Mighty! } : weaponPaths
			)
		}
	}
	for (const match of rotten.content
		.split('==Rotten Armor==')[0]!
		.matchAll(/<br>(Rotten [^<\n]+)<br>\[\[File:Tier/g))
		yield* addUpgrades(match[1]!, standard, { Mighty: weaponPaths.Mighty! })
	const armor = new Set([
		...[
			...armorSets.content
				.split('<!-- GROUNDED 2 ARMOR -->')[0]!
				.matchAll(/^\| (?:headpiece|upperpiece|lowerpiece) = (.+)$/gm),
		].map((match) => match[1]!),
		...[head, body, legs].flatMap((source) =>
			[
				...source.content.matchAll(/\{\{Icon\|([^|]+)\|100px\|4=bottom\}\}/g),
			].map((match) => match[1]!)
		),
	])
	for (const name of armor)
		yield* addUpgrades(
			name,
			plating,
			/^(Rotten |Crusty )/.test(name)
				? { Bulky: armorPaths.Bulky! }
				: armorPaths
		)

	const [garden, duplication, duper, trinkets, resources, food] =
		yield* Effect.all(
			[
				download('Template:Garden Patch'),
				download('Template:Duplication Cost'),
				download('Super Duper'),
				download('Trinkets (Grounded)'),
				download('Resources (Grounded)'),
				download('Food & Water (Grounded)'),
				download('Dandelion Tuft'),
			],
			{ concurrency: 'unbounded' }
		)
	// Without fertilizer these are minimum harvests, not expected random yields.
	// The planner gathers seeds at self-references rather than expanding forever.
	const ordinaryGarden = garden.content.split('===Green Thumb Chance===')[0]!
	for (const [seed, product, stalks, perStalk] of [
		['Clover Leaf', 'Clover Leaf', 4, 3],
		['Plant Fiber', 'Plant Fiber', 4, 1],
		['Sprig', 'Sprig', 4, 1],
		['Grass Seeds', 'Grass Plank', 4, 3],
		['Grass Seeds', 'Plant Fiber', 4, 3],
		['Mushroom', 'Mushroom', 4, 4],
		['Muscle Sprout', 'Muscle Sprout', 2, 1],
		['Mushroom Chunk', 'Mushroom Chunk', 1, 3],
		['Toadstool Chunk', 'Toadstool Chunk', 1, 3],
	] as const) {
		const row = ordinaryGarden
			.split(`[[File:${seed}.png|50px|link=${seed}]]`)[1]
			?.split('|-')[0]
		if (!row?.includes(`|${stalks}\n`) && !row?.includes(`| ${stalks}\n`))
			return yield* new ImportError({
				message: `${seed}: unverified Garden Patch stalk count`,
			})
		if (!row?.includes(`${perStalk} {{Icon|${product}|`))
			return yield* new ImportError({
				message: `${seed}: unverified Garden Patch yield`,
			})
		recipes.push({
			id: `wiki:garden:${seed}:${product}`,
			output: { item: yield* itemId(product), qty: stalks * perStalk },
			inputs: [{ item: yield* itemId(seed), qty: 1 }],
			stations: [
				'Garden Patch',
				'Unfertilized minimum harvest',
				...(seed === 'Grass Seeds'
					? ['Other harvest byproduct not credited']
					: []),
			],
			explicitOnly: true,
		})
	}
	// A badge or charm is an individual inventory item, not the category name
	// used as shorthand in the shared recipe template.
	for (const [key, category, names] of [
		[
			'Badge',
			'Ominent Badge',
			[...trinkets.content.matchAll(/^\|\{\{Icon\|([^|]+ Badge)\|50px/gm)].map(
				(match) => match[1]!
			),
		],
		[
			'Charm',
			'BURG.L Charm',
			[...trinkets.content.matchAll(/\[\[(BURG\.L Charm: [^\]]+)\]\]/g)].map(
				(match) => match[1]!
			),
		],
	] as const) {
		const index = recipes.findIndex(
			({ id }) => id === `wiki:DeDuper Jelly (${key})`
		)
		const base = recipes[index]
		if (!base || !names.length)
			return yield* new ImportError({
				message: `Missing ${category} conversions`,
			})
		recipes.splice(index, 1)
		delete items[`wiki:${category}`]
		for (const name of new Set(names))
			recipes.push({
				...base,
				id: `wiki:DeDuper Jelly (${name})`,
				inputs: [{ item: yield* itemId(name), qty: 1 }],
			})
	}
	// The cost table also lists cut items and whole armor sets. Only current
	// item identities independently listed in the catalog or item tables qualify.
	const eligible = new Set([...Object.keys(items), 'wiki:Dandelion Tuft'])
	for (const page of [trinkets, resources, food])
		for (const match of page.content.matchAll(/\{\{Icon\|([^|{}]+)\|/g))
			eligible.add(`wiki:${match[1]!.trim()}`)
	if (
		!duper.content.includes('fully repair') ||
		!duper.content.includes('their inventory')
	)
		return yield* new ImportError({
			message: 'Missing Super Duper source-item requirement',
		})
	const dupeCosts = new Map<string, number>()
	for (const match of duplication.content.matchAll(
		/^\|([^=\n]+?)\s*=\s*([\d,]+)\s*$/gm
	)) {
		// This cost-table row omits the apostrophe used by the smoothie recipe.
		const name = match[1]!
			.trim()
			.replace(/^Beefy Workers Comp$/, "Beefy Worker's Comp")
		if (!eligible.has(`wiki:${name}`) || dupeCosts.has(name)) continue
		dupeCosts.set(
			name,
			yield* positiveInteger(match[2]!.replaceAll(',', ''), name)
		)
	}
	for (const [name, qty] of dupeCosts)
		recipes.push({
			id: `wiki:duplicate:${name}`,
			output: { item: yield* itemId(name), qty: 1 },
			inputs: [{ item: yield* itemId('Raw Science'), qty }],
			stations: ['Super Duper', 'Requires existing source item (retained)'],
			explicitOnly: true,
		})
	// Prefer the ordinary recipe over an alternate listed earlier in the source,
	// such as spinning Crude Rope. Users can still select every alternate.
	recipes.sort(
		(a, b) => Number(b.id === b.output.item) - Number(a.id === a.output.item)
	)
	if (new Set(recipes.map(({ id }) => id)).size !== recipes.length)
		return yield* new ImportError({ message: 'Duplicate generated recipe IDs' })
	const game = yield* Schema.decodeUnknownEffect(GameData)({
		id: 'grounded',
		name: 'Grounded',
		source: {
			name: 'Grounded Wiki',
			url: `${WIKI}/wiki/Template:Recipe?oldid=${REVISIONS['Template:Recipe']}`,
			license: 'CC BY-SA 4.0',
		},
		importedAt: source.timestamp,
		items: Object.fromEntries(
			Object.entries(items).sort(([a], [b]) => a.localeCompare(b, 'en'))
		),
		recipes,
	})
	yield* writeJson(
		new URL('../public/games/grounded.json', import.meta.url),
		GameData,
		game
	)
	yield* Console.log(
		`Imported ${recipes.length} Grounded recipes and ${Object.keys(items).length} items; excluded legacy and ${excluded.size} removed recipe keys`
	)
})

/** Pinned wiki pages that have changed since the pin. */
export const outdatedGrounded = Effect.gen(function* () {
	const client = yield* sourceClient(WIKI, USER_AGENT)
	return yield* newerWikiRevisions(client, WIKI, REVISIONS)
})
