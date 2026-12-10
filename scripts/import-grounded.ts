import { Schema } from 'effect'

import { GameData } from '../src/domain/Recipe.ts'

// Grounded 1 only. The wiki keeps Grounded 2 in Template:Recipe/G2.
const API = 'https://grounded.wiki.gg/api.php'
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

async function download(title: keyof typeof REVISIONS) {
	const params = new URLSearchParams({
		action: 'query',
		prop: 'revisions',
		revids: String(REVISIONS[title]),
		rvprop: 'ids|content|timestamp',
		format: 'json',
		formatversion: '2',
	})
	const response = await fetch(`${API}?${params}`, {
		headers: { 'User-Agent': 'craft-planner/0.1 (Grounded recipe importer)' },
	})
	if (!response.ok) throw new Error(`${title}: HTTP ${response.status}`)
	const body = (await response.json()) as {
		query?: {
			pages: {
				title: string
				revisions: { revid: number; content: string; timestamp: string }[]
			}[]
		}
	}
	const page = body.query?.pages[0]
	const revision = page?.revisions[0]
	if (page?.title !== title || revision?.revid !== REVISIONS[title])
		throw new Error(`${title}: missing pinned revision`)
	return revision
}

const [source, removed, smoothie] = await Promise.all([
	download('Template:Recipe'),
	download('Unimplemented/Removed Features'),
	download('Template:Recipe:Smoothie'),
])
const legacyMarker = '<!--Legacy Recipes (AKA Removed Content Recipes)-->'
if (!source.content.includes(legacyMarker))
	throw new Error('Missing legacy recipe boundary')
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
		throw new Error(`Unverified smoothie base: ${base.item}`)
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
const itemId = (name: string) => {
	if (!name || /[{}[\]<>|]/.test(name))
		throw new Error(`Unsupported item name: ${name}`)
	const id = `wiki:${name}`
	items[id] = { name }
	return id
}
const positiveInteger = (value: string | undefined, context: string) => {
	if (
		!value ||
		!/^[1-9]\d*$/.test(value) ||
		!Number.isSafeInteger(Number(value))
	)
		throw new Error(`Invalid quantity for ${context}: ${value}`)
	return Number(value)
}
const entries = [
	...current.matchAll(
		/^\|([^=\n]+)=\s*\{\{(Recipe:(?:Item|Smoothie))\|([^{}]+)\}\}/gm
	),
]
if (entries.length !== [...current.matchAll(/\{\{Recipe:/g)].length)
	throw new Error('Unparsed recipe templates')
const seen = new Map<string, string>()
for (const [, rawKey, template, body] of entries) {
	const key = rawKey!.trim()
	if (excluded.has(key)) continue
	const fields: Record<string, string> = {}
	for (const parameter of body!.split('|')) {
		const separator = parameter.indexOf('=')
		if (separator < 1) throw new Error(`Unsupported parameter: ${parameter}`)
		const name = parameter.slice(0, separator).trim()
		if (
			!/^(Item|Amount|Station|Smoothie|Ingredient[1-3]|Material[1-5](Quantity)?|MaterialQuantity4)$/.test(
				name
			) ||
			Object.hasOwn(fields, name)
		)
			throw new Error(`${key}: unsupported or repeated field ${name}`)
		fields[name] = parameter.slice(separator + 1).trim()
	}
	const signature = JSON.stringify(fields)
	if (seen.has(key)) {
		// MediaWiki's #switch uses the first matching case. In particular,
		// Termite Delight's later Oven entry is obsolete, not an alternate.
		if (seen.get(key) !== signature)
			console.warn(`${key}: ignoring shadowed duplicate, as the wiki does`)
		continue
	}
	seen.set(key, signature)
	const name = fields.Item ?? fields.Smoothie
	if (!name) throw new Error(`${key}: missing output`)
	const station =
		fields.Station ?? (template === 'Recipe:Smoothie' ? 'Smoothie Station' : '')
	if (!station) throw new Error(`${key}: missing station`)
	const amount = fields.Amount?.match(/^\(x([1-9]\d*)\)$/)
	if (fields.Amount && !amount) throw new Error(`${key}: unsupported yield`)
	const qty = fields.Amount ? positiveInteger(amount?.[1], key) : 1
	const inputs: { item: string; qty: number }[] = []
	for (let slot = 1; slot <= 5; slot++) {
		const material = fields[`Material${slot}`] ?? fields[`Ingredient${slot}`]
		// The pinned Toenail Chandelier entry spells Material4Quantity this way.
		const quantity =
			fields[`Material${slot}Quantity`] ??
			(slot === 4 ? fields.MaterialQuantity4 : undefined)
		if (!material && !quantity) continue
		if (!material) throw new Error(`${key}: missing material ${slot}`)
		inputs.push({
			item: itemId(material),
			qty:
				template === 'Recipe:Smoothie'
					? 1
					: positiveInteger(quantity, `${key} material ${slot}`),
		})
	}
	if (!inputs.length) throw new Error(`${key}: no ingredients`)
	// Smoothie bases change the product's effects, so they are separate items,
	// rather than interchangeable ingredients paying for the same output.
	for (const base of station === 'Smoothie Station' ? bases : [undefined]) {
		const outputName = `${base?.prefix ?? ''}${name}`
		recipes.push({
			id: `wiki:${key}${base?.prefix ? `:${base.prefix.trim().toLowerCase()}` : ''}`,
			output: { item: itemId(outputName), qty },
			inputs: [
				...inputs,
				...(base ? [{ item: itemId(base.item), qty: 1 }] : []),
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
const upgradedSources = await Promise.all(upgradedEquipment.map(download))
for (const [i, name] of upgradedEquipment.entries()) {
	const content = upgradedSources[i]!.content
	if (!/\|\s*Urecipe(?:\+|plus)\s*=/.test(content))
		throw new Error(`${name}: missing BURG.L recipe upgrade`)
	const base = recipes.find(({ id }) => id === `wiki:${name}`)
	if (!base) throw new Error(`${name}: missing base recipe`)
	const output = itemId(`${name}+`)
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
] = await Promise.all([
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
])
const costs = (text: string, first: number, last: number) => {
	const rows = [
		...text.matchAll(
			/\|\s*style=[^\n]*\|\s*([1-9]\d*)\s*\n\|\s*(\d+) \{\{Icon\|([^|]+)\|/g
		),
	].filter((row) => Number(row[1]) >= first && Number(row[1]) <= last)
	if (
		rows.length !== last - first + 1 ||
		rows.some((row, i) => Number(row[1]) !== first + i)
	)
		throw new Error(
			`Unparsed equipment upgrade costs for levels ${first}–${last}`
		)
	return rows.map((row) => ({
		name: row[3]!,
		qty: positiveInteger(row[2], 'upgrade'),
	}))
}
const paths = (text: string, fusion: { name: string; qty: number }[]) =>
	Object.fromEntries(
		[
			...text.matchAll(
				/^([A-Za-z]+)=\n([\s\S]*?)(?=^[A-Za-z]+=\n|$(?![\s\S]))/gm
			),
		].map((match) => [match[1]!, [...costs(match[2]!, 6, 9), ...fusion]])
	)
const [weaponYoking, armorYoking] = yoking.content.split(
	'===Armor Enhancements==='
)
const weaponPaths = paths(augments.content, costs(weaponYoking!, 10, 15))
const armorPaths = paths(armorUpgrades.content, costs(armorYoking!, 10, 15))
const standard = costs(
	smithing.content
		.split('===Weapon Enhancement===')[1]!
		.split('After level 5')[0]!,
	1,
	5
)
const plating = costs(
	smithing.content
		.split('===Armor Enhancements===')[1]!
		.split('After level 5')[0]!,
	1,
	5
)
const addUpgrades = (
	name: string,
	baseCosts: { name: string; qty: number }[],
	branches: Record<string, { name: string; qty: number }[]>
) => {
	const addLevel = (
		level: number,
		cost: { name: string; qty: number },
		path = ''
	) => {
		const label = (n: number) =>
			n === 0 ? name : `${name} (${n > 5 ? `${path} ` : ''}+${n})`
		const output = itemId(label(level))
		recipes.push({
			id: output,
			output: { item: output, qty: 1 },
			inputs: [
				{ item: itemId(label(level - 1)), qty: 1 },
				{ item: itemId(cost.name), qty: cost.qty },
			],
			stations: [level > 9 ? 'Yoking Station' : 'Smithing Station'],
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
		branchCosts.forEach((cost, i) => addLevel(i + 6, cost, path))
}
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
		addUpgrades(
			name,
			standard,
			mightyOnly ? { Mighty: weaponPaths.Mighty! } : weaponPaths
		)
	}
}
for (const match of rotten.content
	.split('==Rotten Armor==')[0]!
	.matchAll(/<br>(Rotten [^<\n]+)<br>\[\[File:Tier/g))
	addUpgrades(match[1]!, standard, { Mighty: weaponPaths.Mighty! })
const armor = new Set([
	...[
		...armorSets.content
			.split('<!-- GROUNDED 2 ARMOR -->')[0]!
			.matchAll(/^\| (?:headpiece|upperpiece|lowerpiece) = (.+)$/gm),
	].map((match) => match[1]!),
	...[head, body, legs].flatMap((source) =>
		[...source.content.matchAll(/\{\{Icon\|([^|]+)\|100px\|4=bottom\}\}/g)].map(
			(match) => match[1]!
		)
	),
])
for (const name of armor)
	addUpgrades(
		name,
		plating,
		/^(Rotten |Crusty )/.test(name) ? { Bulky: armorPaths.Bulky! } : armorPaths
	)

const [garden, duplication, duper, trinkets, resources, food] =
	await Promise.all([
		download('Template:Garden Patch'),
		download('Template:Duplication Cost'),
		download('Super Duper'),
		download('Trinkets (Grounded)'),
		download('Resources (Grounded)'),
		download('Food & Water (Grounded)'),
		download('Dandelion Tuft'),
	])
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
		throw new Error(`${seed}: unverified Garden Patch stalk count`)
	if (!row?.includes(`${perStalk} {{Icon|${product}|`))
		throw new Error(`${seed}: unverified Garden Patch yield`)
	recipes.push({
		id: `wiki:garden:${seed}:${product}`,
		output: { item: itemId(product), qty: stalks * perStalk },
		inputs: [{ item: itemId(seed), qty: 1 }],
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
	if (!base || !names.length) throw new Error(`Missing ${category} conversions`)
	recipes.splice(index, 1)
	delete items[`wiki:${category}`]
	for (const name of new Set(names))
		recipes.push({
			...base,
			id: `wiki:DeDuper Jelly (${name})`,
			inputs: [{ item: itemId(name), qty: 1 }],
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
	throw new Error('Missing Super Duper source-item requirement')
const dupeCosts = new Map<string, number>()
for (const match of duplication.content.matchAll(
	/^\|([^=\n]+?)\s*=\s*([\d,]+)\s*$/gm
)) {
	// This cost-table row omits the apostrophe used by the smoothie recipe.
	const name = match[1]!
		.trim()
		.replace(/^Beefy Workers Comp$/, "Beefy Worker's Comp")
	if (!eligible.has(`wiki:${name}`) || dupeCosts.has(name)) continue
	dupeCosts.set(name, positiveInteger(match[2]!.replaceAll(',', ''), name))
}
for (const [name, qty] of dupeCosts)
	recipes.push({
		id: `wiki:duplicate:${name}`,
		output: { item: itemId(name), qty: 1 },
		inputs: [{ item: itemId('Raw Science'), qty }],
		stations: ['Super Duper', 'Requires existing source item (retained)'],
		explicitOnly: true,
	})
// Prefer the ordinary recipe over an alternate listed earlier in the source,
// such as spinning Crude Rope. Users can still select every alternate.
recipes.sort(
	(a, b) => Number(b.id === b.output.item) - Number(a.id === a.output.item)
)
if (new Set(recipes.map(({ id }) => id)).size !== recipes.length)
	throw new Error('Duplicate generated recipe IDs')
const game = Schema.decodeUnknownSync(GameData)({
	id: 'grounded',
	name: 'Grounded',
	source: {
		name: 'Grounded Wiki',
		url: `https://grounded.wiki.gg/wiki/Template:Recipe?oldid=${REVISIONS['Template:Recipe']}`,
		license: 'CC BY-SA 4.0',
	},
	importedAt: source.timestamp,
	items: Object.fromEntries(
		Object.entries(items).sort(([a], [b]) => a.localeCompare(b, 'en'))
	),
	recipes,
})
await Bun.write(
	new URL('../public/games/grounded.json', import.meta.url),
	`${JSON.stringify(Schema.encodeSync(GameData)(game), null, '\t')}\n`
)
console.log(
	`Imported ${recipes.length} Grounded recipes and ${Object.keys(items).length} items; excluded legacy and ${excluded.size} removed recipe keys`
)
